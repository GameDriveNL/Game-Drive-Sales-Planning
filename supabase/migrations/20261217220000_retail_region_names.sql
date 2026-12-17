-- A client's own names for the regions its Steam retail keys are split into
-- (Steam only says "Region 1"). Shown on Analytics > Retail keys.
create table if not exists public.retail_region_names (
  client_id uuid not null references public.clients(id) on delete cascade,
  region_key text not null check (char_length(region_key) between 1 and 80),
  label text not null check (char_length(label) between 1 and 120),
  updated_at timestamptz not null default now(),
  primary key (client_id, region_key)
);

alter table public.retail_region_names enable row level security;

-- Signed in users may read their own clients' names. Writes go through
-- /api/retail-regions (service role), which checks edit access.
create policy "retail_region_names_select" on public.retail_region_names
  for select to authenticated using (public.has_client_access(client_id));
create policy active_accounts_only on public.retail_region_names as restrictive
  for all to authenticated
  using ((select public.is_active_user())) with check ((select public.is_active_user()));

revoke all on public.retail_region_names from anon;
revoke insert, update, delete, truncate on public.retail_region_names from authenticated;
