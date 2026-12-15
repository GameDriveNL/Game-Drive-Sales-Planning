-- Campaigns on the Planning page show the sales, platform events and chart
-- notes that fall in their dates. Those are worked out on read; the campaign
-- only stores which game it is for and which entries were removed from it.
-- Existing row access policies on planning_items cover the new columns.
set local lock_timeout = '3s';

alter table public.planning_items
  -- null means all of the client's games
  add column if not exists game_id uuid references public.games(id) on delete set null,
  -- '<kind>:<uuid>', kind is sale, event or note
  add column if not exists excluded_links text[] not null default '{}';
