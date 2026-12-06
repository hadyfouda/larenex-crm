-- =====================================================================
-- Larenex CRM: switch the shared database to multi-company.
-- Paste ALL of this into the Supabase SQL editor (EVA SYNAPS project) and press Run.
--
-- 1) Removes the first (single-company) Larenex tables and functions. They hold no data yet.
--    Only objects whose name starts with lx_ are touched; no EVA table or function is changed.
-- 2) Creates the multi-company Larenex schema.
-- Afterwards, your own company and platform-admin access are added for you.
-- =====================================================================

drop table if exists public.lx_activities, public.lx_sample_ledger, public.lx_visits, public.lx_plan_entries,
  public.lx_weekly_plans, public.lx_customers, public.lx_products, public.lx_bricks, public.lx_settings,
  public.lx_staff, public.lx_platform_admins, public.lx_companies cascade;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'lx\_%'
  loop
    execute format('drop function %s cascade', f.sig);
  end loop;
end $$;

-- =====================================================================
-- Larenex CRM: schema (multi-company)
-- One database serves many pharma companies. Every row belongs to a company,
-- and Row Level Security keeps each company's data invisible to the others.
--
-- Rules:
--   * Companies and their first Admin are created by a platform admin through the
--     lx-staff-admin Edge Function (service role). Staff rows are created only there too.
--   * Visit and plan writes go through SECURITY DEFINER functions so times and GPS are set server side.
--   * Inside a company: Admin / Product Manager / Business Unit see everything,
--     a manager sees their team (everyone below them), a rep sees their own work and their bricks.
--   * A disabled company loses all access at once.
--   * Only lx_ objects are created, so this can share a database with other apps.
-- =====================================================================


-- ---------------------------------------------------------------- companies & platform admins

create table public.lx_companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  week_starts_on smallint not null default 6 check (week_starts_on between 0 and 6), -- 6 = Saturday
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- people who create and disable companies (the Larenex owner). Managed with SQL only.
create table public.lx_platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.lx_platform_admins enable row level security;

-- ---------------------------------------------------------------- staff & hierarchy

create table public.lx_staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  company_id uuid not null references public.lx_companies (id) on delete cascade,
  email text not null unique,
  display_name text not null,
  role text not null check (role in ('Admin', 'Medical Rep', 'District Manager', 'Line Sales Manager', 'Product Manager', 'Business Unit')),
  manager_id uuid references public.lx_staff (user_id) on delete set null,
  line text,
  district text,
  bricks text[] not null default '{}',
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (manager_id is distinct from user_id)
);
create index lx_staff_company_idx on public.lx_staff (company_id);
create index lx_staff_manager_idx on public.lx_staff (manager_id);

-- the signed-in person's company (null when they are not active staff of an active company)
create or replace function public.lx_company() returns uuid
language sql stable security definer set search_path = public as $$
  select s.company_id from public.lx_staff s join public.lx_companies c on c.id = s.company_id
   where s.user_id = auth.uid() and s.active and c.active
$$;

-- the signed-in person's role (null when they have no access)
create or replace function public.lx_role() returns text
language sql stable security definer set search_path = public as $$
  select s.role from public.lx_staff s join public.lx_companies c on c.id = s.company_id
   where s.user_id = auth.uid() and s.active and c.active
$$;

create or replace function public.lx_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.lx_role() = 'Admin', false)
$$;

create or replace function public.lx_is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.lx_platform_admins where user_id = auth.uid())
$$;

-- Admin, Product Manager and Business Unit work across their whole company
create or replace function public.lx_sees_all() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.lx_role() in ('Admin', 'Product Manager', 'Business Unit'), false)
$$;

-- the signed-in person and everyone below them in the hierarchy (same company only)
create or replace function public.lx_team() returns setof uuid
language sql stable security definer set search_path = public as $$
  with recursive t(id, depth) as (
    select s.user_id, 0 from public.lx_staff s where s.user_id = auth.uid() and s.active and s.company_id = public.lx_company()
    union
    select s.user_id, t.depth + 1 from public.lx_staff s join t on s.manager_id = t.id
     where t.depth < 6 and s.company_id = public.lx_company()
  )
  select id from t
$$;

-- true when the signed-in person is above p_user in the hierarchy (a manager of theirs, at any level)
create or replace function public.lx_manages(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user <> auth.uid() and p_user in (select public.lx_team())
$$;

-- bricks the signed-in person may work in: their own plus their team's
create or replace function public.lx_scope_bricks() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct b), '{}')
    from public.lx_staff s, unnest(s.bricks) b
   where s.user_id in (select public.lx_team()) and s.active
$$;

create or replace function public.lx_can_see_brick(p_brick text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.lx_sees_all() or p_brick = any (public.lx_scope_bricks())
$$;

-- the signed-in person's direct manager
create or replace function public.lx_my_manager() returns uuid
language sql stable security definer set search_path = public as $$
  select manager_id from public.lx_staff where user_id = auth.uid() and active
$$;

-- a manager must work in the same company, and a company never loses its last active Admin
create or replace function public.lx_staff_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if new.manager_id is not null and not exists (
    select 1 from public.lx_staff where user_id = new.manager_id and company_id = new.company_id) then
    raise exception 'The manager must work in the same company';
  end if;
  if tg_op = 'UPDATE' then
    if new.company_id <> old.company_id then raise exception 'Staff cannot move between companies'; end if;
    if old.role = 'Admin' and old.active and (new.role <> 'Admin' or not new.active) then
      if not exists (select 1 from public.lx_staff where company_id = old.company_id and role = 'Admin' and active and user_id <> old.user_id) then
        raise exception 'This is the last active Admin';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger lx_staff_guard before insert or update on public.lx_staff for each row execute function public.lx_staff_guard();

alter table public.lx_staff enable row level security;
create policy lx_staff_read on public.lx_staff for select to authenticated
  using (company_id = public.lx_company()
         and (public.lx_sees_all() or user_id in (select public.lx_team()) or user_id = public.lx_my_manager()));
-- no insert / update / delete policies: the lx-staff-admin Edge Function writes with the service role

alter table public.lx_companies enable row level security;
create policy lx_companies_read on public.lx_companies for select to authenticated
  using (id = public.lx_company() or public.lx_is_platform_admin());
-- changes go through lx_company_rename / lx_company_set_active and the Edge Function

-- a company Admin renames their own company
create or replace function public.lx_company_rename(p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.lx_is_admin() then raise exception 'Only an Admin can rename the company'; end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 120 then raise exception 'Enter a company name'; end if;
  update public.lx_companies set name = trim(p_name), updated_at = now() where id = public.lx_company();
end $$;

-- the platform admin turns a company on or off
create or replace function public.lx_company_set_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.lx_is_platform_admin() then raise exception 'Only the platform admin can do this'; end if;
  if not p_active and p_id = (select company_id from public.lx_staff where user_id = auth.uid()) then
    raise exception 'You cannot disable your own company';
  end if;
  update public.lx_companies set active = p_active, updated_at = now() where id = p_id;
  if not found then raise exception 'Company not found'; end if;
end $$;

-- the platform admin's list of companies (no company data, only counts)
create or replace function public.lx_company_list()
returns table (id uuid, name text, active boolean, created_at timestamptz, staff_count bigint, admins text[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.lx_is_platform_admin() then raise exception 'Only the platform admin can do this'; end if;
  return query
    select c.id, c.name, c.active, c.created_at,
           (select count(*) from public.lx_staff s where s.company_id = c.id and s.active),
           coalesce((select array_agg(s.email order by s.email) from public.lx_staff s
                      where s.company_id = c.id and s.role = 'Admin' and s.active), '{}')
      from public.lx_companies c
     order by c.created_at;
end $$;

-- ---------------------------------------------------------------- territories

create table public.lx_bricks (
  company_id uuid not null default public.lx_company() references public.lx_companies (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  region text not null default '',
  sector text not null default '',
  created_at timestamptz not null default now(),
  primary key (company_id, name)
);
alter table public.lx_bricks enable row level security;
create policy lx_bricks_read on public.lx_bricks for select to authenticated using (company_id = public.lx_company());
create policy lx_bricks_admin on public.lx_bricks for all to authenticated
  using (company_id = public.lx_company() and public.lx_is_admin())
  with check (company_id = public.lx_company() and public.lx_is_admin());

-- ---------------------------------------------------------------- products

create table public.lx_products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  company text not null default '', -- manufacturer (own or competitor)
  is_competitor boolean not null default false,
  category text not null default '',
  unit_price numeric(12, 2),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, name, company)
);
alter table public.lx_products enable row level security;
create policy lx_products_read on public.lx_products for select to authenticated using (company_id = public.lx_company());
create policy lx_products_admin on public.lx_products for all to authenticated
  using (company_id = public.lx_company() and public.lx_is_admin())
  with check (company_id = public.lx_company() and public.lx_is_admin());

-- ---------------------------------------------------------------- customers (doctors, pharmacies, hospitals ...)

create table public.lx_customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id) on delete cascade,
  customer_type text not null check (customer_type in ('doctor', 'pharmacy', 'hospital', 'clinic', 'medical_center', 'distributor', 'other')),
  name text not null check (length(trim(name)) between 1 and 160),
  specialty text not null default '',
  class text not null default 'B' check (class in ('A', 'B', 'C')),
  brick text not null,
  address text not null default '',
  phone text not null default '',
  lat double precision,
  lng double precision,
  monthly_target smallint not null default 2 check (monthly_target between 0 and 31),
  notes text not null default '',
  active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (company_id, brick) references public.lx_bricks (company_id, name) on update cascade
);
create index lx_customers_brick_idx on public.lx_customers (company_id, brick);
alter table public.lx_customers enable row level security;
create policy lx_customers_read on public.lx_customers for select to authenticated
  using (company_id = public.lx_company() and public.lx_can_see_brick(brick));
create policy lx_customers_insert on public.lx_customers for insert to authenticated
  with check (company_id = public.lx_company()
              and (public.lx_is_admin() or (public.lx_role() in ('Medical Rep', 'District Manager') and brick = any (public.lx_scope_bricks()))));
create policy lx_customers_update on public.lx_customers for update to authenticated
  using (company_id = public.lx_company()
         and (public.lx_is_admin() or (public.lx_role() in ('Medical Rep', 'District Manager') and brick = any (public.lx_scope_bricks()))))
  with check (company_id = public.lx_company()
              and (public.lx_is_admin() or (public.lx_role() in ('Medical Rep', 'District Manager') and brick = any (public.lx_scope_bricks()))));
create policy lx_customers_delete on public.lx_customers for delete to authenticated
  using (company_id = public.lx_company() and public.lx_is_admin());

-- ---------------------------------------------------------------- weekly plans (rep writes, manager approves)

create table public.lx_weekly_plans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id) on delete cascade,
  rep_id uuid not null references public.lx_staff (user_id) on delete cascade,
  rep_name text not null,
  week_start date not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'returned')),
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (rep_id, week_start)
);

create table public.lx_plan_entries (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.lx_weekly_plans (id) on delete cascade,
  day date not null,
  brick text not null,
  customer_id uuid references public.lx_customers (id) on delete set null,
  place_name text not null,
  purpose text,
  time_from time,
  time_to time,
  note text,
  created_at timestamptz not null default now()
);
create index lx_plan_entries_plan_idx on public.lx_plan_entries (plan_id);

alter table public.lx_weekly_plans enable row level security;
alter table public.lx_plan_entries enable row level security;
create policy lx_plans_read on public.lx_weekly_plans for select to authenticated
  using (company_id = public.lx_company() and (public.lx_sees_all() or rep_id in (select public.lx_team())));
create policy lx_plan_entries_read on public.lx_plan_entries for select to authenticated
  using (exists (select 1 from public.lx_weekly_plans p where p.id = plan_id and p.company_id = public.lx_company()
                  and (public.lx_sees_all() or p.rep_id in (select public.lx_team()))));

-- the first day of the week that contains p_day (Cairo time), using the company's week start
create or replace function public.lx_week_start(p_day date default (now() at time zone 'Africa/Cairo')::date) returns date
language sql stable security definer set search_path = public as $$
  select p_day - ((extract(dow from p_day)::int
                   - coalesce((select week_starts_on from public.lx_companies where id = public.lx_company()), 6) + 7) % 7)
$$;

create or replace function public.lx_plan_save(p_week date, p_entries jsonb, p_submit boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.lx_company();
  v_name text;
  v_plan public.lx_weekly_plans%rowtype;
  v_e jsonb;
  v_cust public.lx_customers%rowtype;
  v_brick text;
  v_place text;
  v_count int := 0;
begin
  if public.lx_role() is distinct from 'Medical Rep' then raise exception 'Only a Medical Rep writes a weekly plan'; end if;
  if p_week <> public.lx_week_start(p_week) then raise exception 'The plan must start on the first day of the week'; end if;
  if p_week < public.lx_week_start() then raise exception 'This week has already passed'; end if;
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) > 120 then raise exception 'Too many entries'; end if;

  select display_name into v_name from public.lx_staff where user_id = v_uid;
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
    update public.lx_weekly_plans
       set status = 'submitted', submitted_at = now(), reviewed_by = null, reviewed_by_name = null,
           reviewed_at = null, review_note = null, updated_at = now()
     where id = v_plan.id;
  else
    update public.lx_weekly_plans
       set status = case when status = 'returned' then 'returned' else 'draft' end, updated_at = now()
     where id = v_plan.id;
  end if;
  return v_plan.id;
end $$;

create or replace function public.lx_plan_review(p_plan uuid, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_rep uuid;
  v_name text;
begin
  select rep_id into v_rep from public.lx_weekly_plans where id = p_plan and company_id = public.lx_company();
  if v_rep is null then raise exception 'Plan not found'; end if;
  if not (public.lx_is_admin() or public.lx_manages(v_rep)) then raise exception 'Only the rep''s manager can review this plan'; end if;
  if p_decision not in ('approved', 'returned') then raise exception 'Invalid decision'; end if;
  if p_decision = 'returned' and coalesce(trim(p_note), '') = '' then raise exception 'Write a short note for the rep'; end if;
  select display_name into v_name from public.lx_staff where user_id = auth.uid();
  update public.lx_weekly_plans
     set status = p_decision, reviewed_by = auth.uid(), reviewed_by_name = v_name, reviewed_at = now(),
         review_note = left(nullif(trim(p_note), ''), 300), updated_at = now()
   where id = p_plan and status = 'submitted';
  if not found then raise exception 'This plan is not waiting for review'; end if;
end $$;

-- ---------------------------------------------------------------- visits (GPS check-in / check-out + call report)

create table public.lx_visits (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id) on delete cascade,
  user_id uuid not null references public.lx_staff (user_id) on delete cascade,
  staff_name text not null,
  staff_role text not null,
  customer_id uuid references public.lx_customers (id) on delete set null,
  place_name text not null,
  brick text,
  plan_entry_id uuid references public.lx_plan_entries (id) on delete set null,
  joint_with uuid references public.lx_staff (user_id) on delete set null, -- double visit: the manager who came along
  check_in_at timestamptz not null default now(),
  check_in_lat double precision,
  check_in_lng double precision,
  check_in_accuracy_m double precision,
  check_out_at timestamptz,
  check_out_lat double precision,
  check_out_lng double precision,
  check_out_accuracy_m double precision,
  products uuid[] not null default '{}', -- products discussed
  feedback text,
  next_step text,
  outcome text check (outcome in ('positive', 'neutral', 'negative', 'not_met')),
  created_at timestamptz not null default now()
);
create unique index lx_visits_one_open on public.lx_visits (user_id) where check_out_at is null;
create index lx_visits_user_day_idx on public.lx_visits (user_id, check_in_at desc);
create index lx_visits_company_day_idx on public.lx_visits (company_id, check_in_at desc);
create index lx_visits_customer_idx on public.lx_visits (customer_id);
alter table public.lx_visits enable row level security;
create policy lx_visits_read on public.lx_visits for select to authenticated
  using (company_id = public.lx_company()
         and (public.lx_sees_all() or user_id in (select public.lx_team()) or joint_with = auth.uid()));
-- writes only through lx_visit_start / lx_visit_end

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
                                check_in_lat, check_in_lng, check_in_accuracy_m)
  values (me.company_id, me.user_id, me.display_name, me.role, p_customer_id, left(v_place, 160), v_brick, p_plan_entry_id, p_joint_with,
          p_lat, p_lng, p_accuracy)
  returning * into r;
  return r;
end $$;

-- ---------------------------------------------------------------- samples (rep's in-hand stock)

create table public.lx_sample_ledger (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id) on delete cascade,
  rep_id uuid not null references public.lx_staff (user_id) on delete cascade,
  product_id uuid not null references public.lx_products (id) on delete restrict,
  qty integer not null check (qty <> 0), -- + issued to the rep, - given to a customer or corrected
  reason text not null check (reason in ('issued', 'given', 'returned', 'correction')),
  visit_id uuid references public.lx_visits (id) on delete set null,
  customer_id uuid references public.lx_customers (id) on delete set null,
  note text,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index lx_sample_ledger_rep_idx on public.lx_sample_ledger (rep_id, product_id);
alter table public.lx_sample_ledger enable row level security;
create policy lx_samples_read on public.lx_sample_ledger for select to authenticated
  using (company_id = public.lx_company() and (public.lx_sees_all() or rep_id in (select public.lx_team())));
create policy lx_samples_admin on public.lx_sample_ledger for insert to authenticated
  with check (company_id = public.lx_company() and public.lx_is_admin()
              and reason in ('issued', 'returned', 'correction') and created_by = auth.uid()
              and exists (select 1 from public.lx_staff s where s.user_id = rep_id and s.company_id = public.lx_company())
              and exists (select 1 from public.lx_products p where p.id = product_id and p.company_id = public.lx_company()));

create or replace function public.lx_visit_end(
  p_lat double precision default null, p_lng double precision default null, p_accuracy double precision default null,
  p_products uuid[] default '{}', p_feedback text default null, p_next_step text default null, p_outcome text default null,
  p_samples jsonb default '[]'
) returns public.lx_visits
language plpgsql security definer set search_path = public as $$
declare
  r public.lx_visits;
  v_s jsonb;
  v_qty int;
  v_bal int;
begin
  if p_outcome is not null and p_outcome not in ('positive', 'neutral', 'negative', 'not_met') then raise exception 'Invalid outcome'; end if;
  update public.lx_visits
     set check_out_at = now(), check_out_lat = p_lat, check_out_lng = p_lng, check_out_accuracy_m = p_accuracy,
         products = coalesce(p_products, '{}'),
         feedback = left(nullif(trim(coalesce(p_feedback, '')), ''), 1000),
         next_step = left(nullif(trim(coalesce(p_next_step, '')), ''), 300),
         outcome = p_outcome
   where user_id = auth.uid() and check_out_at is null and company_id = public.lx_company()
  returning * into r;
  if r.id is null then raise exception 'You have no open visit.'; end if;

  -- samples handed out during the visit come out of the rep's own stock
  if jsonb_typeof(p_samples) = 'array' then
    for v_s in select * from jsonb_array_elements(p_samples) loop
      v_qty := (v_s->>'qty')::int;
      if v_qty is null or v_qty <= 0 then continue; end if;
      select coalesce(sum(qty), 0) into v_bal from public.lx_sample_ledger
       where rep_id = auth.uid() and product_id = (v_s->>'product_id')::uuid;
      if v_bal < v_qty then raise exception 'Not enough samples in hand for one of the products'; end if;
      insert into public.lx_sample_ledger (company_id, rep_id, product_id, qty, reason, visit_id, customer_id, created_by)
      values (r.company_id, auth.uid(), (v_s->>'product_id')::uuid, -v_qty, 'given', r.id, r.customer_id, auth.uid());
    end loop;
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------- activities (round tables, medical days, conferences ...)

create table public.lx_activities (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id) on delete cascade,
  requested_by uuid not null default auth.uid() references public.lx_staff (user_id) on delete cascade,
  requested_by_name text not null,
  activity_type text not null check (activity_type in ('Round table', 'Medical day', 'Pharmacy day', 'Conference', 'Lecture', 'Other')),
  title text not null check (length(trim(title)) between 1 and 160),
  brick text not null,
  customer_id uuid references public.lx_customers (id) on delete set null,
  planned_date date not null,
  products uuid[] not null default '{}',
  expected_attendees integer check (expected_attendees >= 0),
  budget numeric(12, 2) check (budget >= 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'done', 'cancelled')),
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,
  actual_attendees integer check (actual_attendees >= 0),
  outcome_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.lx_activities enable row level security;
create policy lx_activities_read on public.lx_activities for select to authenticated
  using (company_id = public.lx_company() and (public.lx_sees_all() or requested_by in (select public.lx_team())));
create policy lx_activities_request on public.lx_activities for insert to authenticated
  with check (company_id = public.lx_company() and requested_by = auth.uid() and status = 'pending'
              and public.lx_role() in ('Medical Rep', 'District Manager') and brick = any (public.lx_scope_bricks())
              and (customer_id is null or exists (select 1 from public.lx_customers c where c.id = customer_id and c.company_id = public.lx_company())));

create or replace function public.lx_activity_decide(p_id uuid, p_decision text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_by uuid; v_name text;
begin
  select requested_by into v_by from public.lx_activities where id = p_id and company_id = public.lx_company();
  if v_by is null then raise exception 'Activity not found'; end if;
  if not (public.lx_is_admin() or public.lx_manages(v_by)) then raise exception 'Only the requester''s manager can decide'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Invalid decision'; end if;
  select display_name into v_name from public.lx_staff where user_id = auth.uid();
  update public.lx_activities set status = p_decision, decided_by_name = v_name, decided_at = now(),
         decision_note = left(nullif(trim(coalesce(p_note, '')), ''), 300), updated_at = now()
   where id = p_id and status = 'pending';
  if not found then raise exception 'This activity is not waiting for a decision'; end if;
end $$;

create or replace function public.lx_activity_close(p_id uuid, p_status text, p_attendees integer default null, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_by uuid;
begin
  select requested_by into v_by from public.lx_activities where id = p_id and company_id = public.lx_company();
  if v_by is null then raise exception 'Activity not found'; end if;
  if not (v_by = auth.uid() or public.lx_is_admin() or public.lx_manages(v_by)) then raise exception 'Not allowed'; end if;
  if p_status not in ('done', 'cancelled') then raise exception 'Invalid status'; end if;
  update public.lx_activities set status = p_status, actual_attendees = p_attendees,
         outcome_note = left(nullif(trim(coalesce(p_note, '')), ''), 1000), updated_at = now()
   where id = p_id and status in ('approved', 'pending');
  if not found then raise exception 'This activity cannot be closed'; end if;
end $$;

-- ---------------------------------------------------------------- brick rename follows everywhere (inside the company)

create or replace function public.lx_brick_renamed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.name <> old.name then
    update public.lx_staff set bricks = array_replace(bricks, old.name, new.name)
     where company_id = old.company_id and old.name = any (bricks);
    update public.lx_plan_entries e set brick = new.name
      from public.lx_weekly_plans p
     where p.id = e.plan_id and p.company_id = old.company_id and e.brick = old.name;
    update public.lx_visits set brick = new.name where company_id = old.company_id and brick = old.name;
    update public.lx_activities set brick = new.name where company_id = old.company_id and brick = old.name;
  end if;
  return new;
end $$;
create trigger lx_brick_renamed after update of name on public.lx_bricks for each row execute function public.lx_brick_renamed();

-- ---------------------------------------------------------------- grants

-- Only Larenex (lx_) functions are touched, so this is safe in a database
-- that also holds other apps' tables and functions.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'lx\_%'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
