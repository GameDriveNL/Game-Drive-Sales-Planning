-- Creators for the TikTok profile poller: every handle seen covering a PR tracked
-- game, with the games it covered. Returned as one value because the API caps a
-- response at 1000 rows, which silently cut the old client side list.
create or replace function public.tiktok_poll_creators()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(handle, games), '{}'::jsonb)
  from (
    select handle, jsonb_agg(distinct game_id) as games
    from (
      select game_id,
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
