-- Chart annotations (launch, pre-order, spikes) for revenue and wishlist
-- charts. Separate from pr_annotations on purpose (feedback card de5900a8).
create table if not exists public.chart_annotations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  -- null means the note applies to all of the client's games
  game_id uuid references public.games(id) on delete cascade,
  event_date date not null,
  annotation_type text not null default 'other'
    check (annotation_type in ('launch', 'pre_order', 'sale', 'update', 'event', 'spike', 'other')),
  title text not null check (char_length(title) between 1 and 120),
  notes text check (notes is null or char_length(notes) <= 1000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_chart_annotations_client_date
  on public.chart_annotations (client_id, event_date);

alter table public.chart_annotations enable row level security;

-- Signed in users may read their own clients' notes. All writes go through
-- /api/annotations (service role), which checks edit access.
create policy "chart_annotations_select" on public.chart_annotations
  for select to authenticated using (public.has_client_access(client_id));

revoke all on public.chart_annotations from anon;
revoke insert, update, delete, truncate on public.chart_annotations from authenticated;
