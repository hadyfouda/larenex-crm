-- Larenex: the two Excel imports (sales, quarterly sales targets) resolve all rows at once.
-- Before, both went row by row: one staff / product lookup per row, the sales list grew by copying
-- itself each row (slow on big files), and each target was upserted on its own.
-- Same names, arguments, results, checks and messages as before:
-- * reps match by rep_id, else by email (any case); products by product_id, else code, else name
--   (any case), never a competitor's product.
-- * Importing a rep and month again keeps the earlier rows with active = false.
-- * A row that names the same rep and product twice in a targets file: the last one wins.
-- When a value in the file can't be read (a bad id, date or number), the rows are checked one by one
-- as before, so the error names the same value as it used to.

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
  v_error text;
  v_list jsonb[] := '{}';
  v_clean jsonb := '[]'::jsonb;
begin
  if not public.lx_is_admin() then raise exception 'Only an Admin imports sales'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no rows'; end if;
  if jsonb_array_length(p_rows) > 20000 then raise exception 'Too many rows (max 20,000)'; end if;
  select display_name into v_name from public.lx_staff where user_id = auth.uid();

  begin
    -- every row with its rep and month, in one query
    with src as (
      select e.n, e.r,
             nullif(e.r->>'rep_id', '')::uuid as rid,
             lower(nullif(trim(e.r->>'rep_email'), '')) as email
        from jsonb_array_elements(p_rows) with ordinality as e(r, n)
    ), by_email as (
      select distinct on (lower(email)) lower(email) as email, user_id
        from public.lx_staff where company_id = v_company
       order by lower(email), user_id
    ), res as (
      select s.n, s.r,
             case when s.rid is not null then sid.user_id when s.email is not null then sem.user_id end as rep
        from src s
        left join public.lx_staff sid on sid.user_id = s.rid and sid.company_id = v_company
        left join by_email sem on sem.email = s.email
    ), chk as (
      select x.n, x.r, x.rep, x.m as month,
             case when x.rep is null then null
                  when x.m is null then 'Pick the month of the sales'
                  when nullif(trim(x.r->>'product_name'), '') is null then 'A row has no product name'
             end as error
        from (select res.*,
                     case when res.rep is not null
                          then date_trunc('month', coalesce(nullif(res.r->>'month', '')::date, p_month))::date end as m
                from res) x
    )
    select coalesce(jsonb_agg(c.r || jsonb_build_object('rep_id', c.rep, 'month', c.month) order by c.n)
                      filter (where c.rep is not null), '[]'::jsonb),
           coalesce(array_agg(distinct coalesce(nullif(c.r->>'rep_email', ''), nullif(c.r->>'rep_id', ''), '(no rep)'))
                      filter (where c.rep is null), '{}'),
           (array_agg(c.error order by c.n) filter (where c.error is not null))[1]
      into v_clean, v_unknown, v_error
      from chk c;
  exception when data_exception then
    -- a bad id or date in the file: go row by row, as before, so the same row is reported
    v_unknown := '{}';
    v_error := null;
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
      v_list := array_append(v_list, v_r || jsonb_build_object('rep_id', v_rep, 'month', v_month));
    end loop;
    v_clean := to_jsonb(v_list);
    v_unknown := coalesce((select array_agg(distinct x) from unnest(v_unknown) x), '{}');
  end;

  if v_error is not null then raise exception '%', v_error; end if;
  if array_length(v_unknown, 1) > 0 then
    raise exception 'Unknown rep(s) in this company: %', array_to_string(v_unknown, ', ');
  end if;

  -- replace earlier imports of the same rep and month
  update public.lx_sales s set active = false
    from (select distinct (i->>'rep_id')::uuid as rep_id, (i->>'month')::date as month
            from jsonb_array_elements(v_clean) i) k
   where s.active and s.company_id = v_company and s.rep_id = k.rep_id and s.month = k.month;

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

-- ---------------------------------------------------------------- quarterly sales targets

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
  v_negative boolean;
  v_reps uuid[];
  v_prods uuid[];
  v_targets numeric[];
begin
  if not public.lx_is_admin() then raise exception 'Only an Admin sets sales targets'; end if;
  if p_year is null or p_year not between 2000 and 2100 or p_quarter is null or p_quarter not between 1 and 4 then
    raise exception 'Pick the year and quarter';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'No targets to save'; end if;
  if jsonb_array_length(p_rows) > 20000 then raise exception 'Too many rows (max 20,000)'; end if;
  select display_name into v_name from public.lx_staff where user_id = auth.uid();

  begin
    -- every row with its rep, product and units, in one query
    with src as (
      select e.n, e.r,
             nullif(e.r->>'rep_id', '')::uuid as rid,
             lower(nullif(trim(e.r->>'rep_email'), '')) as email,
             nullif(e.r->>'product_id', '')::uuid as pid,
             lower(nullif(trim(e.r->>'product_code'), '')) as code,
             lower(nullif(trim(e.r->>'product_name'), '')) as pname
        from jsonb_array_elements(p_rows) with ordinality as e(r, n)
    ), by_email as (
      select distinct on (lower(email)) lower(email) as email, user_id
        from public.lx_staff where company_id = v_company
       order by lower(email), user_id
    ), own as (
      select id, code, name, created_at from public.lx_products where company_id = v_company and not is_competitor
    ), by_code as (
      select distinct on (lower(code)) lower(code) as code, id from own order by lower(code), created_at, id
    ), by_name as (
      select distinct on (lower(name)) lower(name) as name, id from own order by lower(name), created_at, id
    ), res as (
      select s.n, s.r,
             case when s.rid is not null then sid.user_id when s.email is not null then sem.user_id end as rep,
             case when s.pid is not null then pid.id else coalesce(pc.id, pn.id) end as prod
        from src s
        left join public.lx_staff sid on sid.user_id = s.rid and sid.company_id = v_company
        left join by_email sem on sem.email = s.email
        left join own pid on pid.id = s.pid
        left join by_code pc on pc.code = s.code
        left join by_name pn on pn.name = s.pname
    ), ok as (
      select x.n, x.rep, x.prod, x.units, x.units::numeric(14, 2) as stored -- a number too big for the table fails here
        from (select res.*, coalesce(nullif(replace(trim(res.r->>'target_units'), ',', ''), '')::numeric, 0) as units
                from res where res.rep is not null and res.prod is not null) x
    ), bad as (
      select coalesce(array_agg(distinct case when rep is null
                        then 'rep ' || coalesce(nullif(r->>'rep_email', ''), nullif(r->>'rep_id', ''), '(none)')
                        else 'product ' || coalesce(nullif(r->>'product_code', ''), nullif(r->>'product_name', ''), nullif(r->>'product_id', ''), '(none)')
                      end), '{}') as list
        from res where rep is null or prod is null
    ), last as ( -- the same rep and product twice: the later row wins, as when each row was saved in turn
      select distinct on (rep, prod) rep, prod, units from ok order by rep, prod, n desc
    )
    select (select list from bad),
           (select count(stored) from ok), -- stored is never null: counts every row, and makes sure it is computed
           (select coalesce(bool_or(units < 0), false) from ok),
           (select array_agg(rep) from last), (select array_agg(prod) from last), (select array_agg(units) from last)
      into v_bad, v_count, v_negative, v_reps, v_prods, v_targets;
  exception when data_exception then
    -- a bad id or number in the file: go row by row, as before, so the same row is reported
    v_bad := '{}';
    v_count := 0;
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
  end;

  if v_negative then raise exception 'A target can''t be negative'; end if;
  if array_length(v_bad, 1) > 0 then
    raise exception 'Not found in this company: %', array_to_string(v_bad, ', ');
  end if;

  insert into public.lx_sales_targets (company_id, rep_id, product_id, year, quarter, target_units, updated_by_name, updated_at)
  select v_company, t.rep, t.prod, p_year, p_quarter, t.units, v_name, now()
    from unnest(v_reps, v_prods, v_targets) as t(rep, prod, units)
  on conflict (rep_id, product_id, year, quarter)
  do update set target_units = excluded.target_units, updated_by_name = excluded.updated_by_name, updated_at = now();
  return v_count;
end $$;

revoke execute on function public.lx_sales_targets_save(integer, integer, jsonb) from public, anon;
grant execute on function public.lx_sales_targets_save(integer, integer, jsonb) to authenticated;
