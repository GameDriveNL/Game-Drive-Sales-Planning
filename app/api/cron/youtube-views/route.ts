/**
 * GET /api/cron/youtube-views
 *
 * Fills in and refreshes the view count of approved YouTube coverage. The free RSS
 * poll that finds most new videos doesn't include views, and views are what a
 * YouTube video counts for in audience reach (lib/coverage-metrics.ts).
 *
 * videos.list costs 1 quota unit per 50 videos. Videos that are private or deleted
 * get only views_checked_at, so they are not asked about again on the next run.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { requireCronOrSuperAdmin } from '@/lib/api-auth'
import { looksLikeLimit, recordServiceLimit } from '@/lib/service-limits'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

const PER_RUN = 2500

type Stats = { viewCount?: string; likeCount?: string; commentCount?: string }

export async function GET(request: NextRequest) {
  // The middleware lets /api/cron through, so the route checks for itself
  const caller = await requireCronOrSuperAdmin(request)
  if (caller instanceof NextResponse) return caller

  const apiKey = process.env.YOUTUBE_DATA_API_KEY
  if (!apiKey) return NextResponse.json({ error: 'YOUTUBE_DATA_API_KEY is not set' }, { status: 500 })

  const supabase = getServerSupabase()
  const t0 = Date.now()
  const { data, error } = await supabase.rpc('youtube_items_needing_views', { p_limit: PER_RUN })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const items = (data || []) as Array<{ id: string; video_id: string | null }>
  let updated = 0, withViews = 0
  let stopped: string | null = null

  for (let i = 0; i < items.length; i += 500) {
    if (stopped || Date.now() - t0 > 90_000) break
    const slice = items.slice(i, i + 500)
    const ids = Array.from(new Set(slice.map(r => r.video_id).filter((v): v is string => !!v)))
    const stats = new Map<string, Stats>()

    for (let j = 0; j < ids.length; j += 50) {
      const params = new URLSearchParams({ part: 'statistics', id: ids.slice(j, j + 50).join(','), key: apiKey })
      const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null)
      if (!res || !res.ok) {
        const text = res ? await res.text() : 'request failed'
        if (res && looksLikeLimit(res.status, text)) await recordServiceLimit('youtube', res.status, text)
        stopped = res ? `YouTube answered ${res.status}` : 'YouTube did not answer'
        break
      }
      const body = await res.json() as { items?: Array<{ id: string; statistics?: Stats }> }
      for (const v of body.items || []) stats.set(v.id, v.statistics || {})
    }
    // After a failed request we don't know which videos are gone, so nothing from this slice is marked
    if (stopped) break

    const checkedAt = new Date().toISOString()
    const rows = slice.map(r => {
      const s = r.video_id ? stats.get(r.video_id) : undefined
      const patch: Record<string, unknown> = { views_checked_at: checkedAt }
      if (s?.viewCount != null) { patch.views = Number(s.viewCount); withViews++ }
      if (s?.likeCount != null) patch.likes = Number(s.likeCount)
      if (s?.commentCount != null) patch.comments = Number(s.commentCount)
      return { id: r.id, patch }
    })
    const { data: n, error: writeError } = await supabase.rpc('apply_youtube_view_counts', { p_rows: rows })
    if (writeError) return NextResponse.json({ error: writeError.message, updated }, { status: 500 })
    updated += (n as number) || 0
  }

  return NextResponse.json({ due: items.length, updated, with_views: withViews, stopped, ms: Date.now() - t0 })
}
