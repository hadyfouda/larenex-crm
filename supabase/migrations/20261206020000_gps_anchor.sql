-- =====================================================================
-- Larenex CRM: the customer's GPS location comes from the first GPS visit.
-- * The first visit with a good GPS fix (accuracy 100 m or better) saves the customer's location.
-- * Every later visit stores its distance from that saved location (distance_m).
-- * Only an Admin can change or clear a saved location (clearing makes the next visit save it again).
-- =====================================================================

alter table public.lx_customers
  add column if not exists location_set_at timestamptz,
  add column if not exists location_visit_id uuid references public.lx_visits (id) on delete set null,
  add column if not exists location_accuracy_m double precision;

alter table public.lx_visits
  add column if not exists distance_m integer,            -- metres from the customer's saved location at check-in
  add column if not exists set_location boolean not null default false; -- this visit saved the customer's location

-- great-circle distance in metres
create or replace function public.lx_distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns integer language sql immutable set search_path = public as $$
  select round(2 * 6371000 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2)
           + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))::integer
$$;

-- a saved location is set by the first GPS visit (inside lx_visit_start) and changed only by an Admin
create or replace function public.lx_customer_location_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_from_visit boolean := coalesce(current_setting('lx.visit_sets_location', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    if not public.lx_is_admin() then
      new.lat := null; new.lng := null;
    end if;
  elsif (new.lat, new.lng) is distinct from (old.lat, old.lng) and not v_from_visit and not public.lx_is_admin() then
    raise exception 'Only an Admin can change a customer''s saved location';
  end if;
  if new.lat is null or new.lng is null then
    new.lat := null; new.lng := null;
    new.location_set_at := null; new.location_visit_id := null; new.location_accuracy_m := null;
  elsif not v_from_visit and (tg_op = 'INSERT' or (new.lat, new.lng) is distinct from (old.lat, old.lng)) then
    -- set by an Admin by hand
    new.location_set_at := now(); new.location_visit_id := null; new.location_accuracy_m := null;
  end if;
  return new;
end $$;
create or replace trigger lx_customer_location_guard before insert or update on public.lx_customers
  for each row execute function public.lx_customer_location_guard();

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
  if me.role not in ('Medical Rep', 'District Manager', 'Line Sales Manager') then raise exception 'Your role does not make field visits'; end if;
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

revoke execute on function public.lx_distance_m(double precision, double precision, double precision, double precision) from public, anon;
grant execute on function public.lx_distance_m(double precision, double precision, double precision, double precision) to authenticated;
revoke execute on function public.lx_customer_location_guard() from public, anon;
revoke execute on function public.lx_visit_start(uuid, text, double precision, double precision, double precision, uuid, uuid) from public, anon;
grant execute on function public.lx_visit_start(uuid, text, double precision, double precision, double precision, uuid, uuid) to authenticated;
