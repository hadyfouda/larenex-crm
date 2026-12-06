-- Larenex: each company's logo, shown next to the Larenex CRM logo in the top bar.
-- Kept as a small image data URL (the browser shrinks it before saving), so no storage bucket is needed.

alter table public.lx_companies add column if not exists logo text
  check (logo is null or (logo like 'data:image/%' and length(logo) <= 400000));

-- the platform admin sets any company's logo; a company Admin sets their own. Null removes it.
create or replace function public.lx_company_set_logo(p_company uuid, p_logo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_logo text := nullif(trim(coalesce(p_logo, '')), '');
begin
  if not (public.lx_is_platform_admin() or (public.lx_is_admin() and p_company = public.lx_company())) then
    raise exception 'Only the company Admin or Larenex can change the logo';
  end if;
  if v_logo is not null and (v_logo not like 'data:image/%' or length(v_logo) > 400000) then
    raise exception 'The logo must be an image under 300 KB';
  end if;
  update public.lx_companies set logo = v_logo, updated_at = now() where id = p_company;
  if not found then raise exception 'Company not found'; end if;
end $$;

revoke execute on function public.lx_company_set_logo(uuid, text) from public, anon;
grant execute on function public.lx_company_set_logo(uuid, text) to authenticated;
