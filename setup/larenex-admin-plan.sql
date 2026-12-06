-- Larenex CRM: let the Admin write and send a weekly plan (approved on sending, since nobody is above them).
-- Paste ALL of this into the Supabase SQL editor (EVA SYNAPS project) and press Run. Only lx_plan_save is replaced.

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
