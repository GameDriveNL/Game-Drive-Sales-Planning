-- Size of the database in bytes, for the "database nearly full" banner.
-- Only the server (service role) may call it.
create or replace function public.get_database_size_bytes() returns bigint
language sql stable security definer set search_path = ''
as $$ select pg_database_size(current_database()) $$;

revoke execute on function public.get_database_size_bytes() from public, anon, authenticated;
grant execute on function public.get_database_size_bytes() to service_role;
