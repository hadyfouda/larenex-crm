-- =====================================================================
-- Larenex CRM: saving a weekly plan keeps the entries that are still in it.
-- Before, lx_plan_save deleted every entry of the week and inserted them again
-- (with one team walk per entry). Visits already made lost their plan_entry_id
-- (the FK is ON DELETE SET NULL) and moved visits lost their transfer details.
-- Now each entry may carry its "id": an entry of this plan with that id is updated
-- in place (its id and transfer details stay), entries without a known id are added,
-- and entries of this plan that are no longer in the list are removed.
-- A call without ids still replaces the whole week, as before.
-- Same signature, checks and status rules as 20261206030000_admin_field_work.sql;
-- create or replace keeps the existing grants (authenticated only).
-- =====================================================================

create or replace function public.lx_plan_save(p_week date, p_entries jsonb, p_submit boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.lx_company();
  v_role text := public.lx_role();
  v_name text;
  v_manager uuid;
  v_plan public.lx_weekly_plans%rowtype;
  v_scope text[];
  v_rows jsonb;
  v_problem text;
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

  v_scope := public.lx_scope_bricks();

  -- every incoming entry, in order: a customer gives its brick (and its name when no place is typed);
  -- "id" is kept only when it is an entry of this plan (the first time it appears)
  select coalesce(jsonb_agg(to_jsonb(r) order by r.ord), '[]'::jsonb) into v_rows
    from (
      select a.ord, a.day, a.customer_id,
             case when x.id is not null and row_number() over (partition by x.id order by a.ord) = 1 then x.id end as id,
             case when a.customer_id is not null then c.brick else a.brick end as brick,
             case when a.customer_id is not null then coalesce(a.place, c.name) else a.place end as place_name,
             a.purpose, a.time_from, a.time_to, a.note,
             (a.customer_id is not null and c.id is null) as unknown_customer
        from (
          select e.ord, e.v->>'id' as given_id,
                 (e.v->>'day')::date as day,
                 nullif(e.v->>'customer_id', '')::uuid as customer_id,
                 nullif(trim(e.v->>'brick'), '') as brick,
                 nullif(trim(e.v->>'place_name'), '') as place,
                 left(nullif(trim(e.v->>'purpose'), ''), 80) as purpose,
                 nullif(e.v->>'time_from', '')::time as time_from,
                 nullif(e.v->>'time_to', '')::time as time_to,
                 left(nullif(trim(e.v->>'note'), ''), 300) as note
            from jsonb_array_elements(p_entries) with ordinality as e(v, ord)
        ) a
        left join public.lx_customers c on c.id = a.customer_id and c.company_id = v_company
        left join public.lx_plan_entries x on x.plan_id = v_plan.id and x.id::text = lower(a.given_id)
    ) r;

  -- the same checks as before, reported for the first entry that fails one
  select case
           when r.day not between p_week and p_week + 6 then 'An entry is outside the week'
           when r.unknown_customer then 'Unknown customer'
           when r.brick is null or r.place_name is null then 'Every entry needs a place and a brick'
           when not (r.brick = any (v_scope)) then format('Brick %s is not assigned to you', r.brick)
         end
    into v_problem
    from jsonb_to_recordset(v_rows) as r(ord int, day date, brick text, place_name text, unknown_customer boolean)
   where r.day not between p_week and p_week + 6 or r.unknown_customer
      or r.brick is null or r.place_name is null or not (r.brick = any (v_scope))
   order by r.ord
   limit 1;
  if v_problem is not null then raise exception '%', v_problem; end if;

  -- entries of this plan that are no longer in the list
  delete from public.lx_plan_entries x
   where x.plan_id = v_plan.id
     and not exists (select 1 from jsonb_to_recordset(v_rows) as r(id uuid) where r.id = x.id);

  -- entries still in the list: update in place (id and transfer details stay)
  update public.lx_plan_entries x
     set day = r.day, brick = r.brick, customer_id = r.customer_id, place_name = left(r.place_name, 160),
         purpose = r.purpose, time_from = r.time_from, time_to = r.time_to, note = r.note
    from jsonb_to_recordset(v_rows) as r(id uuid, day date, brick text, customer_id uuid, place_name text,
                                         purpose text, time_from time, time_to time, note text)
   where x.id = r.id and x.plan_id = v_plan.id
     and (x.day, x.brick, x.customer_id, x.place_name, x.purpose, x.time_from, x.time_to, x.note)
         is distinct from (r.day, r.brick, r.customer_id, left(r.place_name, 160), r.purpose, r.time_from, r.time_to, r.note);

  -- new entries
  insert into public.lx_plan_entries (plan_id, day, brick, customer_id, place_name, purpose, time_from, time_to, note)
  select v_plan.id, r.day, r.brick, r.customer_id, left(r.place_name, 160), r.purpose, r.time_from, r.time_to, r.note
    from jsonb_to_recordset(v_rows) as r(ord int, id uuid, day date, brick text, customer_id uuid, place_name text,
                                         purpose text, time_from time, time_to time, note text)
   where r.id is null
   order by r.ord;

  v_count := jsonb_array_length(v_rows);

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
