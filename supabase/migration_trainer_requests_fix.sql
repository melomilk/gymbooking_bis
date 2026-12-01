-- =====================================================================
-- TRAINER CLASS REQUESTS: fixes after QA. Run ONCE in the Supabase SQL
-- Editor, after migration_session_requests.sql. Safe to run again.
-- No table changes; three functions are replaced (same signatures).
--
--   1. A request must be at least 6 hours ahead (was 1 hour).
--   2. Overlapping requests of the same trainer are allowed. The admin picks
--      one; approving a second one then fails with trainer_overlap.
--   3. A rejected request can be reviewed again (approved, or rejected with a
--      new reason). Approved and withdrawn requests stay final.
-- Same rules as src/lib/demoApi.ts.
-- =====================================================================

begin;

-- ---------- 1. Slot check without request_overlap ----------
-- p_skip_request is kept so the signature (and the grants) stay the same.
create or replace function public.session_slot_problem(
  p_trainer_id bigint, p_room_id bigint, p_start timestamptz, p_end timestamptz, p_skip_request bigint
) returns text
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.class_sessions s
                  where s.room_id = p_room_id and s.cancelled_at is null
                    and tstzrange(s.start_time, s.end_time) && tstzrange(p_start, p_end)) then 'room_overlap'
    when exists (select 1 from public.class_sessions s
                  where s.trainer_id = p_trainer_id and s.cancelled_at is null
                    and tstzrange(s.start_time, s.end_time) && tstzrange(p_start, p_end)) then 'trainer_overlap'
  end
$$;
revoke all on function public.session_slot_problem(bigint, bigint, timestamptz, timestamptz, bigint) from public, anon, authenticated;

-- ---------- 2. Send a request: at least 6 hours ahead ----------
create or replace function public.submit_session_request(
  p_class_id bigint, p_room_id bigint, p_start_time timestamptz, p_capacity int, p_note text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me      public.members%rowtype;
  v_class   public.classes%rowtype;
  v_room    public.rooms%rowtype;
  v_end     timestamptz;
  v_problem text;
  v_note    text := nullif(trim(coalesce(p_note, '')), '');
begin
  -- the member row is locked, so two parallel requests can't both pass the limit check
  select * into v_me from public.members where auth_user_id = auth.uid() for update;
  if not found then
    return public.result(false, 'not_signed_in', 'Please log in first.');
  end if;
  if v_me.role <> 'Trainer' or v_me.trainer_id is null then
    return public.result(false, 'trainer_only', 'Only trainers can propose classes.');
  end if;
  select * into v_class from public.classes where class_id = p_class_id;
  select * into v_room from public.rooms where room_id = p_room_id;
  if v_class.class_id is null or v_room.room_id is null or p_start_time is null then
    return public.result(false, 'required', 'Fill in all required fields.');
  end if;
  if p_start_time <= now() + interval '6 hours' then
    return public.result(false, 'request_too_soon', 'Propose a class at least 6 hours ahead.');
  end if;
  if p_start_time > now() + interval '60 days' then
    return public.result(false, 'request_too_far', 'Propose a class at most 60 days ahead.');
  end if;
  if p_capacity is null or p_capacity < 1 then
    return public.result(false, 'invalid_value', 'Invalid value.');
  end if;
  if p_capacity > v_room.max_capacity then
    return public.result(false, 'capacity_exceeds_room', 'The room is too small for this capacity.');
  end if;
  if length(coalesce(v_note, '')) > 300 then
    return public.result(false, 'invalid_value', 'The note is too long.');
  end if;
  if (select count(*) from public.session_requests
       where trainer_id = v_me.trainer_id and status = 'Pending') >= 10 then
    return public.result(false, 'request_limit', 'You can have at most 10 requests waiting.');
  end if;

  v_end := p_start_time + make_interval(mins => v_class.duration_min);
  v_problem := public.session_slot_problem(v_me.trainer_id, v_room.room_id, p_start_time, v_end, null);
  if v_problem is not null then
    return public.result(false, v_problem, 'This time is not free.');
  end if;

  insert into public.session_requests (trainer_id, requested_by, class_id, branch_id, room_id,
                                       start_time, end_time, capacity, note)
  values (v_me.trainer_id, v_me.member_id, v_class.class_id, v_room.branch_id, v_room.room_id,
          p_start_time, v_end, p_capacity, v_note);
  return public.result(true, 'request_sent', 'Request sent. The admin will review it.');
end $$;

-- ---------- 3. Review: Pending or Rejected ----------
create or replace function public.review_session_request(p_request_id bigint, p_approve boolean, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_q          public.session_requests%rowtype;
  v_admin      bigint;
  v_session    bigint;
  v_problem    text;
  v_constraint text;
begin
  if not public.is_admin() then
    return public.result(false, 'admin_only', 'Only admins can do this.');
  end if;
  select member_id into v_admin from public.members where auth_user_id = auth.uid();
  select * into v_q from public.session_requests where request_id = p_request_id for update;
  if not found then
    return public.result(false, 'request_not_found', 'Request not found.');
  end if;
  -- a rejected request can be reviewed again; approved / withdrawn ones are final
  if v_q.status not in ('Pending', 'Rejected') then
    return public.result(false, 'request_not_pending', 'This request has already been reviewed.');
  end if;

  if not p_approve then
    update public.session_requests
       set status = 'Rejected', reject_reason = left(nullif(trim(coalesce(p_reason, '')), ''), 300),
           reviewed_at = now(), reviewed_by = v_admin
     where request_id = p_request_id;
    return public.result(true, 'request_rejected', 'Request rejected.');
  end if;

  if v_q.start_time <= now() then
    return public.result(false, 'request_expired', 'The proposed time has already passed.');
  end if;
  -- someone may have taken the room or the trainer since the request was sent
  v_problem := public.session_slot_problem(v_q.trainer_id, v_q.room_id, v_q.start_time, v_q.end_time, v_q.request_id);
  if v_problem is not null then
    return public.result(false, v_problem, 'This time is no longer free.');
  end if;

  begin
    insert into public.class_sessions (class_id, trainer_id, branch_id, room_id, start_time, end_time, capacity)
    values (v_q.class_id, v_q.trainer_id, v_q.branch_id, v_q.room_id, v_q.start_time, v_q.end_time, v_q.capacity)
    returning session_id into v_session;
  exception
    when exclusion_violation then   -- the constraints on class_sessions, in case of a race
      get stacked diagnostics v_constraint = constraint_name;
      return public.result(false, case when v_constraint like '%trainer%' then 'trainer_overlap' else 'room_overlap' end,
                           'This time is no longer free.');
    when raise_exception then        -- check_session_capacity(): the room got smaller
      return public.result(false, 'capacity_exceeds_room', 'The room is too small for this capacity.');
  end;

  update public.session_requests
     set status = 'Approved', reject_reason = null, reviewed_at = now(), reviewed_by = v_admin, session_id = v_session
   where request_id = p_request_id;
  return public.result(true, 'request_approved', 'Approved. The class is in the schedule.');
end $$;

revoke all on function public.submit_session_request(bigint, bigint, timestamptz, int, text) from public, anon;
revoke all on function public.review_session_request(bigint, boolean, text)               from public, anon;
grant execute on function public.submit_session_request(bigint, bigint, timestamptz, int, text) to authenticated;
grant execute on function public.review_session_request(bigint, boolean, text)               to authenticated;

commit;
