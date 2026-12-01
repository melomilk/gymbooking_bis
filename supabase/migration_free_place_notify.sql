-- =====================================================================
-- "TELL ME WHEN A PLACE IS FREE" instead of automatic booking from the
-- waitlist (QA). Run ONCE in the Supabase SQL Editor, after
-- migration_waitlist.sql (and migration_buddy_invite.sql if you use it).
-- Safe to run again.
--
-- The table public.waitlist stays; a 'Waiting' row now means "subscribed".
--   * Subscribe to a full class until it starts (no 3-hour cut-off).
--   * When a place frees up (someone cancels, the admin raises the capacity,
--     a held "going with a friend" place is released), NOBODY is booked:
--     every subscriber gets notified_at = now(), the bell shows
--     "a place is free", and whoever books first gets it (book_session()
--     still checks the capacity, so there are never too many bookings).
--   * The member books it -> the row becomes 'Promoted' (existing trigger).
--   * The class is cancelled -> rows become 'Expired' (as before).
-- Same rules as src/lib/demoApi.ts. Changed: column waitlist.notified_at,
-- functions promote_waitlist() and join_waitlist(), views v_waitlist_counts
-- and v_my_waitlist (one column added at the end). Triggers are unchanged:
-- they still call promote_waitlist(), which now only notifies.
-- =====================================================================

begin;

-- ---------- 1. Column ----------
alter table public.waitlist add column if not exists notified_at timestamptz;

-- ---------- 2. Places held for a friend (0 if the buddy migration is not applied) ----------
create or replace function public.held_places_safe(p_session_id bigint) returns int
language plpgsql stable security definer set search_path = public as $$
declare
  v_n int := 0;
begin
  if to_regclass('public.buddy_invites') is not null then
    execute 'select count(*)::int from public.buddy_invites
              where session_id = $1 and status = ''Pending'' and expires_at > now()'
      into v_n using p_session_id;
  end if;
  return v_n;
end $$;
revoke all on function public.held_places_safe(bigint) from public, anon, authenticated;

-- ---------- 3. A place may have freed up -> notify, don't book ----------
create or replace function public.promote_waitlist(p_session_id bigint) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_s     public.class_sessions%rowtype;
  v_taken int;
  v_n     int;
begin
  select * into v_s from public.class_sessions where session_id = p_session_id for update;
  if not found then return 0; end if;

  if v_s.cancelled_at is not null then
    update public.waitlist set status = 'Expired', status_reason = 'session_cancelled', updated_at = now()
     where session_id = p_session_id and status = 'Waiting';
    return 0;
  end if;
  if v_s.start_time <= now() then
    return 0;   -- started: booking is closed, nobody is notified
  end if;

  select count(*) into v_taken from public.bookings
   where session_id = p_session_id and booking_status <> 'Cancelled';
  v_taken := v_taken + public.held_places_safe(p_session_id);
  if v_taken >= v_s.capacity then
    return 0;
  end if;

  update public.waitlist set notified_at = now(), updated_at = now()
   where session_id = p_session_id and status = 'Waiting';
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.promote_waitlist(bigint) from public, anon, authenticated;

-- ---------- 4. Subscribe (until the class starts) ----------
create or replace function public.join_waitlist(p_session_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_m     public.members%rowtype;
  v_s     public.class_sessions%rowtype;
  v_taken int;
begin
  select * into v_m from public.members where auth_user_id = auth.uid() for update;
  if not found then
    return public.result(false, 'not_signed_in', 'Please log in first.');
  end if;
  if v_m.role in ('Admin', 'Receptionist') then
    return public.result(false, 'staff_cannot_book', 'Staff accounts cannot book classes.');
  end if;
  select * into v_s from public.class_sessions where session_id = p_session_id for update;
  if not found then
    return public.result(false, 'session_not_found', 'Class session not found.');
  end if;
  if v_s.cancelled_at is not null then
    return public.result(false, 'session_cancelled', 'This class has been cancelled.');
  end if;
  if v_s.start_time <= now() then
    return public.result(false, 'class_started', 'This class has already started.');
  end if;
  if v_m.membership_status = 'Suspended' then
    return public.result(false, 'membership_suspended', 'Your membership is suspended.');
  end if;
  if v_m.membership_expiry < (v_s.start_time at time zone 'Asia/Almaty')::date then
    return public.result(false, 'membership_expired', 'Your membership expires before this class.');
  end if;
  if exists (select 1 from public.bookings where member_id = v_m.member_id and session_id = p_session_id
               and booking_status in ('Confirmed', 'Attended')) then
    return public.result(false, 'already_booked', 'You have already booked this class');
  end if;
  if exists (select 1 from public.waitlist where member_id = v_m.member_id and session_id = p_session_id
               and status = 'Waiting') then
    return public.result(false, 'already_waiting', 'You are already subscribed to this class.');
  end if;
  if exists (
    select 1 from public.bookings b join public.class_sessions s on s.session_id = b.session_id
     where b.member_id = v_m.member_id and b.booking_status in ('Confirmed', 'Attended')
       and tstzrange(s.start_time, s.end_time) && tstzrange(v_s.start_time, v_s.end_time)) then
    return public.result(false, 'time_conflict', 'You already have another class booked at this time.');
  end if;
  select count(*) into v_taken from public.bookings
   where session_id = p_session_id and booking_status <> 'Cancelled';
  v_taken := v_taken + public.held_places_safe(p_session_id);
  if v_taken < v_s.capacity then
    return public.result(false, 'has_free_places', 'There are free places: just book the class.');
  end if;
  if (select count(*) from public.waitlist w join public.class_sessions s on s.session_id = w.session_id
       where w.member_id = v_m.member_id and w.status = 'Waiting' and s.start_time > now()) >= 5 then
    return public.result(false, 'waitlist_limit', 'You can be subscribed to at most 5 classes at a time.');
  end if;

  insert into public.waitlist (session_id, member_id) values (p_session_id, v_m.member_id);
  return public.result(true, 'waitlist_joined', 'Subscribed. We will notify you when a place frees up.');
exception when unique_violation then   -- double click: the partial unique index keeps one subscription
  return public.result(false, 'already_waiting', 'You are already subscribed to this class.');
end $$;
revoke all on function public.join_waitlist(bigint) from public, anon;
grant execute on function public.join_waitlist(bigint) to authenticated;

-- ---------- 5. Views ----------
create or replace view public.v_waitlist_counts as
select w.session_id, count(*)::int as waiting
from public.waitlist w
join public.class_sessions s on s.session_id = w.session_id
where w.status = 'Waiting' and s.cancelled_at is null and s.start_time > now()
group by w.session_id;

-- same columns as before + notified_at at the end
create or replace view public.v_my_waitlist as
select w.entry_id, w.session_id, w.booking_id, w.promoted_auto, w.status_reason, w.created_at, w.updated_at,
       case when w.status = 'Waiting' and (s.cancelled_at is not null or s.start_time <= now())
            then 'Expired' else w.status end as status,
       case when w.status = 'Waiting' then
         (select count(*) from public.waitlist q
           where q.session_id = w.session_id and q.status = 'Waiting'
             and (q.created_at, q.entry_id) <= (w.created_at, w.entry_id))::int end as position,
       c.class_name, t.trainer_name, br.branch_name, r.room_name, s.start_time, s.end_time,
       w.notified_at
from public.waitlist w
join public.members m on m.member_id = w.member_id
join public.class_sessions s on s.session_id = w.session_id
join public.classes  c  on c.class_id   = s.class_id
join public.trainers t  on t.trainer_id = s.trainer_id
join public.branches br on br.branch_id = s.branch_id
join public.rooms    r  on r.room_id    = s.room_id
where m.auth_user_id = auth.uid();

grant select on public.v_waitlist_counts to anon, authenticated;
revoke all on public.v_my_waitlist from anon;
grant select on public.v_my_waitlist to authenticated;

commit;
