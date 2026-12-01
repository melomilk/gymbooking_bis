-- =====================================================================
-- GYM BOOKING SYSTEM - Supabase (PostgreSQL) schema
-- Run this whole file once in: Supabase Dashboard -> SQL Editor -> New query
-- Then run supabase/seed.sql for demo data.
--
-- Functions return {ok, code, message}. The web app translates `code`
-- into Kazakh / English / Russian (FR-07); `message` is the English text.
-- =====================================================================

create extension if not exists btree_gist;   -- for "no overlapping sessions" rules

-- ---------------------------------------------------------------------
-- TABLES
-- ---------------------------------------------------------------------

create table public.branches (
  branch_id     bigint generated always as identity primary key,
  branch_name   varchar(100) not null,
  address       varchar(255) not null,
  phone_number  varchar(20)  not null unique
);

-- unique(room_id, branch_id) lets class_sessions use a composite FK so a
-- session can never point to a room in a different branch.
create table public.rooms (
  room_id       bigint generated always as identity primary key,
  branch_id     bigint not null references public.branches(branch_id),
  room_name     varchar(50) not null,
  max_capacity  int not null check (max_capacity > 0),
  unique (branch_id, room_name),
  unique (room_id, branch_id)
);

create table public.trainers (
  trainer_id    bigint generated always as identity primary key,
  trainer_name  varchar(100) not null,
  phone         varchar(20),
  email         varchar(150)
);

create table public.classes (
  class_id      bigint generated always as identity primary key,
  class_name    varchar(50) not null unique,
  description   text,
  duration_min  int not null check (duration_min > 0)
);

create table public.members (
  member_id          bigint generated always as identity primary key,
  auth_user_id       uuid unique references auth.users(id) on delete set null,
  member_name        varchar(100) not null check (length(trim(member_name)) > 0),
  member_surname     varchar(100) not null check (length(trim(member_surname)) > 0),
  -- 'Expired' is NOT stored: it is derived from membership_expiry.
  -- This column is only a manual flag set by an admin.
  membership_status  varchar(10) not null default 'Active'
                     check (membership_status in ('Active', 'Suspended')),
  membership_expiry  date not null,
  phone_number       varchar(20) not null unique,             -- FR-04: login is by phone
  role               varchar(20) not null default 'Member'
                     check (role in ('Member', 'Trainer', 'Receptionist', 'Admin')),   -- FR-10
  trainer_id         bigint unique references public.trainers(trainer_id),
  preferred_language varchar(2) not null default 'en'
                     check (preferred_language in ('kk', 'en', 'ru')), -- FR-07
  check (role <> 'Trainer' or trainer_id is not null)
);

create table public.class_sessions (
  session_id   bigint generated always as identity primary key,
  class_id     bigint not null references public.classes(class_id),
  trainer_id   bigint not null references public.trainers(trainer_id),
  branch_id    bigint not null references public.branches(branch_id),
  room_id      bigint not null,
  start_time   timestamptz not null,
  end_time     timestamptz not null,
  capacity     int not null check (capacity > 0),
  cancelled_at timestamptz,                -- set when an admin cancels the class
  check (end_time > start_time),
  foreign key (room_id, branch_id) references public.rooms(room_id, branch_id),
  constraint no_room_overlap
    exclude using gist (room_id with =, tstzrange(start_time, end_time) with &&) where (cancelled_at is null),
  constraint no_trainer_overlap
    exclude using gist (trainer_id with =, tstzrange(start_time, end_time) with &&) where (cancelled_at is null)
);
create index on public.class_sessions (start_time);

create table public.bookings (
  booking_id      bigint generated always as identity primary key,
  member_id       bigint not null references public.members(member_id),
  session_id      bigint not null references public.class_sessions(session_id),
  booking_status  varchar(10) not null default 'Confirmed'
                  check (booking_status in ('Confirmed', 'Cancelled', 'Attended', 'No-show')),
  booking_time    timestamptz not null default now(),
  cancelled_at    timestamptz,
  fee_forfeited   boolean not null default false,   -- FR-06: late cancellation
  unique (member_id, session_id)                    -- FR-02
);
create index on public.bookings (session_id);

-- READERS: fixes check_in_id -> reader_id -> check_in_method; linked to a branch.
create table public.readers (
  reader_id         varchar(20) primary key,
  branch_id         bigint not null references public.branches(branch_id),
  check_in_method   varchar(10) not null default 'NFC',
  location_note     varchar(100)
);

create table public.check_in_logs (
  check_in_id    bigint generated always as identity primary key,
  booking_id     bigint not null unique references public.bookings(booking_id),
  check_in_time  timestamptz not null default now(),
  reader_id      varchar(20) references public.readers(reader_id),
  is_manual      boolean not null default false,       -- Plan B: NFC failed, admin marked it
  check (is_manual or reader_id is not null)           -- an NFC check-in always has a reader
);

-- Membership renewal history (revenue & plan analytics).
create table public.membership_renewals (
  renewal_id  bigint generated always as identity primary key,
  member_id   bigint not null references public.members(member_id) on delete cascade,
  months      int not null check (months in (1, 3, 6)),
  price_kzt   int not null check (price_kzt > 0),
  renewed_at  timestamptz not null default now()
);
create index on public.membership_renewals (renewed_at);
alter table public.membership_renewals enable row level security;

-- Session capacity: never above the room's size, never below the number of
-- places already taken (NFR-01 when an admin edits a session).
create function public.check_session_capacity() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_max int; v_taken int;
begin
  select max_capacity into v_max from public.rooms where room_id = new.room_id;
  if new.capacity > v_max then
    raise exception 'capacity_exceeds_room';
  end if;
  if tg_op = 'UPDATE' then
    select count(*) into v_taken from public.bookings
     where session_id = new.session_id and booking_status <> 'Cancelled';
    if new.capacity < v_taken then
      raise exception 'capacity_below_bookings';
    end if;
  end if;
  return new;
end $$;

create trigger trg_session_capacity
before insert or update on public.class_sessions
for each row execute function public.check_session_capacity();

-- A class that already has bookings keeps its date, time, room and class type:
-- members booked exactly that. To move it, the admin cancels it (cancel_session)
-- and creates a new one. Trainer and capacity can still change.
-- A cancelled class can't be edited at all.
create function public.protect_booked_session() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.cancelled_at is not null then
    raise exception 'session_is_cancelled';
  end if;
  if (new.class_id, new.room_id, new.branch_id, new.start_time, new.end_time)
       is distinct from (old.class_id, old.room_id, old.branch_id, old.start_time, old.end_time)
     and exists (select 1 from public.bookings
                  where session_id = old.session_id and booking_status <> 'Cancelled') then
    raise exception 'session_has_bookings';
  end if;
  return new;
end $$;

create trigger trg_protect_booked_session
before update on public.class_sessions
for each row execute function public.protect_booked_session();

-- ---------------------------------------------------------------------
-- ROLE HELPERS (FR-10)
-- ---------------------------------------------------------------------
create function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select m.role from public.members m where m.auth_user_id = auth.uid()), 'Anonymous')
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() = 'Admin'
$$;

-- Front desk: admins and receptionists (all bookings, readers, check-in).
create function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() in ('Admin', 'Receptionist')
$$;

-- ---------------------------------------------------------------------
-- ROW LEVEL SECURITY
-- Members/visitors: read the schedule through views, write only through
-- functions. Admins: full CRUD on catalog tables (FR-09).
-- ---------------------------------------------------------------------
alter table public.branches        enable row level security;
alter table public.rooms           enable row level security;
alter table public.trainers        enable row level security;
alter table public.classes         enable row level security;
alter table public.members         enable row level security;
alter table public.class_sessions  enable row level security;
alter table public.bookings        enable row level security;
alter table public.readers         enable row level security;
alter table public.check_in_logs   enable row level security;

create policy "branches readable by all" on public.branches for select using (true);
create policy "admin manages branches"   on public.branches for all
  using (public.is_admin()) with check (public.is_admin());
create policy "admin manages rooms"      on public.rooms for all
  using (public.is_admin()) with check (public.is_admin());
create policy "admin manages trainers"   on public.trainers for all
  using (public.is_admin()) with check (public.is_admin());
create policy "admin manages classes"    on public.classes for all
  using (public.is_admin()) with check (public.is_admin());
create policy "admin manages sessions"   on public.class_sessions for all
  using (public.is_admin()) with check (public.is_admin());
create policy "admin reads members"      on public.members for select using (public.is_admin());
create policy "admin updates members"    on public.members for update
  using (public.is_admin()) with check (public.is_admin());
create policy "admin reads readers"      on public.readers for select using (public.is_admin());

-- ---------------------------------------------------------------------
-- VIEWS (owner rights; each one filters by auth.uid() / role itself)
-- ---------------------------------------------------------------------

-- Public schedule: no trainer contacts, no member data, only a seat count.
create view public.v_sessions as
select s.session_id, s.class_id, c.class_name, c.description, c.duration_min,
       s.trainer_id, t.trainer_name, s.branch_id, br.branch_name, s.room_id, r.room_name,
       s.start_time, s.end_time, s.capacity,
       (select count(*) from public.bookings b
         where b.session_id = s.session_id and b.booking_status <> 'Cancelled')::int as spots_taken,
       s.cancelled_at
from public.class_sessions s
join public.classes  c  on c.class_id   = s.class_id
join public.trainers t  on t.trainer_id = s.trainer_id
join public.branches br on br.branch_id = s.branch_id
join public.rooms    r  on r.room_id    = s.room_id;

-- Public trainer names (for search, FR-08). Contacts stay admin-only.
create view public.v_trainers as
select trainer_id, trainer_name from public.trainers;

create view public.v_me as
select m.member_id, m.member_name, m.member_surname, m.membership_status,
       m.membership_expiry, m.phone_number, m.role, m.trainer_id, m.preferred_language,
       case when m.membership_status = 'Suspended' then 'Suspended'
            when m.membership_expiry < current_date then 'Expired'
            else 'Active' end as effective_status
from public.members m
where m.auth_user_id = auth.uid();

-- Bookings with session details. Members see their own rows, admins and
-- receptionists see all rows (FR-08), everyone else sees nothing.
create view public.v_bookings as
select b.booking_id, b.member_id, b.session_id, b.booking_status, b.booking_time,
       b.cancelled_at, b.fee_forfeited,
       m.member_name || ' ' || m.member_surname as member_fullname,
       c.class_name, s.trainer_id, t.trainer_name, s.branch_id, br.branch_name, r.room_name,
       s.start_time, s.end_time, s.cancelled_at as session_cancelled_at
from public.bookings b
join public.members  m  on m.member_id  = b.member_id
join public.class_sessions s on s.session_id = b.session_id
join public.classes  c  on c.class_id   = s.class_id
join public.trainers t  on t.trainer_id = s.trainer_id
join public.branches br on br.branch_id = s.branch_id
join public.rooms    r  on r.room_id    = s.room_id
where m.auth_user_id = auth.uid() or public.is_staff();

-- Trainer roster: a trainer sees only attendee NAMES for their own classes.
create view public.v_trainer_roster as
select s.session_id, c.class_name, br.branch_name, r.room_name, s.start_time, s.end_time,
       s.capacity, b.booking_id, b.booking_status,
       m.member_name || ' ' || m.member_surname as member_fullname
from public.class_sessions s
join public.classes  c  on c.class_id  = s.class_id
join public.branches br on br.branch_id = s.branch_id
join public.rooms    r  on r.room_id   = s.room_id
left join public.bookings b on b.session_id = s.session_id and b.booking_status <> 'Cancelled'
left join public.members  m on m.member_id  = b.member_id
where s.trainer_id = (select me.trainer_id from public.members me
                       where me.auth_user_id = auth.uid() and me.role = 'Trainer')
  and s.cancelled_at is null;

-- Attendance report (admin only): per session, how many booked, came and
-- missed. The attendance rate is attended / (attended + no_show).
create view public.v_attendance_report as
select s.session_id, c.class_name, t.trainer_name, br.branch_name, s.start_time, s.end_time, s.capacity,
       count(b.booking_id) filter (where b.booking_status <> 'Cancelled')::int as booked,
       count(b.booking_id) filter (where b.booking_status = 'Attended')::int  as attended,
       count(b.booking_id) filter (where b.booking_status = 'No-show')::int   as no_show
from public.class_sessions s
join public.classes  c  on c.class_id   = s.class_id
join public.trainers t  on t.trainer_id = s.trainer_id
join public.branches br on br.branch_id = s.branch_id
left join public.bookings b on b.session_id = s.session_id
where public.is_admin() and s.cancelled_at is null
group by s.session_id, c.class_name, t.trainer_name, br.branch_name;

create view public.v_readers as
select r.reader_id, r.branch_id, br.branch_name, r.check_in_method, r.location_note
from public.readers r
join public.branches br on br.branch_id = r.branch_id
where public.is_staff();

-- ---------------------------------------------------------------------
-- BUSINESS LOGIC (each function = one transaction)
-- ---------------------------------------------------------------------
create function public.result(p_ok boolean, p_code text, p_message text) returns jsonb
language sql immutable as $$
  select jsonb_build_object('ok', p_ok, 'code', p_code, 'message', p_message)
$$;

-- BOOK (FR-01, FR-02, NFR-01). The session row is locked, so two people can't
-- take the last place at the same time.
create function public.book_session(p_session_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member   public.members%rowtype;
  v_session  public.class_sessions%rowtype;
  v_existing public.bookings%rowtype;
  v_has_old  boolean;
  v_taken    int;
begin
  -- the member row is locked too, so two parallel bookings of the same
  -- member can't both pass the time-conflict check below
  select * into v_member from public.members where auth_user_id = auth.uid() for update;
  if not found then
    return public.result(false, 'not_signed_in', 'Please log in to book a class.');
  end if;
  -- staff accounts run the gym; they don't book classes
  if v_member.role in ('Admin', 'Receptionist') then
    return public.result(false, 'staff_cannot_book', 'Staff accounts cannot book classes. Please use a member account.');
  end if;

  select * into v_session from public.class_sessions where session_id = p_session_id for update;
  if not found then
    return public.result(false, 'session_not_found', 'Class session not found.');
  end if;
  if v_session.cancelled_at is not null then
    return public.result(false, 'session_cancelled', 'This class has been cancelled.');
  end if;
  if v_session.start_time <= now() then
    return public.result(false, 'class_started', 'This class has already started.');
  end if;
  if v_member.membership_status = 'Suspended' then
    return public.result(false, 'membership_suspended', 'Your membership is suspended. Please contact the front desk.');
  end if;
  if v_member.membership_expiry < (v_session.start_time at time zone 'Asia/Almaty')::date then
    return public.result(false, 'membership_expired', 'Your membership expires before this class. Please renew it.');
  end if;

  select * into v_existing from public.bookings
   where member_id = v_member.member_id and session_id = p_session_id;
  v_has_old := found;   -- FOUND is reset by the next query
  if v_has_old and v_existing.booking_status <> 'Cancelled' then
    return public.result(false, 'already_booked', 'You have already booked this class');
  end if;

  -- a member can't be in two classes at the same time
  if exists (
    select 1
      from public.bookings b
      join public.class_sessions s on s.session_id = b.session_id
     where b.member_id = v_member.member_id
       and b.session_id <> p_session_id
       and b.booking_status in ('Confirmed', 'Attended')
       and tstzrange(s.start_time, s.end_time) && tstzrange(v_session.start_time, v_session.end_time)
  ) then
    return public.result(false, 'time_conflict', 'You already have another class booked at this time.');
  end if;

  select count(*) into v_taken from public.bookings
   where session_id = p_session_id and booking_status <> 'Cancelled';
  if v_taken >= v_session.capacity then
    return public.result(false, 'class_full', 'Class is full');
  end if;

  if v_has_old then   -- re-booking after a cancellation re-uses the row (UNIQUE rule)
    update public.bookings
       set booking_status = 'Confirmed', booking_time = now(), cancelled_at = null, fee_forfeited = false
     where booking_id = v_existing.booking_id;
  else
    insert into public.bookings (member_id, session_id) values (v_member.member_id, p_session_id);
  end if;
  return public.result(true, 'booked', 'Booking confirmed!');
exception when unique_violation then
  return public.result(false, 'already_booked', 'You have already booked this class');
end $$;

-- CANCEL (FR-06). Free until 3 hours before start. Later than that the
-- booking fee is forfeited, and the caller must confirm (p_accept_fee = true).
create function public.cancel_booking(p_booking_id bigint, p_accept_fee boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_b     public.bookings%rowtype;
  v_start timestamptz;
  v_late  boolean;
begin
  select b.* into v_b
    from public.bookings b
    join public.members m on m.member_id = b.member_id
   where b.booking_id = p_booking_id and m.auth_user_id = auth.uid()
   for update of b;
  if not found then
    return public.result(false, 'booking_not_found', 'Booking not found.');
  end if;
  if v_b.booking_status <> 'Confirmed' then
    return public.result(false, 'not_cancellable', 'Only confirmed bookings can be cancelled.');
  end if;
  select start_time into v_start from public.class_sessions where session_id = v_b.session_id;
  if v_start <= now() then
    return public.result(false, 'class_started', 'This class has already started.');
  end if;

  v_late := v_start - now() < interval '3 hours';
  if v_late and not p_accept_fee then
    return public.result(false, 'late_cancel_needs_confirm',
      'The class starts in less than 3 hours. If you cancel, the booking fee will be forfeited.');
  end if;

  update public.bookings
     set booking_status = 'Cancelled', cancelled_at = now(), fee_forfeited = v_late
   where booking_id = p_booking_id;

  if v_late then
    return public.result(true, 'cancelled_fee_forfeited', 'Booking cancelled. The booking fee is forfeited.');
  end if;
  return public.result(true, 'cancelled', 'Booking cancelled. No fee charged.');
end $$;

-- CANCEL A WHOLE CLASS (admin). The class stays in the database (bookings point
-- to it), is marked cancelled and disappears from the schedule. Its confirmed
-- bookings are cancelled free of charge; members see "Cancelled by the gym".
create function public.cancel_session(p_session_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_s public.class_sessions%rowtype;
  v_n int;
begin
  if not public.is_admin() then
    return public.result(false, 'forbidden', 'Only admins can cancel classes.');
  end if;
  select * into v_s from public.class_sessions where session_id = p_session_id for update;
  if not found then
    return public.result(false, 'session_not_found', 'Class session not found.');
  end if;
  if v_s.cancelled_at is not null then
    return public.result(false, 'session_is_cancelled', 'This class is already cancelled.');
  end if;
  if v_s.start_time <= now() then
    return public.result(false, 'class_started', 'This class has already started.');
  end if;

  update public.bookings
     set booking_status = 'Cancelled', cancelled_at = now(), fee_forfeited = false
   where session_id = p_session_id and booking_status = 'Confirmed';
  get diagnostics v_n = row_count;
  update public.class_sessions set cancelled_at = now() where session_id = p_session_id;
  return public.result(true, 'session_cancelled_done',
    format('Class cancelled. %s booking(s) cancelled free of charge.', v_n));
end $$;

-- CHECK-IN (spec's multi-step transaction): insert the log + mark Attended.
-- If either step fails, the whole function rolls back.
create function public.check_in_booking(p_booking_id bigint, p_reader_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_b      public.bookings%rowtype;
  v_branch bigint;
  v_start  timestamptz;
  v_reader public.readers%rowtype;
begin
  if not public.is_staff() then
    return public.result(false, 'admin_only', 'Only admins and receptionists can record check-ins.');
  end if;
  select * into v_b from public.bookings where booking_id = p_booking_id for update;
  if not found then
    return public.result(false, 'booking_not_found', 'Booking not found.');
  end if;
  if v_b.booking_status = 'Attended' then
    return public.result(false, 'already_checked_in', 'Already checked in.');
  end if;
  if v_b.booking_status <> 'Confirmed' then
    return public.result(false, 'not_checkinable', 'This booking cannot be checked in.');
  end if;
  select * into v_reader from public.readers where reader_id = p_reader_id;
  if not found then
    return public.result(false, 'unknown_reader', 'Unknown reader.');
  end if;
  select branch_id, start_time into v_branch, v_start from public.class_sessions where session_id = v_b.session_id;
  if v_reader.branch_id <> v_branch then
    return public.result(false, 'wrong_branch_reader', 'This reader belongs to a different branch.');
  end if;
  -- check-in opens 30 minutes before the class starts
  if now() < v_start - interval '30 minutes' then
    return public.result(false, 'checkin_too_early', 'Check-in opens 30 minutes before the class starts.');
  end if;

  insert into public.check_in_logs (booking_id, reader_id) values (p_booking_id, p_reader_id);
  update public.bookings set booking_status = 'Attended' where booking_id = p_booking_id;
  return public.result(true, 'checked_in', 'Check-in recorded.');
end $$;

-- NO-SHOW: a booking still 'Confirmed' after its class has ended means the
-- member never checked in, so it becomes 'No-show' and the booking fee is
-- forfeited (same rule as a late cancellation). Only the time decides, so any
-- logged-in user may trigger it; the app calls it before reading bookings.
create function public.mark_no_shows() returns int
language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  update public.bookings b
     set booking_status = 'No-show', fee_forfeited = true
    from public.class_sessions s
   where s.session_id = b.session_id
     and b.booking_status = 'Confirmed'
     and s.end_time < now();
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- MANUAL CHECK-IN (Plan B when the NFC reader fails). Admin/receptionist only; the class
-- must have started. Works for 'Confirmed' and for 'No-show' (the member did
-- come, the reader just didn't record it), so the forfeited fee is returned.
create function public.manual_check_in(p_booking_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_b     public.bookings%rowtype;
  v_start timestamptz;
begin
  if not public.is_staff() then
    return public.result(false, 'admin_only', 'Only admins and receptionists can record check-ins.');
  end if;
  select * into v_b from public.bookings where booking_id = p_booking_id for update;
  if not found then
    return public.result(false, 'booking_not_found', 'Booking not found.');
  end if;
  if v_b.booking_status = 'Attended' then
    return public.result(false, 'already_checked_in', 'Already checked in.');
  end if;
  if v_b.booking_status not in ('Confirmed', 'No-show') then
    return public.result(false, 'not_checkinable', 'This booking cannot be checked in.');
  end if;
  select start_time into v_start from public.class_sessions where session_id = v_b.session_id;
  if v_start > now() then
    return public.result(false, 'class_not_started', 'The class has not started yet.');
  end if;

  insert into public.check_in_logs (booking_id, reader_id, is_manual) values (p_booking_id, null, true);
  update public.bookings set booking_status = 'Attended', fee_forfeited = false where booking_id = p_booking_id;
  return public.result(true, 'checked_in_manual', 'Marked as attended manually.');
end $$;

-- FR-07: remember the member's language for the next login.
create function public.set_my_language(p_lang text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_lang not in ('kk', 'en', 'ru') then
    return public.result(false, 'bad_language', 'Unsupported language.');
  end if;
  update public.members set preferred_language = p_lang where auth_user_id = auth.uid();
  return public.result(true, 'saved', 'Saved.');
end $$;

-- Membership renewal (imitation online payment; updates status and expiry only).
create function public.renew_membership(p_months int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member public.members%rowtype;
  v_today  date := (now() at time zone 'Asia/Almaty')::date;
  v_base   date;
  v_expiry date;
begin
  select * into v_member from public.members where auth_user_id = auth.uid() for update;
  if not found then
    return public.result(false, 'not_signed_in', 'Please log in first.');
  end if;
  if v_member.role in ('Admin', 'Receptionist') then
    return public.result(false, 'staff_cannot_renew', 'Staff accounts do not have a membership to renew.');
  end if;
  if v_member.membership_status = 'Suspended' then
    return public.result(false, 'membership_suspended', 'Your membership is suspended. Please contact the front desk.');
  end if;
  if p_months not in (1, 3, 6) then
    return public.result(false, 'invalid_plan', 'Please choose a valid renewal plan.');
  end if;

  v_base := greatest(coalesce(v_member.membership_expiry, v_today), v_today);
  v_expiry := (v_base + make_interval(months => p_months))::date;

  update public.members
     set membership_status = 'Active',
         membership_expiry = v_expiry
   where member_id = v_member.member_id;

  insert into public.membership_renewals (member_id, months, price_kzt)
  values (v_member.member_id, p_months, case p_months when 1 then 15000 when 3 then 40000 else 72000 end);

  return public.result(true, 'membership_renewed', 'Membership renewed!')
    || jsonb_build_object('membership_expiry', v_expiry);
end $$;

-- Admin analytics dashboard: club visits + renewal revenue (admin only).
create function public.admin_analytics(p_days int default null, p_branch_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cutoff          timestamptz := case when p_days is not null and p_days > 0 then now() - make_interval(days => p_days) else null end;
  v_visits_total    int := 0;
  v_visits_now      int := 0;
  v_visit_hours     jsonb := '[]'::jsonb;
  v_visits_branch   jsonb := '[]'::jsonb;
  v_renewals_count  int := 0;
  v_revenue_kzt     bigint := 0;
  v_renewals_plan   jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then
    return null;
  end if;

  select count(*)::int, coalesce(sum(price_kzt), 0)::bigint
    into v_renewals_count, v_revenue_kzt
    from public.membership_renewals
   where v_cutoff is null or renewed_at >= v_cutoff;

  select coalesce(jsonb_agg(jsonb_build_object('months', p.months, 'count', coalesce(r.cnt, 0), 'revenue_kzt', coalesce(r.rev, 0)) order by p.months), '[]'::jsonb)
    into v_renewals_plan
    from (values (1), (3), (6)) as p(months)
    left join (
      select months, count(*)::int as cnt, sum(price_kzt)::bigint as rev
        from public.membership_renewals
       where v_cutoff is null or renewed_at >= v_cutoff
       group by months
    ) r on r.months = p.months;

  if to_regclass('public.club_visits') is not null and to_regprocedure('public.visit_is_open(timestamptz,timestamptz)') is not null then
    execute $q$
      select count(*)::int
        from public.club_visits v
       where ($1 is null or v.entered_at >= $1)
         and ($2 is null or v.branch_id = $2)
    $q$ into v_visits_total using v_cutoff, p_branch_id;

    execute $q$
      select count(*)::int
        from public.club_visits v
       where public.visit_is_open(v.left_at, v.entered_at)
         and ($1 is null or v.branch_id = $1)
    $q$ into v_visits_now using p_branch_id;

    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('hour', h.hr, 'count', h.cnt) order by h.hr), '[]'::jsonb)
        from (
          select extract(hour from (v.entered_at at time zone 'Asia/Almaty'))::int as hr, count(*)::int as cnt
            from public.club_visits v
           where ($1 is null or v.entered_at >= $1)
             and ($2 is null or v.branch_id = $2)
           group by 1
        ) h
    $q$ into v_visit_hours using v_cutoff, p_branch_id;

    execute $q$
      select coalesce(jsonb_agg(to_jsonb(t) order by t.branch_name), '[]'::jsonb)
        from (
          select b.branch_id, b.branch_name,
                 coalesce(b.club_capacity, 60)::int as capacity,
                 (select count(*)::int from public.club_visits v
                   where v.branch_id = b.branch_id
                     and ($1 is null or v.entered_at >= $1)) as visits,
                 (select count(*)::int from public.club_visits v
                   where v.branch_id = b.branch_id
                     and public.visit_is_open(v.left_at, v.entered_at)) as present
            from public.branches b
           where ($2 is null or b.branch_id = $2)
        ) t
    $q$ into v_visits_branch using v_cutoff, p_branch_id;
  end if;

  return jsonb_build_object(
    'visits_total', v_visits_total,
    'visits_now', v_visits_now,
    'visit_hours', v_visit_hours,
    'visits_by_branch', v_visits_branch,
    'renewals_count', v_renewals_count,
    'revenue_kzt', v_revenue_kzt,
    'renewals_by_plan', v_renewals_plan
  );
end $$;

-- Admins may not remove their own Admin role by accident (avoids lock-out).
create function public.protect_own_admin_role() returns trigger
language plpgsql as $$
begin
  if old.auth_user_id = auth.uid() and old.role = 'Admin' and new.role <> 'Admin' then
    raise exception 'cannot_demote_self';
  end if;
  -- (auth.uid() is null for internal actions such as deleting an auth user)
  if auth.uid() is not null and new.auth_user_id is distinct from old.auth_user_id then
    raise exception 'cannot_change_login';
  end if;
  return new;
end $$;

create trigger trg_protect_admin
before update on public.members
for each row execute function public.protect_own_admin_role();

-- ---------------------------------------------------------------------
-- NEW USER -> MEMBER ROW (FR-04)
-- Registration sends name, surname, phone and language as user metadata.
-- DEMO DEFAULT: 30 days of membership. Change to your business rule.
-- ---------------------------------------------------------------------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.members (auth_user_id, member_name, member_surname, membership_expiry,
                              phone_number, preferred_language)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data->>'member_name'), ''), 'Member'),
    coalesce(nullif(trim(new.raw_user_meta_data->>'member_surname'), ''), 'Member'),
    current_date + 30,
    new.raw_user_meta_data->>'phone_number',
    coalesce(nullif(new.raw_user_meta_data->>'preferred_language', ''), 'en')
  );
  return new;
end $$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- PERMISSIONS
-- ---------------------------------------------------------------------
revoke all on function public.book_session(bigint)                from public, anon;
revoke all on function public.cancel_booking(bigint, boolean)     from public, anon;
revoke all on function public.check_in_booking(bigint, text)      from public, anon;
revoke all on function public.set_my_language(text)               from public, anon;
revoke all on function public.mark_no_shows()                      from public, anon;
revoke all on function public.manual_check_in(bigint)               from public, anon;
revoke all on function public.cancel_session(bigint)                from public, anon;
revoke all on function public.renew_membership(int)                 from public, anon;
revoke all on function public.admin_analytics(int, bigint)          from public, anon;
grant execute on function public.book_session(bigint)             to authenticated;
grant execute on function public.cancel_booking(bigint, boolean)  to authenticated;
grant execute on function public.check_in_booking(bigint, text)   to authenticated;
grant execute on function public.set_my_language(text)            to authenticated;
grant execute on function public.mark_no_shows()                   to authenticated;
grant execute on function public.manual_check_in(bigint)            to authenticated;
grant execute on function public.cancel_session(bigint)             to authenticated;
grant execute on function public.renew_membership(int)              to authenticated;
grant execute on function public.admin_analytics(int, bigint)       to authenticated;

revoke all on public.v_me, public.v_bookings, public.v_trainer_roster, public.v_readers from anon;
grant select on public.v_sessions, public.v_trainers to anon, authenticated;
grant select on public.v_me, public.v_bookings, public.v_trainer_roster, public.v_readers,
                public.v_attendance_report to authenticated;

-- Catalog tables: RLS above decides who may actually read/write.
revoke all on public.branches, public.rooms, public.trainers, public.classes, public.class_sessions,
              public.members, public.bookings, public.readers, public.check_in_logs from anon;
revoke all on public.membership_renewals from anon, authenticated;
grant select on public.branches to anon;
grant select, insert, update, delete on public.branches, public.rooms, public.trainers,
             public.classes, public.class_sessions to authenticated;
grant select, update on public.members to authenticated;
grant select on public.readers to authenticated;

-- ---------------------------------------------------------------------
-- MEMBERSHIP FREEZE (same as migration_membership_freeze.sql).
-- The waitlist / club_visits guards are created only if those tables
-- exist; on a fresh install run migration_membership_freeze.sql again
-- after the other migrations to add them.
-- ---------------------------------------------------------------------
-- ---------- 1. Table ----------
create table if not exists public.membership_freezes (
  freeze_id      bigint generated always as identity primary key,
  member_id      bigint not null references public.members(member_id) on delete cascade,
  start_date     date not null,
  end_date       date not null,                 -- inclusive: the last frozen day
  created_at     timestamptz not null default now(),
  ended_early_at timestamptz,                   -- set when the member unfroze early
  check (end_date >= start_date)
);
create index if not exists membership_freezes_member on public.membership_freezes (member_id, start_date);

alter table public.membership_freezes enable row level security;
-- read and written only through the functions below
revoke all on public.membership_freezes from anon, authenticated;

-- ---------- 2. Helper: is the member frozen on this day? ----------
create or replace function public.is_frozen_on(p_member_id bigint, p_day date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.membership_freezes
                  where member_id = p_member_id and p_day between start_date and end_date);
$$;

-- ---------- 3. Freeze ----------
create or replace function public.freeze_membership(p_start date, p_days int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_m      public.members%rowtype;
  v_today  date := (now() at time zone 'Asia/Almaty')::date;
  v_start  date := coalesce(p_start, (now() at time zone 'Asia/Almaty')::date);
  v_end    date;
  v_used   int;
  v_n      int;
  v_expiry date;
begin
  select * into v_m from public.members where auth_user_id = auth.uid() for update;
  if not found then
    return public.result(false, 'not_signed_in', 'Please log in first.');
  end if;
  if v_m.role in ('Admin', 'Receptionist') then
    return public.result(false, 'staff_cannot_freeze', 'Staff accounts do not have a membership to freeze.');
  end if;
  if v_m.membership_status = 'Suspended' then
    return public.result(false, 'membership_suspended', 'Your membership is suspended. Please contact the front desk.');
  end if;
  if v_m.membership_expiry < v_today then
    return public.result(false, 'membership_expired', 'Your membership has expired. Please renew it.');
  end if;
  if p_days is null or p_days not in (7, 14, 30) then
    return public.result(false, 'invalid_freeze_days', 'Please choose 7, 14 or 30 days.');
  end if;
  if v_start < v_today or v_start > v_today + 14 then
    return public.result(false, 'invalid_freeze_start', 'The freeze can start today or within the next 14 days.');
  end if;
  if v_start > v_m.membership_expiry then
    return public.result(false, 'freeze_after_expiry', 'The freeze must start before your membership ends.');
  end if;
  if exists (select 1 from public.membership_freezes where member_id = v_m.member_id and end_date >= v_today) then
    return public.result(false, 'already_frozen', 'You already have a freeze. End it first.');
  end if;

  select coalesce(sum(end_date - start_date + 1), 0) into v_used
    from public.membership_freezes
   where member_id = v_m.member_id
     and extract(year from start_date) = extract(year from v_start);
  if v_used + p_days > 30 then
    return public.result(false, 'freeze_limit_reached', 'You can freeze at most 30 days per year.')
      || jsonb_build_object('days_left', greatest(30 - v_used, 0));
  end if;

  v_end := v_start + p_days - 1;

  select count(*) into v_n
    from public.bookings b
    join public.class_sessions s on s.session_id = b.session_id
   where b.member_id = v_m.member_id
     and b.booking_status = 'Confirmed'
     and s.cancelled_at is null
     and (s.start_time at time zone 'Asia/Almaty')::date between v_start and v_end;
  if v_n > 0 then
    return public.result(false, 'freeze_has_bookings', 'Cancel your bookings inside the freeze period first.')
      || jsonb_build_object('count', v_n);
  end if;

  insert into public.membership_freezes (member_id, start_date, end_date)
  values (v_m.member_id, v_start, v_end);

  -- leave the queues of classes inside the freeze (the waitlist migration may be missing)
  if to_regclass('public.waitlist') is not null then
    execute $q$
      update public.waitlist w set status = 'Left', updated_at = now()
        from public.class_sessions s
       where s.session_id = w.session_id and w.member_id = $1 and w.status = 'Waiting'
         and (s.start_time at time zone 'Asia/Almaty')::date between $2 and $3
    $q$ using v_m.member_id, v_start, v_end;
  end if;

  v_expiry := v_m.membership_expiry + p_days;
  update public.members set membership_expiry = v_expiry where member_id = v_m.member_id;

  return public.result(true, 'membership_frozen_ok', 'Membership frozen.')
    || jsonb_build_object('start_date', v_start, 'end_date', v_end, 'membership_expiry', v_expiry);
end $$;

-- ---------- 4. Unfreeze (end early / cancel a planned freeze) ----------
create or replace function public.unfreeze_membership() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_m      public.members%rowtype;
  v_f      public.membership_freezes%rowtype;
  v_today  date := (now() at time zone 'Asia/Almaty')::date;
  v_back   int;
  v_expiry date;
begin
  select * into v_m from public.members where auth_user_id = auth.uid() for update;
  if not found then
    return public.result(false, 'not_signed_in', 'Please log in first.');
  end if;
  select * into v_f from public.membership_freezes
   where member_id = v_m.member_id and end_date >= v_today
   order by start_date limit 1
   for update;
  if not found then
    return public.result(false, 'not_frozen', 'There is no active or planned freeze.');
  end if;

  if v_f.start_date >= v_today then
    -- not started yet (or started today): cancelled completely, all days come back
    v_back := v_f.end_date - v_f.start_date + 1;
    delete from public.membership_freezes where freeze_id = v_f.freeze_id;
  else
    -- days from today on come back; today is already not frozen
    v_back := v_f.end_date - v_today + 1;
    update public.membership_freezes
       set end_date = v_today - 1, ended_early_at = now()
     where freeze_id = v_f.freeze_id;
  end if;

  v_expiry := v_m.membership_expiry - v_back;
  update public.members set membership_expiry = v_expiry where member_id = v_m.member_id;

  return public.result(true, 'membership_unfrozen', 'Membership unfrozen.')
    || jsonb_build_object('membership_expiry', v_expiry);
end $$;

-- ---------- 5. My freeze (for the profile page) ----------
create or replace function public.my_freeze() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_mid   bigint;
  v_today date := (now() at time zone 'Asia/Almaty')::date;
  v_f     public.membership_freezes%rowtype;
  v_used  int;
begin
  select member_id into v_mid from public.members where auth_user_id = auth.uid();
  if v_mid is null then return null; end if;
  select * into v_f from public.membership_freezes
   where member_id = v_mid and end_date >= v_today
   order by start_date limit 1;
  select coalesce(sum(end_date - start_date + 1), 0) into v_used
    from public.membership_freezes
   where member_id = v_mid and extract(year from start_date) = extract(year from v_today);
  return jsonb_build_object(
    'current', case when v_f.freeze_id is null then null else jsonb_build_object(
      'freeze_id', v_f.freeze_id, 'start_date', v_f.start_date, 'end_date', v_f.end_date,
      'active', v_f.start_date <= v_today) end,
    'used_days', v_used,
    'max_days', 30);
end $$;

-- ---------- 6. Guards (triggers) ----------
-- A booking that becomes Confirmed for a frozen day is refused. Only when the
-- member does it themself: promote_waitlist() runs inside SOMEONE ELSE's
-- cancellation and must never fail (the freeze already removed the member
-- from those queues).
create or replace function public.freeze_guard_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_day date;
begin
  if new.booking_status = 'Confirmed'
     and (tg_op = 'INSERT' or old.booking_status is distinct from 'Confirmed') then
    select (start_time at time zone 'Asia/Almaty')::date into v_day
      from public.class_sessions where session_id = new.session_id;
    if public.is_frozen_on(new.member_id, v_day)
       and exists (select 1 from public.members where member_id = new.member_id and auth_user_id = auth.uid()) then
      raise exception 'membership_frozen: your membership is frozen on this day';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_freeze_guard_booking on public.bookings;
create trigger trg_freeze_guard_booking
before insert or update of booking_status on public.bookings
for each row execute function public.freeze_guard_booking();

create or replace function public.freeze_guard_waitlist() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_day date;
begin
  if new.status = 'Waiting' then
    select (start_time at time zone 'Asia/Almaty')::date into v_day
      from public.class_sessions where session_id = new.session_id;
    if public.is_frozen_on(new.member_id, v_day) then
      raise exception 'membership_frozen: your membership is frozen on this day';
    end if;
  end if;
  return new;
end $$;

create or replace function public.freeze_guard_visit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_frozen_on(new.member_id, (now() at time zone 'Asia/Almaty')::date) then
    raise exception 'visit_membership_frozen: the membership is frozen today';
  end if;
  return new;
end $$;

-- these tables come from other migrations; skip them if they are missing
do $$
begin
  if to_regclass('public.waitlist') is not null then
    drop trigger if exists trg_freeze_guard_waitlist on public.waitlist;
    create trigger trg_freeze_guard_waitlist
    before insert on public.waitlist
    for each row execute function public.freeze_guard_waitlist();
  end if;
  if to_regclass('public.club_visits') is not null then
    drop trigger if exists trg_freeze_guard_visit on public.club_visits;
    create trigger trg_freeze_guard_visit
    before insert on public.club_visits
    for each row execute function public.freeze_guard_visit();
  end if;
end $$;

-- ---------- 7. Permissions ----------
revoke all on function public.is_frozen_on(bigint, date)        from public, anon, authenticated;
revoke all on function public.freeze_membership(date, int)      from public, anon;
revoke all on function public.unfreeze_membership()             from public, anon;
revoke all on function public.my_freeze()                       from public, anon;
grant execute on function public.freeze_membership(date, int)   to authenticated;
grant execute on function public.unfreeze_membership()          to authenticated;
grant execute on function public.my_freeze()                    to authenticated;
