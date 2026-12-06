-- Larenex: support access.
-- The platform admin (Larenex owner) opens a client company "as support": while the support
-- session is open (at most 8 hours) lx_company() is that company and lx_role() is 'Admin',
-- so every existing policy and function works unchanged. Field work (plans, visits, activity
-- requests) is blocked in support mode. Each session is logged and the company's Admins can
-- read the log.

create table if not exists public.lx_support_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.lx_companies (id),
  user_id uuid not null,
  user_name text,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create index if not exists lx_support_sessions_open_idx on public.lx_support_sessions (user_id) where ended_at is null;
create index if not exists lx_support_sessions_company_idx on public.lx_support_sessions (company_id, started_at desc);
alter table public.lx_support_sessions enable row level security;

-- the company the signed-in platform admin is supporting right now (null when none)
create or replace function public.lx_support_company() returns uuid
language sql stable security definer set search_path = public as $$
  select ss.company_id
    from public.lx_support_sessions ss
    join public.lx_platform_admins pa on pa.user_id = ss.user_id
   where ss.user_id = auth.uid() and ss.ended_at is null and ss.started_at > now() - interval '8 hours'
   order by ss.started_at desc
   limit 1
$$;

-- the signed-in person's company: the supported company in support mode, else their own
create or replace function public.lx_company() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    public.lx_support_company(),
    (select s.company_id from public.lx_staff s join public.lx_companies c on c.id = s.company_id
      where s.user_id = auth.uid() and s.active and c.active)
  )
$$;

-- the signed-in person's role: Admin in support mode, else their own
create or replace function public.lx_role() returns text
language sql stable security definer set search_path = public as $$
  select case when public.lx_support_company() is not null then 'Admin'
    else (select s.role from public.lx_staff s join public.lx_companies c on c.id = s.company_id
           where s.user_id = auth.uid() and s.active and c.active)
  end
$$;

create policy lx_support_read on public.lx_support_sessions for select to authenticated
  using ((company_id = public.lx_company() and public.lx_is_admin()) or public.lx_is_platform_admin());
-- no write policies: sessions change only through lx_support_enter / lx_support_exit

create or replace function public.lx_support_enter(p_company uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_me text;
begin
  if not public.lx_is_platform_admin() then raise exception 'Only the platform admin can open a company as support'; end if;
  select name into v_name from public.lx_companies where id = p_company;
  if v_name is null then raise exception 'Company not found'; end if;
  update public.lx_support_sessions set ended_at = now() where user_id = auth.uid() and ended_at is null;
  -- the platform admin's own company needs no support session
  if p_company = (select company_id from public.lx_staff where user_id = auth.uid()) then return v_name; end if;
  select coalesce(s.display_name, u.email) into v_me
    from auth.users u left join public.lx_staff s on s.user_id = u.id where u.id = auth.uid();
  insert into public.lx_support_sessions (company_id, user_id, user_name) values (p_company, auth.uid(), coalesce(v_me, 'Larenex support'));
  return v_name;
end $$;

create or replace function public.lx_support_exit() returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.lx_support_sessions set ended_at = now() where user_id = auth.uid() and ended_at is null;
end $$;

-- the open support session of the signed-in platform admin (no rows when none)
create or replace function public.lx_support_current()
returns table (company_id uuid, company_name text, started_at timestamptz)
language sql stable security definer set search_path = public as $$
  select ss.company_id, c.name, ss.started_at
    from public.lx_support_sessions ss
    join public.lx_companies c on c.id = ss.company_id
   where ss.company_id = public.lx_support_company() and ss.user_id = auth.uid() and ss.ended_at is null
   order by ss.started_at desc
   limit 1
$$;

-- no field work in support mode (plans, visits and activity requests stay the company's own)
create or replace function public.lx_support_no_fieldwork() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.lx_support_company() is not null then
    raise exception 'Field work is not available in support mode';
  end if;
  return new;
end $$;
create or replace trigger lx_support_no_plans before insert on public.lx_weekly_plans
  for each row execute function public.lx_support_no_fieldwork();
create or replace trigger lx_support_no_visits before insert on public.lx_visits
  for each row execute function public.lx_support_no_fieldwork();
create or replace trigger lx_support_no_activity_requests before insert on public.lx_activities
  for each row execute function public.lx_support_no_fieldwork();

revoke execute on function public.lx_support_company() from public, anon;
revoke execute on function public.lx_support_enter(uuid) from public, anon;
revoke execute on function public.lx_support_exit() from public, anon;
revoke execute on function public.lx_support_current() from public, anon;
revoke execute on function public.lx_support_no_fieldwork() from public, anon;
grant execute on function public.lx_support_company() to authenticated;
grant execute on function public.lx_support_enter(uuid) to authenticated;
grant execute on function public.lx_support_exit() to authenticated;
grant execute on function public.lx_support_current() to authenticated;
grant select on public.lx_support_sessions to authenticated;

-- the signed-in person's own staff row, readable even in support mode (when lx_company() is another company)
create or replace function public.lx_me()
returns table (display_name text, role text, line text, district text, bricks text[], active boolean, manager_id uuid, company_id uuid)
language sql stable security definer set search_path = public as $$
  select s.display_name, s.role, s.line, s.district, s.bricks, s.active and c.active, s.manager_id, s.company_id
    from public.lx_staff s join public.lx_companies c on c.id = s.company_id
   where s.user_id = auth.uid()
$$;
revoke execute on function public.lx_me() from public, anon;
grant execute on function public.lx_me() to authenticated;
