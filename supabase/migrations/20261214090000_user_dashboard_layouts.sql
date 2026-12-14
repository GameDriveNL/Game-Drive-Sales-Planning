-- Dashboard Builder layouts, saved per account instead of per browser.
create table if not exists public.user_dashboard_layouts (
  user_id uuid not null references auth.users(id) on delete cascade,
  page text not null default 'analytics',
  widgets jsonb not null check (jsonb_typeof(widgets) = 'array' and pg_column_size(widgets) <= 65536),
  updated_at timestamptz not null default now(),
  primary key (user_id, page)
);

alter table public.user_dashboard_layouts enable row level security;
revoke all on public.user_dashboard_layouts from anon;

drop policy if exists user_dashboard_layouts_own on public.user_dashboard_layouts;
create policy user_dashboard_layouts_own on public.user_dashboard_layouts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists active_accounts_only on public.user_dashboard_layouts;
create policy active_accounts_only on public.user_dashboard_layouts as restrictive for all to authenticated
  using ((select public.is_active_user())) with check ((select public.is_active_user()));
