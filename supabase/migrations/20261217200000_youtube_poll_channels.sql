-- Channels for the YouTube feed poller: every channel with approved coverage of a
-- PR tracked game, with the games it covered. Returned as one value because the
-- API caps a response at 1000 rows, which silently cut the old client side list.
create or replace function public.youtube_poll_channels()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(cid, games), '{}'::jsonb)
  from (
    select source_metadata->>'channel_id' as cid, jsonb_agg(distinct game_id) as games
    from public.coverage_items
    where source_type = 'youtube'
      and approval_status in ('auto_approved', 'manually_approved')
      and game_id in (select id from public.games where pr_tracking_enabled)
      and source_metadata->>'channel_id' like 'UC%'
    group by 1
  ) t
$$;

revoke execute on function public.youtube_poll_channels() from public, anon, authenticated;
grant execute on function public.youtube_poll_channels() to service_role;
