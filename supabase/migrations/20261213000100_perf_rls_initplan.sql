-- Larenex: faster Row Level Security (evaluate the helper functions once per query).
-- The policies called lx_company(), lx_sees_all(), lx_is_admin(), lx_role(), lx_scope_bricks(),
-- lx_my_manager(), lx_is_platform_admin() and auth.uid() directly. They are SECURITY DEFINER with
-- SET search_path, so Postgres cannot inline them and may call them again for every row it checks.
-- Wrapped as (select public.lx_company()) they become an initPlan: run once per statement, the
-- result reused for every row (Supabase's RLS performance guidance).
-- * lx_can_see_brick(brick) and lx_manages(rep_id) take a row value, so they are written out with
--   their exact bodies: the row-independent parts become initPlans, the row comparison stays.
--     lx_can_see_brick(b) = lx_sees_all() or b = any (lx_scope_bricks())
--     lx_manages(r)       = r <> auth.uid() and r in (select lx_team())
-- * Arrays: brick = any ((select public.lx_scope_bricks())::text[]). The cast is needed: without it
--   Postgres reads "any ((select ...))" as "any (subquery)" and compares text with text[].
-- * lx_team() works out the company once (in a CTE) instead of on every step of the hierarchy walk.
-- Who sees what is unchanged: every policy keeps its name, command, roles, USING and WITH CHECK;
-- only how often the helpers run changes. The helper functions themselves are kept (other functions use them).
-- NOT yet applied to the live database. Only lx_ objects are touched. Safe to paste into the Supabase
-- SQL editor as one script: it runs as a single transaction, so it applies completely or not at all.

-- ---------------------------------------------------------------- lx_team: company once, not per row

create or replace function public.lx_team() returns setof uuid
language sql stable security definer set search_path = public as $$
  with recursive me(company_id) as (
    select public.lx_company()
  ), t(id, depth) as (
    select s.user_id, 0 from public.lx_staff s cross join me
     where s.user_id = auth.uid() and s.active and s.company_id = me.company_id
    union
    select s.user_id, t.depth + 1 from public.lx_staff s join t on s.manager_id = t.id cross join me
     where t.depth < 6 and s.company_id = me.company_id
  )
  select id from t
$$;

-- ---------------------------------------------------------------- staff & companies

drop policy if exists lx_staff_read on public.lx_staff;
create policy lx_staff_read on public.lx_staff for select to authenticated
  using (company_id = (select public.lx_company())
         and ((select public.lx_sees_all()) or user_id in (select public.lx_team()) or user_id = (select public.lx_my_manager())));

drop policy if exists lx_companies_read on public.lx_companies;
create policy lx_companies_read on public.lx_companies for select to authenticated
  using (id = (select public.lx_company()) or (select public.lx_is_platform_admin()));

-- ---------------------------------------------------------------- bricks, products, lines

drop policy if exists lx_bricks_read on public.lx_bricks;
create policy lx_bricks_read on public.lx_bricks for select to authenticated using (company_id = (select public.lx_company()));
drop policy if exists lx_bricks_admin on public.lx_bricks;
create policy lx_bricks_admin on public.lx_bricks for all to authenticated
  using (company_id = (select public.lx_company()) and (select public.lx_is_admin()))
  with check (company_id = (select public.lx_company()) and (select public.lx_is_admin()));

drop policy if exists lx_products_read on public.lx_products;
create policy lx_products_read on public.lx_products for select to authenticated using (company_id = (select public.lx_company()));
drop policy if exists lx_products_admin on public.lx_products;
create policy lx_products_admin on public.lx_products for all to authenticated
  using (company_id = (select public.lx_company()) and (select public.lx_is_admin()))
  with check (company_id = (select public.lx_company()) and (select public.lx_is_admin()));

drop policy if exists lx_lines_read on public.lx_lines;
create policy lx_lines_read on public.lx_lines for select to authenticated using (company_id = (select public.lx_company()));
drop policy if exists lx_lines_admin_insert on public.lx_lines;
create policy lx_lines_admin_insert on public.lx_lines for insert to authenticated
  with check (company_id = (select public.lx_company()) and (select public.lx_is_admin()));
drop policy if exists lx_lines_admin_update on public.lx_lines;
create policy lx_lines_admin_update on public.lx_lines for update to authenticated
  using (company_id = (select public.lx_company()) and (select public.lx_is_admin()))
  with check (company_id = (select public.lx_company()) and (select public.lx_is_admin()));

-- ---------------------------------------------------------------- customers

-- lx_can_see_brick(brick) written out: lx_sees_all() or brick = any (lx_scope_bricks())
drop policy if exists lx_customers_read on public.lx_customers;
create policy lx_customers_read on public.lx_customers for select to authenticated
  using (company_id = (select public.lx_company())
         and ((select public.lx_sees_all()) or brick = any ((select public.lx_scope_bricks())::text[])));
drop policy if exists lx_customers_insert on public.lx_customers;
create policy lx_customers_insert on public.lx_customers for insert to authenticated
  with check (company_id = (select public.lx_company())
              and ((select public.lx_is_admin()) or ((select public.lx_role()) in ('Medical Rep', 'District Manager') and brick = any ((select public.lx_scope_bricks())::text[]))));
drop policy if exists lx_customers_update on public.lx_customers;
create policy lx_customers_update on public.lx_customers for update to authenticated
  using (company_id = (select public.lx_company())
         and ((select public.lx_is_admin()) or ((select public.lx_role()) in ('Medical Rep', 'District Manager') and brick = any ((select public.lx_scope_bricks())::text[]))))
  with check (company_id = (select public.lx_company())
              and ((select public.lx_is_admin()) or ((select public.lx_role()) in ('Medical Rep', 'District Manager') and brick = any ((select public.lx_scope_bricks())::text[]))));
drop policy if exists lx_customers_delete on public.lx_customers;
create policy lx_customers_delete on public.lx_customers for delete to authenticated
  using (company_id = (select public.lx_company()) and (select public.lx_is_admin()));

-- ---------------------------------------------------------------- weekly plans

drop policy if exists lx_plans_read on public.lx_weekly_plans;
create policy lx_plans_read on public.lx_weekly_plans for select to authenticated
  using (company_id = (select public.lx_company()) and ((select public.lx_sees_all()) or rep_id in (select public.lx_team())));
drop policy if exists lx_plan_entries_read on public.lx_plan_entries;
create policy lx_plan_entries_read on public.lx_plan_entries for select to authenticated
  using (exists (select 1 from public.lx_weekly_plans p where p.id = plan_id and p.company_id = (select public.lx_company())
                  and ((select public.lx_sees_all()) or p.rep_id in (select public.lx_team()))));

-- ---------------------------------------------------------------- visits

drop policy if exists lx_visits_read on public.lx_visits;
create policy lx_visits_read on public.lx_visits for select to authenticated
  using (company_id = (select public.lx_company())
         and ((select public.lx_sees_all()) or user_id in (select public.lx_team()) or joint_with = (select auth.uid())));

-- ---------------------------------------------------------------- samples

drop policy if exists lx_samples_read on public.lx_sample_ledger;
create policy lx_samples_read on public.lx_sample_ledger for select to authenticated
  using (company_id = (select public.lx_company()) and ((select public.lx_sees_all()) or rep_id in (select public.lx_team())));
drop policy if exists lx_samples_admin on public.lx_sample_ledger;
create policy lx_samples_admin on public.lx_sample_ledger for insert to authenticated
  with check (company_id = (select public.lx_company()) and (select public.lx_is_admin())
              and reason in ('issued', 'returned', 'correction') and created_by = (select auth.uid())
              and exists (select 1 from public.lx_staff s where s.user_id = rep_id and s.company_id = (select public.lx_company()))
              and exists (select 1 from public.lx_products p where p.id = product_id and p.company_id = (select public.lx_company())));

-- ---------------------------------------------------------------- activities

drop policy if exists lx_activities_read on public.lx_activities;
create policy lx_activities_read on public.lx_activities for select to authenticated
  using (company_id = (select public.lx_company()) and ((select public.lx_sees_all()) or requested_by in (select public.lx_team())));
-- as last changed in 20261206030000_admin_field_work (an Admin can request activities too)
drop policy if exists lx_activities_request on public.lx_activities;
create policy lx_activities_request on public.lx_activities for insert to authenticated
  with check (company_id = (select public.lx_company()) and requested_by = (select auth.uid()) and status = 'pending'
              and (select public.lx_role()) in ('Medical Rep', 'District Manager', 'Admin') and brick = any ((select public.lx_scope_bricks())::text[])
              and (customer_id is null or exists (select 1 from public.lx_customers c where c.id = customer_id and c.company_id = (select public.lx_company()))));

-- ---------------------------------------------------------------- support sessions

drop policy if exists lx_support_read on public.lx_support_sessions;
create policy lx_support_read on public.lx_support_sessions for select to authenticated
  using ((company_id = (select public.lx_company()) and (select public.lx_is_admin())) or (select public.lx_is_platform_admin()));

-- ---------------------------------------------------------------- KPI targets & reviews, sales, sales targets
-- lx_manages(rep_id) written out: rep_id <> auth.uid() and rep_id in (select lx_team())

drop policy if exists lx_kpi_targets_read on public.lx_kpi_targets;
create policy lx_kpi_targets_read on public.lx_kpi_targets for select to authenticated
  using (company_id = (select public.lx_company())
         and (rep_id is null or (select public.lx_sees_all()) or rep_id = (select auth.uid())
              or (rep_id <> (select auth.uid()) and rep_id in (select public.lx_team()))));

drop policy if exists lx_kpi_reviews_read on public.lx_kpi_reviews;
create policy lx_kpi_reviews_read on public.lx_kpi_reviews for select to authenticated
  using (company_id = (select public.lx_company())
         and ((select public.lx_sees_all()) or rep_id = (select auth.uid())
              or (rep_id <> (select auth.uid()) and rep_id in (select public.lx_team()))));

drop policy if exists lx_sales_read on public.lx_sales;
create policy lx_sales_read on public.lx_sales for select to authenticated
  using (company_id = (select public.lx_company())
         and ((select public.lx_sees_all()) or rep_id = (select auth.uid())
              or (rep_id <> (select auth.uid()) and rep_id in (select public.lx_team()))));

drop policy if exists lx_sales_targets_read on public.lx_sales_targets;
create policy lx_sales_targets_read on public.lx_sales_targets for select to authenticated
  using (company_id = (select public.lx_company())
         and ((select public.lx_sees_all()) or rep_id = (select auth.uid())
              or (rep_id <> (select auth.uid()) and rep_id in (select public.lx_team()))));
