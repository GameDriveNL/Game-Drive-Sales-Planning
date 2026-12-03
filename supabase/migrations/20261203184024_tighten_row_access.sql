-- Row access follows client access and requires an active account.
-- The server (service role) bypasses row level security, so it needs no policy.
set local lock_timeout = '3s';

-- 1. Active accounts only -------------------------------------------------
create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.user_profiles where id = auth.uid() and is_active is true) $$;
revoke execute on function public.is_active_user() from public, anon;
grant execute on function public.is_active_user() to authenticated, service_role;

create or replace function public.is_superadmin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.user_profiles where id = auth.uid() and role = 'superadmin' and is_active is true) $$;

create or replace function public.has_client_access(check_client_id uuid) returns boolean
language sql stable security definer set search_path = 'public'
as $$
  select exists (select 1 from public.user_profiles where id = auth.uid() and all_clients = true and is_active is true)
  or exists (select 1 from public.user_clients uc join public.user_profiles up on up.id = uc.user_id
             where uc.user_id = auth.uid() and uc.client_id = check_client_id and up.is_active is true)
$$;

create or replace function public.has_game_client_access(check_game_id uuid) returns boolean
language sql stable security definer set search_path = 'public'
as $$
  select exists (select 1 from public.user_profiles where id = auth.uid() and all_clients = true and is_active is true)
  or exists (select 1 from public.games g
             join public.user_clients uc on uc.client_id = g.client_id
             join public.user_profiles up on up.id = uc.user_id
             where g.id = check_game_id and uc.user_id = auth.uid() and up.is_active is true)
$$;

-- New accounts stay off until a superadmin invites or activates them
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.user_profiles (id, email, role, is_active) values (new.id, new.email, 'viewer', false);
  return new;
end;
$$;

do $$
declare t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p') and c.relrowsecurity
      and c.relname not in ('user_profiles','user_permissions','user_clients')
      and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
                  and p.roles && array['public','authenticated']::name[])
    order by c.relname
  loop
    execute format('drop policy if exists active_accounts_only on public.%I', t.relname);
    execute format('create policy active_accounts_only on public.%I as restrictive for all to authenticated using ((select public.is_active_user())) with check ((select public.is_active_user()))', t.relname);
  end loop;
end $$;

drop policy if exists active_accounts_only on storage.objects;
create policy active_accounts_only on storage.objects as restrictive for all to authenticated
  using ((select public.is_active_user())) with check ((select public.is_active_user()));

-- 2. Per table access ----------------------------------------------------
-- Wishlists and bundles: signed in users read their clients; only the server writes
drop policy if exists "Service role full access on steam_wishlists" on public.steam_wishlists;
drop policy if exists steam_wishlists_read on public.steam_wishlists;
create policy steam_wishlists_read on public.steam_wishlists for select to authenticated
  using ((select public.is_superadmin()) or public.has_client_access(client_id));

drop policy if exists "Service role full access on steam_bundles" on public.steam_bundles;
drop policy if exists steam_bundles_read on public.steam_bundles;
create policy steam_bundles_read on public.steam_bundles for select to authenticated
  using ((select public.is_superadmin()) or public.has_client_access(client_id));

-- Share links: server only
drop policy if exists "Service role full access on report_share_tokens" on public.report_share_tokens;

-- Planning items already have per client policies
drop policy if exists planning_items_service on public.planning_items;

drop policy if exists "Allow all access to api_product_mappings" on public.api_product_mappings;
drop policy if exists api_product_mappings_client on public.api_product_mappings;
create policy api_product_mappings_client on public.api_product_mappings for all to authenticated
  using ((select public.is_superadmin()) or public.has_client_access(client_id))
  with check ((select public.is_superadmin()) or public.has_client_access(client_id));

-- Product platforms follow the product's game
drop policy if exists product_platforms_select_policy on public.product_platforms;
drop policy if exists product_platforms_insert_policy on public.product_platforms;
drop policy if exists product_platforms_delete_policy on public.product_platforms;
drop policy if exists product_platforms_client on public.product_platforms;
create policy product_platforms_client on public.product_platforms for all to authenticated
  using ((select public.is_superadmin()) or exists (
    select 1 from public.products p where p.id = product_platforms.product_id and public.has_game_client_access(p.game_id)))
  with check ((select public.is_superadmin()) or exists (
    select 1 from public.products p where p.id = product_platforms.product_id and public.has_game_client_access(p.game_id)));

-- Saved dashboard settings: superadmin only
drop policy if exists "Users can view own client dashboard configs" on public.dashboard_configs;
drop policy if exists "Users can insert own client dashboard configs" on public.dashboard_configs;
drop policy if exists "Users can update own client dashboard configs" on public.dashboard_configs;
drop policy if exists "Users can delete own client dashboard configs" on public.dashboard_configs;
drop policy if exists dashboard_configs_admin on public.dashboard_configs;
create policy dashboard_configs_admin on public.dashboard_configs for all to authenticated
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));

-- 3. Key tables: pages only need to know which clients have a key ---------
revoke select on public.steam_api_keys, public.playstation_api_keys from anon, authenticated;
grant select (id, client_id, is_active) on public.steam_api_keys, public.playstation_api_keys to authenticated;
drop policy if exists "Users can insert their client API keys" on public.steam_api_keys;
drop policy if exists "Users can update their client API keys" on public.steam_api_keys;
drop policy if exists "Users can delete their client API keys" on public.steam_api_keys;

drop policy if exists service_api_keys_select on public.service_api_keys;
create policy service_api_keys_select on public.service_api_keys for select to authenticated
  using ((select public.is_superadmin()));
