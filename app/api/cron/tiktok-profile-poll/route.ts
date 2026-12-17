/**
 * GET /api/cron/tiktok-profile-poll
 *
 * TikTok creator poll. Runs daily at 03:00 UTC.
 *
 * For every TikTok creator seen covering a PR tracked game (tiktok_poll_creators)
 * we read their recent videos from TikTok's public embed page. The normal profile
 * page no longer contains the video list. Recent videos whose caption matches a
 * game the creator has covered are added as coverage: auto approved if the
 * creator already has approved coverage of that game, otherwise for review.
 *
 * Free, no Apify, no key.
 *
 * Auth: Bearer CRON_SECRET.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { verifyCronAuth } from '@/lib/cron-auth'
import { detectOutletCountry } from '@/lib/outlet-country'
import { stalkTikTokUser, classifyTier } from '@/lib/tiktok-stalk'
import { scoreConfidence, getCreatorStanding, matchesGameBlacklist, type CreatorStanding } from '@/lib/coverage-confidence'
import { detectNoise } from '@/lib/noise-detector'
import { recordScannerError } from '@/lib/scanner-errors'
import { findExistingUrls } from '@/lib/existing-urls'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

// Keeps each invocation under 300s
const HANDLES_PER_RUN = 400
const CONCURRENCY = 5
// The embed page also lists pinned and old videos. Only take recent ones.
const MAX_AGE_DAYS = 45
// This many creators in a row with no readable page means TikTok is blocking us
const BLOCKED_AFTER = 25

interface TikTokVideo {
  videoId: string
  description: string
  createTimeISO: string
  playCount: number | null
}

/** A creator's recent videos, or null when TikTok gave no readable page. */
async function fetchRecentVideos(handle: string): Promise<TikTokVideo[] | null> {
  try {
    const r = await fetch(`https://www.tiktok.com/embed/@${encodeURIComponent(handle)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(15_000),
    })
    if (!r.ok) return null
    const html = await r.text()
    const match = html.match(/<script id="__FRONTITY_CONNECT_STATE__"[^>]*>([\s\S]*?)<\/script>/)
    if (!match) return null
    const pages = Object.values(JSON.parse(match[1])?.source?.data ?? {}) as Array<{ videoList?: unknown } | null>
    const list = pages.map(page => page?.videoList).find(Array.isArray) as
      | Array<{ id?: string; desc?: string; playCount?: unknown; privateItem?: boolean; authorUniqueId?: string }>
      | undefined
    if (!list) return null
    return list
      .filter(v => v.id && /^\d+$/.test(v.id) && !v.privateItem)
      .filter(v => !v.authorUniqueId || v.authorUniqueId.toLowerCase() === handle)
      .map(v => ({
        videoId: v.id!,
        description: v.desc || '',
        // The top 32 bits of a TikTok video id are its upload time
        createTimeISO: new Date(Number(BigInt(v.id!) >> BigInt(32)) * 1000).toISOString(),
        playCount: v.playCount != null && Number.isFinite(Number(v.playCount)) ? Number(v.playCount) : null,
      }))
  } catch {
    return null
  }
}

export async function GET(request: NextRequest) {
  const authError = verifyCronAuth(request)
  if (authError) return authError

  const supabase = getServerSupabase()
  const t0 = Date.now()

  // PR-tracked games + keywords for confidence scoring
  const { data: games } = await supabase
    .from('games').select('id, name, client_id').eq('pr_tracking_enabled', true)
  if (!games || games.length === 0) {
    return NextResponse.json({ message: 'No PR-tracked games' })
  }
  const { data: kws } = await supabase
    .from('coverage_keywords')
    .select('game_id, keyword')
    .eq('keyword_type', 'whitelist').eq('is_active', true)
    .in('game_id', games.map(g => g.id))
  const keywordsByGame = new Map<string, string[]>()
  for (const k of (kws || []) as Array<{ game_id: string; keyword: string }>) {
    if (!keywordsByGame.has(k.game_id)) keywordsByGame.set(k.game_id, [])
    keywordsByGame.get(k.game_id)!.push(k.keyword)
  }

  const { data: watched, error: watchedError } = await supabase.rpc('tiktok_poll_creators')
  if (watchedError) {
    await recordScannerError(supabase, {
      scanner: 'tiktok-profile-poll',
      category: 'unknown',
      message: `creator list failed: ${watchedError.message}`,
    })
    return NextResponse.json({ error: 'Could not load the creator list' }, { status: 500 })
  }
  type Meta = { handle: string; gameIds: Set<string>; approvedGameIds: Set<string> }
  const handles = new Map<string, Meta>()
  for (const [handle, c] of Object.entries((watched || {}) as Record<string, { games: string[]; approved: string[] }>)) {
    handles.set(handle, { handle, gameIds: new Set(c.games), approvedGameIds: new Set(c.approved) })
  }

  // Each day takes the next HANDLES_PER_RUN creators, wrapping round
  const allHandles = Array.from(handles.keys()).sort()
  const slot = Math.floor(Date.now() / (24 * 60 * 60 * 1000))
  const offset = (slot * HANDLES_PER_RUN) % Math.max(1, allHandles.length)
  const rotated = [...allHandles.slice(offset), ...allHandles.slice(0, offset)]
  const toPoll = rotated.slice(0, HANDLES_PER_RUN)
  const oldestWanted = new Date(Date.now() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString()

  // URLs already stored or inserted during this run
  const knownUrls = new Set<string>()
  const videoUrl = (h: string, v: TikTokVideo) => `https://www.tiktok.com/@${h}/video/${v.videoId}`

  const outletCache = new Map<string, string | null>()
  const standings = new Map<string, CreatorStanding>()
  async function ensureOutlet(handle: string, displayName: string, followers: number | null, tier: string): Promise<string | null> {
    const domain = `tiktok.com/@${handle}`
    if (outletCache.has(domain)) return outletCache.get(domain)!
    const { data: o } = await supabase.from('outlets').select('id').eq('domain', domain).maybeSingle()
    if (o?.id) { outletCache.set(domain, o.id); return o.id }
    const { data: newO } = await supabase.from('outlets').insert({
      name: displayName || handle, domain,
      country: detectOutletCountry(domain),
      monthly_unique_visitors: followers, tier, is_active: true,
    }).select('id').single()
    const id = newO?.id ?? null
    outletCache.set(domain, id)
    return id
  }

  let polled = 0, scraped = 0, inserted = 0, autoApproved = 0, pending = 0
  let unreadableInARow = 0
  const errors: string[] = []

  for (let i = 0; i < toPoll.length; i += CONCURRENCY) {
    if (Date.now() - t0 > 270_000) {
      errors.push(`time-budget reached after ${i} handles`)
      break
    }
    const batch = toPoll.slice(i, i + CONCURRENCY)
    const results = await Promise.all(batch.map(async (h) => {
      polled++
      const videos = await fetchRecentVideos(h)
      if (videos) scraped++
      return { h, videos }
    }))

    for (const { videos } of results) unreadableInARow = videos ? 0 : unreadableInARow + 1
    if (scraped === 0 && unreadableInARow >= BLOCKED_AFTER) {
      const message = `TikTok returned no readable pages for ${polled} creators in a row`
      await recordScannerError(supabase, { scanner: 'tiktok-profile-poll', category: 'fetch_error', message })
      errors.push(message)
      break
    }

    const recent = results.map(({ h, videos }) => ({
      h, videos: (videos || []).filter(v => v.createTimeISO >= oldestWanted),
    }))
    try {
      const stored = await findExistingUrls(supabase, recent.flatMap(r => r.videos.map(v => videoUrl(r.h, v))))
      stored.forEach(u => knownUrls.add(u))
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err))
      continue  // these creators come round again on the next run
    }

    for (const { h, videos } of recent) {
      const meta = handles.get(h)
      if (!meta) continue
      // Follower count, looked up only once a creator has something to add
      let stalk: Awaited<ReturnType<typeof stalkTikTokUser>> | undefined
      for (const v of videos) {
        const tikUrl = videoUrl(h, v)
        for (const gameId of Array.from(meta.gameIds)) {
          if (knownUrls.has(tikUrl)) continue
          const game = games.find(g => g.id === gameId)!
          const conf = scoreConfidence({
            title: v.description,
            description: v.description,  // TikTok has no title; the caption serves both roles
            primaryGameName: game.name,
            aliasKeywords: keywordsByGame.get(gameId) ?? [],
          })
          if (conf.tier === 'NOISE' || conf.tier === 'WEAK') continue  // TikTok descs are usually full; weak = unrelated post by known creator
          const standingKey = `${h}:${gameId}`
          if (!standings.has(standingKey)) {
            standings.set(standingKey, await getCreatorStanding(supabase, `tiktok.com/@${h}`, gameId))
          }
          const standing = standings.get(standingKey)
          if (standing === 'skip') continue
          if (await matchesGameBlacklist(supabase, gameId, v.description || '')) continue
          // Captions are loose (Gallipoli is also a town with nightclubs), so only
          // creators already approved for this game are auto approved
          const approvalStatus = standing === 'review' || !meta.approvedGameIds.has(gameId) ? 'pending_review' as const : conf.approvalStatus
          if (stalk === undefined) stalk = await stalkTikTokUser(h)
          const followers = stalk?.followerCount ?? null
          const displayName = stalk?.displayName || h
          const noise = detectNoise({
            title: v.description, description: v.description,
            audienceFollowers: followers,
            audienceViews: v.playCount,
            sourceType: 'tiktok',
          })
          knownUrls.add(tikUrl)
          const tier = classifyTier(followers ?? 0)
          const oid = await ensureOutlet(h, displayName, followers, tier)
          const { error } = await supabase.from('coverage_items').insert({
            client_id: game.client_id, game_id: gameId, outlet_id: oid,
            title: (v.description || `${displayName} TikTok`).substring(0, 500),
            url: tikUrl,
            publish_date: v.createTimeISO.split('T')[0],
            coverage_type: 'video', source_type: 'tiktok',
            monthly_unique_visitors: followers,
            source_metadata: {
              discovery: 'forward_poll',
              tiktok_profile_poll: true,
              handle: h,
              video_id: v.videoId,
              followers_at_discovery: followers,
              plays: v.playCount,
              confidence_tier: conf.tier,
              confidence_reason: conf.reason,
              matched_keyword: conf.matchedKeyword,
              match_location: conf.matchLocation,
            },
            approval_status: approvalStatus,
            discovered_at: new Date().toISOString(),
            noise_flags: noise.flags,
            noise_classified_at: new Date().toISOString(),
          })
          if (!error) {
            inserted++
            if (approvalStatus === 'auto_approved') autoApproved++
            else pending++
          }
        }
      }
    }
  }

  return NextResponse.json({
    message: `TikTok profile poll: polled ${polled}, scraped ${scraped}, +${inserted} new (auto ${autoApproved} / pending ${pending})`,
    total_handles_known: allHandles.length,
    polled, scraped, inserted, auto_approved: autoApproved, pending_review: pending,
    rotation_slot: slot, offset, ms: Date.now() - t0,
    errors,
  })
}
