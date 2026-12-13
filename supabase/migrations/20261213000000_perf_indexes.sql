-- Larenex: performance indexes (lx_ objects only).
--
-- Adds indexes for foreign keys that had none (Postgres does not index FKs on
-- its own, so deletes on the parent table scan the child table), for columns
-- the RLS policies filter on, and for the app's filter / order columns.
-- Only creates indexes; no data or behaviour changes.
--
-- NOT yet applied to the live database. Safe to paste in the SQL editor and to
-- run twice. A plain CREATE INDEX briefly blocks writes on its table while it
-- builds; Larenex tables are small, so this takes well under a second.

-- weekly plans: RLS filters company_id; the app filters on week_start (eq or range)
create index if not exists lx_weekly_plans_company_week_idx on public.lx_weekly_plans (company_id, week_start);

-- plan entries: FK customer_id (on delete set null)
create index if not exists lx_plan_entries_customer_idx on public.lx_plan_entries (customer_id) where customer_id is not null;

-- visits:
--   plan_entry_id: FK checked once per deleted entry when lx_plan_save rewrites a week,
--                  and once per item in lx_plan_transfer
--   joint_with:    RLS "joint_with = auth.uid()", FK on delete set null
--   gift_id:       FK
create index if not exists lx_visits_plan_entry_idx on public.lx_visits (plan_entry_id) where plan_entry_id is not null;
create index if not exists lx_visits_joint_with_idx on public.lx_visits (joint_with, check_in_at desc) where joint_with is not null;
create index if not exists lx_visits_gift_idx on public.lx_visits (gift_id) where gift_id is not null;

-- customers: FK location_visit_id; the app lists customers ordered by name
create index if not exists lx_customers_location_visit_idx on public.lx_customers (location_visit_id) where location_visit_id is not null;
create index if not exists lx_customers_company_name_idx on public.lx_customers (company_id, name);

-- sample ledger: RLS company_id + app "order by created_at desc"; FKs product_id (restrict), visit_id, customer_id
create index if not exists lx_sample_ledger_company_created_idx on public.lx_sample_ledger (company_id, created_at desc);
create index if not exists lx_sample_ledger_product_idx on public.lx_sample_ledger (product_id);
create index if not exists lx_sample_ledger_visit_idx on public.lx_sample_ledger (visit_id) where visit_id is not null;
create index if not exists lx_sample_ledger_customer_idx on public.lx_sample_ledger (customer_id) where customer_id is not null;

-- activities: RLS company_id + "requested_by in lx_team()", app "order by planned_date desc"; FK customer_id
create index if not exists lx_activities_company_date_idx on public.lx_activities (company_id, planned_date desc);
create index if not exists lx_activities_requested_by_idx on public.lx_activities (requested_by, planned_date desc);
create index if not exists lx_activities_customer_idx on public.lx_activities (customer_id) where customer_id is not null;

-- KPI targets: FK rep_id (the unique index starts with company_id)
create index if not exists lx_kpi_targets_rep_idx on public.lx_kpi_targets (rep_id) where rep_id is not null;

-- sales targets: FK product_id (the unique index starts with rep_id)
create index if not exists lx_sales_targets_product_idx on public.lx_sales_targets (product_id);

-- sales: FK rep_id; both existing indexes are partial ("where active"), so FK checks could not use them
create index if not exists lx_sales_rep_idx on public.lx_sales (rep_id);

-- Excel imports (lx_sales_import / lx_sales_targets_save) look up staff and products
-- by lower(email | code | name), once per row
create index if not exists lx_staff_company_email_lower_idx on public.lx_staff (company_id, lower(email));
create index if not exists lx_products_company_code_lower_idx on public.lx_products (company_id, lower(code));
create index if not exists lx_products_company_name_lower_idx on public.lx_products (company_id, lower(name));
