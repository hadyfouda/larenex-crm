-- Larenex: per-company switch "the Admin also does field work".
-- Off: the Admin only follows the team (no own weekly plan, no Start visit).
-- On: the Admin can plan and visit like a rep (useful before a company has reps).
alter table public.lx_companies add column if not exists admin_field_work boolean not null default false;

create or replace function public.lx_company_set_admin_field_work(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.lx_is_admin() then raise exception 'Only an Admin can change this setting'; end if;
  update public.lx_companies set admin_field_work = coalesce(p_on, false), updated_at = now() where id = public.lx_company();
end $$;

revoke all on function public.lx_company_set_admin_field_work(boolean) from public, anon;
grant execute on function public.lx_company_set_admin_field_work(boolean) to authenticated;
