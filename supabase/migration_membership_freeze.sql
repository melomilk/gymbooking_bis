-- =====================================================================
-- MEMBERSHIP FREEZE ("заморозка абонемента").
-- Run ONCE in the Supabase SQL Editor, after the other migrations.
-- Safe to run again. Purely additive: one new table, new functions and
-- triggers. No existing table, view or function is changed.
--
-- Rules (same as src/lib/demoApi.ts):
--   * Member / Trainer with an active membership freezes it for 7, 14 or 30 days.
--   * The freeze starts today or up to 14 days ahead, and not after the expiry date.
--   * At most 30 frozen days per calendar year, one freeze at a time.
--   * The expiry date moves forward by the number of frozen days.
--   * No confirmed bookings may fall inside the freeze (cancel them first);
--     the member leaves the waitlists of classes inside the freeze.
--   * While frozen: no booking / waitlist for those days, no entry to the club.
--   * Ending early gives the unused days back (expiry moves back).
--
-- The existing booking functions are NOT rewritten: the "frozen" check is a
-- trigger on bookings / waitlist / club_visits, so book_session(),
-- join_waitlist(), accept_buddy_invite() and visit_enter() all get it.
-- =====================================================================

begin;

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

commit;
