-- Larenex: rep sales against target, imported by the Admin from Excel each month.
-- One row per rep, month and product. Importing the same rep and month again replaces the
-- previous rows: they are kept but marked active = false (history of imports).

create table if not exists public.lx_sales (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.lx_company() references public.lx_companies (id),
  rep_id uuid not null references public.lx_staff (user_id),
  month date not null check (extract(day from month) = 1),
  product_code text,
  product_name text not null check (length(trim(product_name)) between 1 and 200),
  sales_units numeric(14, 2) not null default 0,
  sales_value numeric(16, 2) not null default 0,
  target_units numeric(14, 2) not null default 0,
  target_value numeric(16, 2) not null default 0,
  sales_points numeric(16, 2) not null default 0,
  target_points numeric(16, 2) not null default 0,
  active boolean not null default true,
  import_id uuid not null,
  imported_by uuid,
  imported_by_name text,
  imported_at timestamptz not null default now()
);
create index if not exists lx_sales_rep_month_idx on public.lx_sales (rep_id, month) where active;
create index if not exists lx_sales_company_month_idx on public.lx_sales (company_id, month) where active;
alter table public.lx_sales enable row level security;
create policy lx_sales_read on public.lx_sales for select to authenticated
  using (company_id = public.lx_company()
         and (public.lx_sees_all() or rep_id = auth.uid() or public.lx_manages(rep_id)));
-- no write policies: rows come in through lx_sales_import

-- p_rows: [{rep_email | rep_id, month?, product_code?, product_name, sales_units, sales_value,
--           target_units, target_value, sales_points?, target_points?}]
-- A row without month uses p_month. Returns the number of rows imported.
create or replace function public.lx_sales_import(p_month date, p_rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.lx_company();
  v_import uuid := gen_random_uuid();
  v_name text;
  v_r jsonb;
  v_rep uuid;
  v_month date;
  v_count integer := 0;
  v_unknown text[] := '{}';
  v_clean jsonb := '[]'::jsonb;
begin
  if not public.lx_is_admin() then raise exception 'Only an Admin imports sales'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no rows'; end if;
  if jsonb_array_length(p_rows) > 20000 then raise exception 'Too many rows (max 20,000)'; end if;
  select display_name into v_name from public.lx_staff where user_id = auth.uid();

  for v_r in select * from jsonb_array_elements(p_rows) loop
    v_rep := null;
    if nullif(v_r->>'rep_id', '') is not null then
      select user_id into v_rep from public.lx_staff where user_id = (v_r->>'rep_id')::uuid and company_id = v_company;
    elsif nullif(trim(v_r->>'rep_email'), '') is not null then
      select user_id into v_rep from public.lx_staff where lower(email) = lower(trim(v_r->>'rep_email')) and company_id = v_company;
    end if;
    if v_rep is null then
      v_unknown := array_append(v_unknown, coalesce(nullif(v_r->>'rep_email', ''), nullif(v_r->>'rep_id', ''), '(no rep)'));
      continue;
    end if;
    v_month := coalesce(nullif(v_r->>'month', '')::date, p_month);
    if v_month is null then raise exception 'Pick the month of the sales'; end if;
    v_month := date_trunc('month', v_month)::date;
    if nullif(trim(v_r->>'product_name'), '') is null then raise exception 'A row has no product name'; end if;
    v_clean := v_clean || jsonb_build_array(v_r || jsonb_build_object('rep_id', v_rep, 'month', v_month));
  end loop;

  if array_length(v_unknown, 1) > 0 then
    raise exception 'Unknown rep(s) in this company: %', array_to_string((select array_agg(distinct x) from unnest(v_unknown) x), ', ');
  end if;

  -- replace earlier imports of the same rep and month
  update public.lx_sales s set active = false
   where s.active and s.company_id = v_company
     and exists (select 1 from jsonb_array_elements(v_clean) i
                  where (i->>'rep_id')::uuid = s.rep_id and (i->>'month')::date = s.month);

  insert into public.lx_sales (company_id, rep_id, month, product_code, product_name, sales_units, sales_value, target_units, target_value,
                               sales_points, target_points, import_id, imported_by, imported_by_name)
  select v_company, (i.r->>'rep_id')::uuid, (i.r->>'month')::date, nullif(trim(i.r->>'product_code'), ''), trim(i.r->>'product_name'),
         coalesce(nullif(replace(i.r->>'sales_units', ',', ''), '')::numeric, 0),
         coalesce(nullif(replace(i.r->>'sales_value', ',', ''), '')::numeric, 0),
         coalesce(nullif(replace(i.r->>'target_units', ',', ''), '')::numeric, 0),
         coalesce(nullif(replace(i.r->>'target_value', ',', ''), '')::numeric, 0),
         coalesce(nullif(replace(i.r->>'sales_points', ',', ''), '')::numeric, 0),
         coalesce(nullif(replace(i.r->>'target_points', ',', ''), '')::numeric, 0),
         v_import, auth.uid(), v_name
    from jsonb_array_elements(v_clean) as i(r);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke execute on function public.lx_sales_import(date, jsonb) from public, anon;
grant execute on function public.lx_sales_import(date, jsonb) to authenticated;
grant select on public.lx_sales to authenticated;
