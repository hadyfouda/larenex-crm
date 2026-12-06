-- Larenex: rep targets (quotas) and the monthly KPI review.
-- * lx_kpi_targets: one company default row (rep_id null) and optional per-rep rows. A null column
--   on a rep row means "use the company default"; a null default means "no target".
-- * lx_kpi_reviews: the manager's monthly review of a rep (score, KPI snapshot, comment).
-- Writes go through lx_kpi_target_save / lx_kpi_review_save (Admin, or the rep's manager).

create table if not exists public.lx_kpi_targets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id),
  rep_id uuid references public.lx_staff (user_id),
  min_doctors integer check (min_doctors >= 0),            -- HCP count in the list
  min_hco integer check (min_hco >= 0),                    -- hospitals, clinics, medical centers
  min_pharmacies integer check (min_pharmacies >= 0),
  hcp_calls_per_day numeric(5, 1) check (hcp_calls_per_day >= 0),
  hco_calls_per_day numeric(5, 1) check (hco_calls_per_day >= 0),
  pharmacy_calls_per_day numeric(5, 1) check (pharmacy_calls_per_day >= 0),
  coverage_pct integer check (coverage_pct between 0 and 100),
  frequency_pct integer check (frequency_pct between 0 and 100),
  class_a_pct integer check (class_a_pct between 0 and 100),
  field_days integer check (field_days between 0 and 31),
  plan_pct integer check (plan_pct between 0 and 100),
  max_gps_flag_pct integer check (max_gps_flag_pct between 0 and 100),
  updated_by uuid,
  updated_by_name text,
  updated_at timestamptz not null default now()
);
create unique index if not exists lx_kpi_targets_one
  on public.lx_kpi_targets (company_id, (coalesce(rep_id, '00000000-0000-0000-0000-000000000000'::uuid)));
alter table public.lx_kpi_targets enable row level security;
create policy lx_kpi_targets_read on public.lx_kpi_targets for select to authenticated
  using (company_id = public.lx_company()
         and (rep_id is null or public.lx_sees_all() or rep_id = auth.uid() or public.lx_manages(rep_id)));

create table if not exists public.lx_kpi_reviews (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id),
  rep_id uuid not null references public.lx_staff (user_id),
  month date not null check (extract(day from month) = 1),
  score integer check (score between 0 and 100),
  kpis jsonb not null default '{}'::jsonb,
  comment text check (length(comment) <= 2000),
  reviewed_by uuid,
  reviewed_by_name text,
  reviewed_at timestamptz not null default now(),
  unique (rep_id, month)
);
create index if not exists lx_kpi_reviews_company_month_idx on public.lx_kpi_reviews (company_id, month);
alter table public.lx_kpi_reviews enable row level security;
create policy lx_kpi_reviews_read on public.lx_kpi_reviews for select to authenticated
  using (company_id = public.lx_company()
         and (public.lx_sees_all() or rep_id = auth.uid() or public.lx_manages(rep_id)));

-- may the signed-in person set targets for / review this rep? (Admin, or a manager above the rep)
create or replace function public.lx_can_lead(p_rep uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.lx_staff where user_id = p_rep and company_id = public.lx_company())
     and (public.lx_is_admin() or (public.lx_role() in ('District Manager', 'Line Sales Manager') and public.lx_manages(p_rep)))
$$;

-- save targets: p_rep null = the company default (Admin only). Keys missing or null in p_t are stored as null.
create or replace function public.lx_kpi_target_save(p_rep uuid, p_t jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_company uuid := public.lx_company();
begin
  if v_company is null then raise exception 'No access'; end if;
  if p_rep is null then
    if not public.lx_is_admin() then raise exception 'Only an Admin sets the company default targets'; end if;
  elsif not public.lx_can_lead(p_rep) then
    raise exception 'Only an Admin or the rep''s manager sets targets';
  end if;
  select display_name into v_name from public.lx_staff where user_id = auth.uid();
  insert into public.lx_kpi_targets as t (company_id, rep_id, min_doctors, min_hco, min_pharmacies, hcp_calls_per_day, hco_calls_per_day, pharmacy_calls_per_day,
                                          coverage_pct, frequency_pct, class_a_pct, field_days, plan_pct, max_gps_flag_pct,
                                          updated_by, updated_by_name, updated_at)
  values (v_company, p_rep,
          nullif(p_t->>'min_doctors', '')::integer, nullif(p_t->>'min_hco', '')::integer, nullif(p_t->>'min_pharmacies', '')::integer,
          nullif(p_t->>'hcp_calls_per_day', '')::numeric, nullif(p_t->>'hco_calls_per_day', '')::numeric, nullif(p_t->>'pharmacy_calls_per_day', '')::numeric,
          nullif(p_t->>'coverage_pct', '')::integer, nullif(p_t->>'frequency_pct', '')::integer,
          nullif(p_t->>'class_a_pct', '')::integer, nullif(p_t->>'field_days', '')::integer,
          nullif(p_t->>'plan_pct', '')::integer, nullif(p_t->>'max_gps_flag_pct', '')::integer,
          auth.uid(), v_name, now())
  on conflict (company_id, (coalesce(rep_id, '00000000-0000-0000-0000-000000000000'::uuid))) do update set
    min_doctors = excluded.min_doctors, min_hco = excluded.min_hco, min_pharmacies = excluded.min_pharmacies,
    hcp_calls_per_day = excluded.hcp_calls_per_day, hco_calls_per_day = excluded.hco_calls_per_day, pharmacy_calls_per_day = excluded.pharmacy_calls_per_day,
    coverage_pct = excluded.coverage_pct, frequency_pct = excluded.frequency_pct, class_a_pct = excluded.class_a_pct,
    field_days = excluded.field_days, plan_pct = excluded.plan_pct, max_gps_flag_pct = excluded.max_gps_flag_pct,
    updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name, updated_at = now();
end $$;

-- the manager's monthly review of a rep (one per rep and month; saving again updates it)
create or replace function public.lx_kpi_review_save(p_rep uuid, p_month date, p_score integer, p_kpis jsonb, p_comment text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
begin
  if not public.lx_can_lead(p_rep) then raise exception 'Only an Admin or the rep''s manager reviews KPIs'; end if;
  if p_month is null or extract(day from p_month) <> 1 then raise exception 'Pick a month'; end if;
  if p_month > date_trunc('month', now() at time zone 'Africa/Cairo')::date then raise exception 'This month has not started yet'; end if;
  select display_name into v_name from public.lx_staff where user_id = auth.uid();
  insert into public.lx_kpi_reviews as r (company_id, rep_id, month, score, kpis, comment, reviewed_by, reviewed_by_name, reviewed_at)
  values (public.lx_company(), p_rep, p_month, p_score, coalesce(p_kpis, '{}'::jsonb), nullif(trim(p_comment), ''), auth.uid(), v_name, now())
  on conflict (rep_id, month) do update set
    score = excluded.score, kpis = excluded.kpis, comment = excluded.comment,
    reviewed_by = excluded.reviewed_by, reviewed_by_name = excluded.reviewed_by_name, reviewed_at = now();
end $$;

revoke execute on function public.lx_can_lead(uuid) from public, anon;
revoke execute on function public.lx_kpi_target_save(uuid, jsonb) from public, anon;
revoke execute on function public.lx_kpi_review_save(uuid, date, integer, jsonb, text) from public, anon;
grant execute on function public.lx_can_lead(uuid) to authenticated;
grant execute on function public.lx_kpi_target_save(uuid, jsonb) to authenticated;
grant execute on function public.lx_kpi_review_save(uuid, date, integer, jsonb, text) to authenticated;
grant select on public.lx_kpi_targets, public.lx_kpi_reviews to authenticated;
