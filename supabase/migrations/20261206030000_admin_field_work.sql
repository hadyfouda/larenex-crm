-- =====================================================================
-- Larenex CRM: an Admin can also do the field work, so a company can start
-- before it has reps: add customers in any brick, write and send a weekly plan,
-- make GPS visits, hand out samples and request activities.
-- * An Admin works in every brick of the company.
-- * A plan from someone with no manager above them (e.g. the Admin) is approved on sending.
-- =====================================================================

-- bricks the signed-in person may work in: all of the company's for an Admin,
-- otherwise their own plus their team's
create or replace function public.lx_scope_bricks() returns text[]
language sql stable security definer set search_path = public as $$
  select case
    when public.lx_is_admin() then
      (select coalesce(array_agg(b.name order by b.name), '{}') from public.lx_bricks b where b.company_id = public.lx_company())
    else
      (select coalesce(array_agg(distinct b), '{}')
         from public.lx_staff s, unnest(s.bricks) b
        where s.user_id in (select public.lx_team()) and s.active)
  end
$$;

create or replace function public.lx_plan_save(p_week date, p_entries jsonb, p_submit boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.lx_company();
  v_role text := public.lx_role();
  v_name text;
  v_manager uuid;
  v_plan public.lx_weekly_plans%rowtype;
  v_e jsonb;
  v_cust public.lx_customers%rowtype;
  v_brick text;
  v_place text;
  v_count int := 0;
begin
  if v_role is null or v_role not in ('Medical Rep', 'Admin') then raise exception 'Only a Medical Rep or an Admin writes a weekly plan'; end if;
  if p_week <> public.lx_week_start(p_week) then raise exception 'The plan must start on the first day of the week'; end if;
  if p_week < public.lx_week_start() then raise exception 'This week has already passed'; end if;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) > 120 then raise exception 'Too many entries'; end if;

  select display_name, manager_id into v_name, v_manager from public.lx_staff where user_id = v_uid;
  insert into public.lx_weekly_plans (company_id, rep_id, rep_name, week_start) values (v_company, v_uid, v_name, p_week)
  on conflict (rep_id, week_start) do nothing;
  select * into v_plan from public.lx_weekly_plans where rep_id = v_uid and week_start = p_week for update;
  delete from public.lx_plan_entries where plan_id = v_plan.id;

  for v_e in select * from jsonb_array_elements(p_entries) loop
    if (v_e->>'day')::date not between p_week and p_week + 6 then raise exception 'An entry is outside the week'; end if;
    v_brick := nullif(trim(v_e->>'brick'), '');
    v_place := nullif(trim(v_e->>'place_name'), '');
    if nullif(v_e->>'customer_id', '') is not null then
      select * into v_cust from public.lx_customers where id = (v_e->>'customer_id')::uuid and company_id = v_company;
      if not found then raise exception 'Unknown customer'; end if;
      v_brick := v_cust.brick;
      v_place := coalesce(v_place, v_cust.name);
    end if;
    if v_brick is null or v_place is null then raise exception 'Every entry needs a place and a brick'; end if;
    if not (v_brick = any (public.lx_scope_bricks())) then raise exception 'Brick % is not assigned to you', v_brick; end if;
    insert into public.lx_plan_entries (plan_id, day, brick, customer_id, place_name, purpose, time_from, time_to, note)
    values (v_plan.id, (v_e->>'day')::date, v_brick, nullif(v_e->>'customer_id', '')::uuid, left(v_place, 160),
            left(nullif(trim(v_e->>'purpose'), ''), 80),
            nullif(v_e->>'time_from', '')::time, nullif(v_e->>'time_to', '')::time,
            left(nullif(trim(v_e->>'note'), ''), 300));
    v_count := v_count + 1;
  end loop;

  if p_submit then
    if v_count = 0 then raise exception 'Add at least one visit before sending the plan'; end if;
    if v_role = 'Admin' or v_manager is null then
      -- nobody above them to approve it
      update public.lx_weekly_plans
         set status = 'approved', submitted_at = now(), reviewed_by = v_uid, reviewed_by_name = v_name,
             reviewed_at = now(), review_note = 'Approved on sending (no manager above)', updated_at = now()
       where id = v_plan.id;
    else
      update public.lx_weekly_plans
         set status = 'submitted', submitted_at = now(), reviewed_by = null, reviewed_by_name = null,
             reviewed_at = null, review_note = null, updated_at = now()
       where id = v_plan.id;
    end if;
  else
    update public.lx_weekly_plans
       set status = case when status = 'returned' then 'returned' else 'draft' end, updated_at = now()
     where id = v_plan.id;
  end if;
  return v_plan.id;
end $$;

-- an Admin can make GPS visits too
create or replace function public.lx_visit_start(
  p_customer_id uuid, p_place_name text, p_lat double precision default null, p_lng double precision default null,
  p_accuracy double precision default null, p_plan_entry_id uuid default null, p_joint_with uuid default null
) returns public.lx_visits
language plpgsql security definer set search_path = public as $$
declare
  me public.lx_staff;
  v_cust public.lx_customers%rowtype;
  v_place text := nullif(trim(coalesce(p_place_name, '')), '');
  v_brick text;
  v_distance integer;
  v_set_location boolean := false;
  r public.lx_visits;
begin
  select * into me from public.lx_staff where user_id = auth.uid() and active and company_id = public.lx_company();
  if me.user_id is null then raise exception 'Not registered in Larenex'; end if;
  if me.role not in ('Medical Rep', 'District Manager', 'Line Sales Manager', 'Admin') then raise exception 'Your role does not make field visits'; end if;
  if exists (select 1 from public.lx_visits where user_id = me.user_id and check_out_at is null) then
    raise exception 'You have an open visit. End it first.';
  end if;
  if p_customer_id is not null then
    select * into v_cust from public.lx_customers where id = p_customer_id and company_id = me.company_id;
    if not found then raise exception 'Unknown customer'; end if;
    if not (v_cust.brick = any (public.lx_scope_bricks())) then raise exception 'This customer is outside your bricks'; end if;
    v_place := v_cust.name;
    v_brick := v_cust.brick;
    if p_lat is not null and p_lng is not null then
      if v_cust.lat is not null and v_cust.lng is not null then
        v_distance := public.lx_distance_m(p_lat, p_lng, v_cust.lat, v_cust.lng);
      elsif coalesce(p_accuracy, 0) <= 100 then
        v_set_location := true;
        v_distance := 0;
      end if;
    end if;
  end if;
  if v_place is null then raise exception 'Choose a customer or type the place'; end if;
  if p_plan_entry_id is not null and not exists (
    select 1 from public.lx_plan_entries e join public.lx_weekly_plans p on p.id = e.plan_id
     where e.id = p_plan_entry_id and p.rep_id = me.user_id) then
    raise exception 'This plan entry is not yours';
  end if;
  if p_joint_with is not null and not exists (
    select 1 from public.lx_staff where user_id = p_joint_with and company_id = me.company_id and active
       and role in ('District Manager', 'Line Sales Manager', 'Admin')) then
    raise exception 'Choose a manager for the double visit';
  end if;
  insert into public.lx_visits (company_id, user_id, staff_name, staff_role, customer_id, place_name, brick, plan_entry_id, joint_with,
                                check_in_lat, check_in_lng, check_in_accuracy_m, distance_m, set_location)
  values (me.company_id, me.user_id, me.display_name, me.role, p_customer_id, left(v_place, 160), v_brick, p_plan_entry_id, p_joint_with,
          p_lat, p_lng, p_accuracy, v_distance, v_set_location)
  returning * into r;

  if v_set_location then
    -- first good GPS visit: this becomes the customer's location
    perform set_config('lx.visit_sets_location', '1', true);
    update public.lx_customers
       set lat = p_lat, lng = p_lng, location_set_at = now(), location_visit_id = r.id, location_accuracy_m = p_accuracy, updated_at = now()
     where id = p_customer_id and lat is null;
    perform set_config('lx.visit_sets_location', '', true);
  end if;
  return r;
end $$;

-- an Admin can request activities too
alter policy lx_activities_request on public.lx_activities
  with check (company_id = public.lx_company() and requested_by = auth.uid() and status = 'pending'
              and public.lx_role() in ('Medical Rep', 'District Manager', 'Admin') and brick = any (public.lx_scope_bricks())
              and (customer_id is null or exists (select 1 from public.lx_customers c where c.id = customer_id and c.company_id = public.lx_company())));
