/**
 * GET /api/cron/youtube-data-api-scan
 *
 * Free YouTube discovery via Google's YouTube Data API. Google allows 100 searches a
 * day, so each run makes a small planned number of them: see lib/youtube-search-plan.ts.
 *
 * Auth: same Bearer CRON_SECRET as the other scanners.
 *
 * Requires YOUTUBE_DATA_API_KEY in env. If missing, returns a graceful skip.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { verifyCronAuth } from '@/lib/cron-auth'
import { searchVideos, getChannelStats } from '@/lib/youtube-data-api'
import { planSearches } from '@/lib/youtube-search-plan'
import { detectOutletCountry } from '@/lib/outlet-country'
import { inferTerritory } from '@/lib/territory'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

const RESULTS_PER_QUERY = 50

interface KeywordRow {
  keyword: string
  client_id: string
  game_id: string | null
}

export async function GET(request: NextRequest) {
  const authError = verifyCronAuth(request)
  if (authError) return authError

  const supabase = getServerSupabase()

  const apiKey = process.env.YOUTUBE_DATA_API_KEY
  if (!apiKey) {
    return NextResponse.json({
      message: 'YOUTUBE_DATA_API_KEY not configured; YouTube Data API scan skipped',
    })
  }

  // Pull whitelist keywords grouped by game
  const { data: keywords } = await supabase
    .from('coverage_keywords')
    .select('keyword, client_id, game_id')
    .eq('keyword_type', 'whitelist')
    .eq('is_active', true)
    .order('id') // stable order, so the rotation in planSearches works
  if (!keywords || keywords.length === 0) {
    return NextResponse.json({ message: 'No keywords configured' })
  }

  // Pull active PR-tracked games so we don't waste budget on disabled ones
  const { data: prGames } = await supabase
    .from('games')
    .select('id')
    .eq('pr_tracking_enabled', true)
  const allowed = new Set((prGames || []).map((g: { id: string }) => g.id))

  // Group keywords by client+game
  type Group = { client_id: string; game_id: string | null; variants: string[] }
  const groups = new Map<string, Group>()
  for (const k of (keywords as KeywordRow[])) {
    if (k.game_id && !allowed.has(k.game_id)) continue
    const key = `${k.client_id}|${k.game_id || ''}`
    if (!groups.has(key)) {
      groups.set(key, { client_id: k.client_id, game_id: k.game_id, variants: [] })
    }
    groups.get(key)!.variants.push(k.keyword)
  }

  // Dedupe existing URLs for cheap inserts
  const { data: existing } = await supabase
    .from('coverage_items')
    .select('url')
    .like('url', '%youtube.com%')
    .limit(20000)
  const existingUrls = new Set((existing || []).map((r: { url: string }) => r.url.split('&')[0]))

  // Scan window: last 30 days. Exhaustive scan should pick up everything
  // in the recent past, not just last 24h.
  const publishedAfter = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()

  let totalFound = 0
  let totalInserted = 0
  let totalSearches = 0
  const errors: string[] = []
  const newChannelIds = new Set<string>()
  const insertedItems: Array<{ id: string; channelId: string }> = []

  const plan = planSearches(Array.from(groups.values()), Date.now())
  for (const { group, variant, lang } of plan) {
        try {
          const { items: results, limited } = await searchVideos(apiKey, {
            query: variant,
            maxResults: RESULTS_PER_QUERY,
            publishedAfter,
            ...(lang ? { relevanceLanguage: lang } : {}),
          })
          totalSearches++
          if (limited) {
            errors.push('YouTube daily search limit reached, stopping this run')
            break
          }
          totalFound += results.length
        for (const r of results) {
          const url = `https://www.youtube.com/watch?v=${r.videoId}`
          if (existingUrls.has(url)) continue
          existingUrls.add(url)

          // Insert outlet for the channel (auto-creates if new)
          const channelDomain = `youtube.com/channel/${r.channelId}`
          const { data: outlet } = await supabase
            .from('outlets')
            .select('id')
            .ilike('domain', `%${r.channelId}%`)
            .limit(1)
          let outletId: string | null = outlet?.[0]?.id || null
          if (!outletId) {
            const { data: newOutlet } = await supabase
              .from('outlets')
              .insert({
                name: r.channelTitle || 'Unknown YouTube Channel',
                domain: channelDomain,
                country: detectOutletCountry(channelDomain),
                tier: 'D',
                is_active: true,
              })
              .select('id').single()
            if (newOutlet) outletId = newOutlet.id
          }

          newChannelIds.add(r.channelId)

          const publishDate = r.publishedAt ? r.publishedAt.split('T')[0] : null
          const { data: insRow, error } = await supabase
            .from('coverage_items')
            .insert({
              client_id: group.client_id,
              game_id: group.game_id,
              outlet_id: outletId,
              title: r.title,
              url,
              publish_date: publishDate,
              coverage_type: 'video',
              territory: inferTerritory(null, null, null),
              source_type: 'youtube',
              source_metadata: {
                video_id: r.videoId,
                channel_id: r.channelId,
                channel_title: r.channelTitle,
                youtube_data_api: true,  // distinguish from Apify-discovered items
                search_query: variant,
              },
              approval_status: 'pending_review',
              discovered_at: new Date().toISOString(),
            })
            .select('id')
            .single()
          if (!error && insRow) {
            totalInserted++
            insertedItems.push({ id: insRow.id, channelId: r.channelId })
          }
        }
        } catch (err) {
          errors.push(`${variant}|${lang || 'default'}: ${err instanceof Error ? err.message : String(err)}`)
        }
  }

  // Enrich with channel subscriber counts (1 unit per 50 channels — cheap).
  // We use this to populate monthly_unique_visitors on the items we just
  // inserted (a rough proxy for "audience reach"), so the Coverage Feed UI
  // can sort/filter by it consistently with other sources.
  if (newChannelIds.size > 0 && insertedItems.length > 0) {
    try {
      const stats = await getChannelStats(apiKey, Array.from(newChannelIds))
      for (const it of insertedItems) {
        const s = stats.get(it.channelId)
        if (!s) continue
        await supabase
          .from('coverage_items')
          .update({ monthly_unique_visitors: s.subscribers })
          .eq('id', it.id)
      }
    } catch (err) {
      errors.push(`channel-stats: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return NextResponse.json({
    message: `YouTube Data API scan: ${totalInserted}/${totalFound} new from ${totalSearches} searches`,
    found: totalFound,
    inserted: totalInserted,
    searches: totalSearches,
    errors_count: errors.length,
    errors: errors.slice(0, 10),
  })
}
