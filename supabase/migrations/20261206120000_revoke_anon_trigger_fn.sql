-- Tidy-up from the Supabase security advisor: a trigger function needs no direct EXECUTE for anon.
revoke execute on function public.lx_customer_location_guard() from public, anon;
