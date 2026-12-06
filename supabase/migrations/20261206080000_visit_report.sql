-- Larenex: richer visit report (like the EVA interaction form).
-- * product association (with a company minimum), extra products or the reason for none,
-- * related HCPs met during an HCO / pharmacy visit (interaction coverage), coaching,
-- * gift (products flagged as gifts) and follow-up actions.
-- lx_visit_details saves these on the signed-in person's open visit just before lx_visit_end.

alter table public.lx_products add column if not exists is_gift boolean not null default false;
alter table public.lx_companies add column if not exists min_visit_products smallint not null default 1 check (min_visit_products between 0 and 10);

alter table public.lx_visits add column if not exists extra_products uuid[] not null default '{}';
alter table public.lx_visits add column if not exists extra_reason text check (extra_reason in ('not_targeted_specialty', 'not_enough_time'));
alter table public.lx_visits add column if not exists related_hcps uuid[] not null default '{}';
alter table public.lx_visits add column if not exists coaching text check (coaching in ('none', 'DM', 'LSM', 'others'));
alter table public.lx_visits add column if not exists gift_id uuid references public.lx_products (id);
alter table public.lx_visits add column if not exists actions text[] not null default '{}';

create or replace function public.lx_visit_details(
  p_products uuid[] default '{}', p_extra_products uuid[] default '{}', p_extra_reason text default null,
  p_related_hcps uuid[] default '{}', p_coaching text default null, p_gift uuid default null,
  p_actions text[] default '{}', p_met boolean default true
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.lx_company();
  v_min int;
  v_visit uuid;
begin
  select id into v_visit from public.lx_visits where user_id = auth.uid() and check_out_at is null and company_id = v_company;
  if v_visit is null then raise exception 'You have no open visit.'; end if;
  select min_visit_products into v_min from public.lx_companies where id = v_company;
  if p_met and coalesce(array_length(p_products, 1), 0) < coalesce(v_min, 0) then
    raise exception 'Choose at least % products', v_min;
  end if;
  if p_extra_reason is not null and p_extra_reason not in ('not_targeted_specialty', 'not_enough_time') then raise exception 'Invalid reason'; end if;
  if p_coaching is not null and p_coaching not in ('none', 'DM', 'LSM', 'others') then raise exception 'Invalid coaching'; end if;
  if coalesce(array_length(p_actions, 1), 0) > 20 then raise exception 'Too many actions'; end if;
  -- everything referenced must belong to this company
  if exists (select 1 from unnest(coalesce(p_products, '{}') || coalesce(p_extra_products, '{}')) x
              where not exists (select 1 from public.lx_products p where p.id = x and p.company_id = v_company)) then
    raise exception 'Unknown product';
  end if;
  if p_gift is not null and not exists (select 1 from public.lx_products where id = p_gift and company_id = v_company and is_gift) then
    raise exception 'Unknown gift';
  end if;
  if exists (select 1 from unnest(coalesce(p_related_hcps, '{}')) x
              where not exists (select 1 from public.lx_customers c where c.id = x and c.company_id = v_company)) then
    raise exception 'Unknown HCP';
  end if;

  update public.lx_visits
     set extra_products = coalesce(p_extra_products, '{}'),
         extra_reason = case when coalesce(array_length(p_extra_products, 1), 0) > 0 then null else p_extra_reason end,
         related_hcps = coalesce(p_related_hcps, '{}'),
         coaching = p_coaching,
         gift_id = p_gift,
         actions = (select coalesce(array_agg(left(trim(a), 120)), '{}') from unnest(coalesce(p_actions, '{}')) a where trim(a) <> '')
   where id = v_visit;
end $$;

-- the Admin sets the minimum number of products per visit
create or replace function public.lx_company_set_min_visit_products(p_min integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.lx_is_admin() then raise exception 'Only an Admin can change this setting'; end if;
  update public.lx_companies set min_visit_products = greatest(0, least(10, coalesce(p_min, 1))), updated_at = now() where id = public.lx_company();
end $$;

revoke execute on function public.lx_visit_details(uuid[], uuid[], text, uuid[], text, uuid, text[], boolean) from public, anon;
revoke execute on function public.lx_company_set_min_visit_products(integer) from public, anon;
grant execute on function public.lx_visit_details(uuid[], uuid[], text, uuid[], text, uuid, text[], boolean) to authenticated;
grant execute on function public.lx_company_set_min_visit_products(integer) to authenticated;
