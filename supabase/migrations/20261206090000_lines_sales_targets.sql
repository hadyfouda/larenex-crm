-- Larenex: product lines and quarterly sales targets.
-- * lx_lines: the company's lines (e.g. Cardio line). The Admin adds lines and puts products in them.
--   Reps keep their line in lx_staff.line (the line's name); renaming a line renames it on staff too.
-- * lx_products.line_id / code: the product's line, and its code in the sales report (to match imports).
-- * lx_sales_targets: target units per rep, product and quarter, set by the Admin (screen or Excel).

create table if not exists public.lx_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id),
  name text not null check (length(trim(name)) between 1 and 80),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);
alter table public.lx_lines enable row level security;
create policy lx_lines_read on public.lx_lines for select to authenticated using (company_id = public.lx_company());
create policy lx_lines_admin_insert on public.lx_lines for insert to authenticated
  with check (company_id = public.lx_company() and public.lx_is_admin());
create policy lx_lines_admin_update on public.lx_lines for update to authenticated
  using (company_id = public.lx_company() and public.lx_is_admin())
  with check (company_id = public.lx_company() and public.lx_is_admin());
grant select, insert, update on public.lx_lines to authenticated;

create or replace function public.lx_line_renamed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.name is distinct from old.name then
    update public.lx_staff set line = new.name where company_id = new.company_id and line = old.name;
  end if;
  return new;
end $$;
create trigger lx_line_renamed after update of name on public.lx_lines for each row execute function public.lx_line_renamed();

alter table public.lx_products add column if not exists line_id uuid references public.lx_lines (id);
alter table public.lx_products add column if not exists code text not null default '';
create index if not exists lx_products_line_idx on public.lx_products (line_id);

-- lines already typed on staff become real lines
insert into public.lx_lines (company_id, name)
select distinct company_id, trim(line) from public.lx_staff where nullif(trim(line), '') is not null
on conflict (company_id, name) do nothing;
update public.lx_staff set line = trim(line) where line is not null and line <> trim(line);

-- ---------------------------------------------------------------- quarterly sales targets

create table if not exists public.lx_sales_targets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id),
  rep_id uuid not null references public.lx_staff (user_id),
  product_id uuid not null references public.lx_products (id),
  year integer not null check (year between 2000 and 2100),
  quarter integer not null check (quarter between 1 and 4),
  target_units numeric(14, 2) not null default 0 check (target_units >= 0),
  updated_by_name text,
  updated_at timestamptz not null default now(),
  unique (rep_id, product_id, year, quarter)
);
create index if not exists lx_sales_targets_company_idx on public.lx_sales_targets (company_id, year, quarter);
alter table public.lx_sales_targets enable row level security;
create policy lx_sales_targets_read on public.lx_sales_targets for select to authenticated
  using (company_id = public.lx_company()
         and (public.lx_sees_all() or rep_id = auth.uid() or public.lx_manages(rep_id)));
grant select on public.lx_sales_targets to authenticated;
-- no write policies: targets are saved through lx_sales_targets_save

-- p_rows: [{rep_id | rep_email, product_id | product_code | product_name, target_units}]
-- Saves (inserts or replaces) the rep's target for that product in p_year / p_quarter. Returns rows saved.
create or replace function public.lx_sales_targets_save(p_year integer, p_quarter integer, p_rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.lx_company();
  v_name text;
  v_r jsonb;
  v_rep uuid;
  v_prod uuid;
  v_units numeric;
  v_count integer := 0;
  v_bad text[] := '{}';
begin
  if not public.lx_is_admin() then raise exception 'Only an Admin sets sales targets'; end if;
  if p_year is null or p_year not between 2000 and 2100 or p_quarter is null or p_quarter not between 1 and 4 then
    raise exception 'Pick the year and quarter';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'No targets to save'; end if;
  if jsonb_array_length(p_rows) > 20000 then raise exception 'Too many rows (max 20,000)'; end if;
  select display_name into v_name from public.lx_staff where user_id = auth.uid();

  for v_r in select * from jsonb_array_elements(p_rows) loop
    v_rep := null;
    v_prod := null;
    if nullif(v_r->>'rep_id', '') is not null then
      select user_id into v_rep from public.lx_staff where user_id = (v_r->>'rep_id')::uuid and company_id = v_company;
    elsif nullif(trim(v_r->>'rep_email'), '') is not null then
      select user_id into v_rep from public.lx_staff where lower(email) = lower(trim(v_r->>'rep_email')) and company_id = v_company;
    end if;
    if v_rep is null then
      v_bad := array_append(v_bad, 'rep ' || coalesce(nullif(v_r->>'rep_email', ''), nullif(v_r->>'rep_id', ''), '(none)'));
      continue;
    end if;
    if nullif(v_r->>'product_id', '') is not null then
      select id into v_prod from public.lx_products where id = (v_r->>'product_id')::uuid and company_id = v_company and not is_competitor;
    else
      if nullif(trim(v_r->>'product_code'), '') is not null then
        select id into v_prod from public.lx_products
         where company_id = v_company and not is_competitor and lower(code) = lower(trim(v_r->>'product_code')) limit 1;
      end if;
      if v_prod is null and nullif(trim(v_r->>'product_name'), '') is not null then
        select id into v_prod from public.lx_products
         where company_id = v_company and not is_competitor and lower(name) = lower(trim(v_r->>'product_name')) limit 1;
      end if;
    end if;
    if v_prod is null then
      v_bad := array_append(v_bad, 'product ' || coalesce(nullif(v_r->>'product_code', ''), nullif(v_r->>'product_name', ''), nullif(v_r->>'product_id', ''), '(none)'));
      continue;
    end if;
    v_units := coalesce(nullif(replace(trim(v_r->>'target_units'), ',', ''), '')::numeric, 0);
    if v_units < 0 then raise exception 'A target can''t be negative'; end if;

    insert into public.lx_sales_targets (company_id, rep_id, product_id, year, quarter, target_units, updated_by_name, updated_at)
    values (v_company, v_rep, v_prod, p_year, p_quarter, v_units, v_name, now())
    on conflict (rep_id, product_id, year, quarter)
    do update set target_units = excluded.target_units, updated_by_name = excluded.updated_by_name, updated_at = now();
    v_count := v_count + 1;
  end loop;

  if array_length(v_bad, 1) > 0 then
    raise exception 'Not found in this company: %', array_to_string((select array_agg(distinct x) from unnest(v_bad) x), ', ');
  end if;
  return v_count;
end $$;

revoke execute on function public.lx_sales_targets_save(integer, integer, jsonb) from public, anon;
grant execute on function public.lx_sales_targets_save(integer, integer, jsonb) to authenticated;
revoke execute on function public.lx_line_renamed() from public, anon;
