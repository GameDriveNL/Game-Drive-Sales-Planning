-- When someone last answered "keep or stop scanning?" for a game.
alter table public.games add column if not exists pr_scan_reviewed_at timestamptz;
