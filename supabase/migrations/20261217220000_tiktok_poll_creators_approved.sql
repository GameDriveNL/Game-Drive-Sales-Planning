-- Also say which games each creator already has approved coverage for: the poller
-- only auto approves those.
create or replace function public.tiktok_poll_creators()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(handle, jsonb_build_object('games', games, 'approved', approved)), '{}'::jsonb)
  from (
    select handle,
      jsonb_agg(distinct game_id) as games,
      coalesce(jsonb_agg(distinct game_id) filter (where approval_status in ('auto_approved', 'manually_approved')), '[]'::jsonb) as approved
    from (
      select game_id, approval_status,
        lower(ltrim(coalesce(nullif(source_metadata->>'handle', ''), source_metadata->>'author_handle'), '@')) as handle
      from public.coverage_items
      where source_type = 'tiktok'
        and game_id in (select id from public.games where pr_tracking_enabled)
    ) rows
    where handle <> ''
    group by 1
  ) t
$$;

revoke execute on function public.tiktok_poll_creators() from public, anon, authenticated;
grant execute on function public.tiktok_poll_creators() to service_role;
