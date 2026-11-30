-- =====================================================================
-- ADMIN ANALYTICS: membership renewal revenue tracking + analytics RPC.
-- Run ONCE in the Supabase SQL Editor for existing databases.
-- Purely additive: creates public.membership_renewals, updates
-- renew_membership() to log renewals, and adds admin_analytics().
-- =====================================================================

begin;

create table if not exists public.membership_renewals (
  renewal_id  bigint generated always as identity primary key,
  member_id   bigint not null references public.members(member_id) on delete cascade,
  months      int not null check (months in (1, 3, 6)),
  price_kzt   int not null check (price_kzt > 0),
  renewed_at  timestamptz not null default now()
);
create index if not exists membership_renewals_renewed_idx on public.membership_renewals (renewed_at);
alter table public.membership_renewals enable row level security;
revoke all on public.membership_renewals from anon, authenticated;

create or replace function public.renew_membership(p_months int) returns jsonb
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

create or replace function public.admin_analytics(p_days int default null, p_branch_id bigint default null) returns jsonb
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

revoke all on function public.admin_analytics(int, bigint) from public, anon;
grant execute on function public.admin_analytics(int, bigint) to authenticated;

commit;
