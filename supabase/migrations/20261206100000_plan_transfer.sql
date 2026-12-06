-- Larenex: move planned visits that were not made to another day (MR Daily Report > Multiple Transfer).
-- The entry keeps its first planned day and the reason. Moving to another week puts it in that
-- week's plan (created with the same status as the plan it came from when the rep has none yet).

alter table public.lx_plan_entries add column if not exists transferred_from date;
alter table public.lx_plan_entries add column if not exists transfer_reason text;
alter table public.lx_plan_entries add column if not exists transferred_at timestamptz;

-- p_items: [{entry_id, day: 'YYYY-MM-DD', time_from?: 'HH:MM', reason}]  Returns the number moved.
create or replace function public.lx_plan_transfer(p_items jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.lx_company();
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_it jsonb;
  v_e public.lx_plan_entries%rowtype;
  v_src public.lx_weekly_plans%rowtype;
  v_dst uuid;
  v_day date;
  v_from time;
  v_to time;
  v_reason text;
  v_week date;
  v_count integer := 0;
begin
  if v_company is null or public.lx_support_company() is not null then raise exception 'No access'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Choose the visits to move'; end if;
  if jsonb_array_length(p_items) > 300 then raise exception 'Too many visits at once (max 300)'; end if;

  for v_it in select * from jsonb_array_elements(p_items) loop
    select e.* into v_e from public.lx_plan_entries e join public.lx_weekly_plans p on p.id = e.plan_id
     where e.id = nullif(v_it->>'entry_id', '')::uuid and p.rep_id = v_uid and p.company_id = v_company
     for update of e;
    if not found then raise exception 'A visit is not in your plan'; end if;
    select * into v_src from public.lx_weekly_plans where id = v_e.plan_id;
    if exists (select 1 from public.lx_visits v where v.plan_entry_id = v_e.id) then
      raise exception 'The visit to % on % was already made', v_e.place_name, v_e.day;
    end if;

    v_day := nullif(v_it->>'day', '')::date;
    if v_day is null then raise exception 'Choose the new date for %', v_e.place_name; end if;
    if v_day < v_today then raise exception 'The new date for % has already passed', v_e.place_name; end if;
    v_reason := left(nullif(trim(v_it->>'reason'), ''), 120);
    if v_reason is null then raise exception 'Choose the reason for moving %', v_e.place_name; end if;
    v_from := coalesce(nullif(v_it->>'time_from', '')::time, v_e.time_from);
    v_to := case when v_e.time_from is not null and v_e.time_to is not null and v_from is not null
                 then v_from + (v_e.time_to - v_e.time_from) else v_e.time_to end;

    v_week := public.lx_week_start(v_day);
    if v_week = v_src.week_start then
      v_dst := v_src.id;
    else
      insert into public.lx_weekly_plans (company_id, rep_id, rep_name, week_start, status, submitted_at, reviewed_by_name, reviewed_at, review_note)
      values (v_company, v_uid, v_src.rep_name, v_week, v_src.status,
              case when v_src.status in ('submitted', 'approved') then now() end,
              case when v_src.status = 'approved' then v_src.reviewed_by_name end,
              case when v_src.status = 'approved' then now() end,
              case when v_src.status = 'approved' then 'Holds visits moved from an approved plan' end)
      on conflict (rep_id, week_start) do nothing;
      select id into v_dst from public.lx_weekly_plans where rep_id = v_uid and week_start = v_week;
    end if;

    update public.lx_plan_entries
       set plan_id = v_dst, day = v_day, time_from = v_from, time_to = v_to,
           transferred_from = coalesce(transferred_from, v_e.day), transfer_reason = v_reason, transferred_at = now()
     where id = v_e.id;
    update public.lx_weekly_plans set updated_at = now() where id in (v_src.id, v_dst);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

revoke execute on function public.lx_plan_transfer(jsonb) from public, anon;
grant execute on function public.lx_plan_transfer(jsonb) to authenticated;
