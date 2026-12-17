-- Claude connector (/api/mcp): OAuth clients, one time codes, per person tokens and a log of changes.
-- Only the server (service role) reads or writes these, so row level security is on with no policies.

create table if not exists public.mcp_oauth_clients (
  client_id text primary key,
  client_name text not null,
  redirect_uris text[] not null,
  created_at timestamptz not null default now()
);

create table if not exists public.mcp_oauth_codes (
  code_hash text primary key,
  client_id text not null references public.mcp_oauth_clients(client_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  expires_at timestamptz not null
);

create table if not exists public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null references public.mcp_oauth_clients(client_id) on delete cascade,
  client_name text not null,
  access_hash text not null unique,
  access_expires_at timestamptz not null,
  refresh_hash text not null unique,
  prev_refresh_hash text,
  rotated_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists mcp_tokens_prev_refresh_idx on public.mcp_tokens (prev_refresh_hash);
create index if not exists mcp_tokens_user_idx on public.mcp_tokens (user_id);

create table if not exists public.mcp_activity (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tool text not null,
  detail text,
  ok boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists mcp_activity_recent_idx on public.mcp_activity (created_at desc);

alter table public.mcp_oauth_clients enable row level security;
alter table public.mcp_oauth_codes enable row level security;
alter table public.mcp_tokens enable row level security;
alter table public.mcp_activity enable row level security;

revoke all on public.mcp_oauth_clients, public.mcp_oauth_codes, public.mcp_tokens, public.mcp_activity from anon, authenticated;
