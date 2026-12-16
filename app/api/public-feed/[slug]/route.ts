import { reachOverride } from '@/lib/coverage-metrics'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { quotedContains } from '@/lib/postgrest'

function getSupabase() {
  return getServerSupabase()
}

// GET /api/public-feed/[slug] — Public coverage feed data for a game
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const supabase = getSupabase()
  const { slug } = await params
  const { searchParams } = new URL(request.url)

  const password = searchParams.get('password')
  const coverageType = searchParams.get('type')
  const dateFrom = searchParams.get('date_from')
  const dateTo = searchParams.get('date_to')

  try {
    // Look up game by slug
    const { data: game, error: gameError } = await supabase
      .from('games')
      .select('id, name, client_id, public_feed_enabled, public_feed_password, slug, steam_store_url, release_date')
      .eq('slug', slug)
      .single()

    if (gameError || !game) {
      return NextResponse.json({ error: 'Game not found' }, { status: 404 })
    }

    if (!game.public_feed_enabled) {
      return NextResponse.json({ error: 'Public feed not enabled for this game' }, { status: 403 })
    }

    // Check password if set
    if (game.public_feed_password && game.public_feed_password !== password) {
      return NextResponse.json({ error: 'Password required', needs_password: true }, { status: 401 })
    }

    // Get client info
    const { data: client } = await supabase
      .from('clients')
      .select('id, name')
      .eq('id', game.client_id)
      .single()

    // All approved coverage items: the totals have to count every one. Their ids are found
    // first and the rows read by id, because asking for source_metadata in the paged query
    // unpacks it for every match on every page and times out on big games.
    const feedQuery = () => {
    let query = supabase
      .from('coverage_items')
      .select('id')
      // Also include items with null game_id whose title contains the game name —
      // these are auto-discovered items that got ingested via keyword scan before
      // the game_id linkage was corrected
      // Never another client's items, even when their title mentions this game
      .or(`game_id.eq.${game.id},and(game_id.is.null,or(client_id.is.null,client_id.eq.${game.client_id}),title.ilike.${quotedContains(game.name)})`)
      .in('approval_status', ['auto_approved', 'manually_approved'])
      .order('publish_date', { ascending: false })
      .order('id', { ascending: true })

    if (coverageType) query = query.eq('coverage_type', coverageType)
    if (dateFrom) query = query.gte('publish_date', dateFrom)
    if (dateTo) query = query.lte('publish_date', dateTo)

    return query
    }

    const ids: string[] = []
    for (let start = 0; start < 20000; start += 1000) {
      const { data: page, error: idsError } = await feedQuery().range(start, start + 999)
      if (idsError) throw idsError
      ids.push(...(page || []).map(row => row.id as string))
      if (!page || page.length < 1000) break
    }

    const rowsById = new Map<string, Record<string, unknown>>()
    const chunks: string[][] = []
    for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200))
    for (let i = 0; i < chunks.length; i += 4) {
      const results = await Promise.all(chunks.slice(i, i + 4).map(chunk => supabase
        .from('coverage_items')
        .select(`
          id, title, url, publish_date, territory, coverage_type,
          monthly_unique_visitors, review_score, quotes, sentiment,
          campaign_section, source_type, source_metadata,
          outlet:outlets(id, name, domain, tier, monthly_unique_visitors, country),
          campaign:coverage_campaigns(id, name)
        `)
        .in('id', chunk)))
      for (const { data, error: rowsError } of results) {
        if (rowsError) throw rowsError
        for (const row of (data || []) as unknown as Record<string, unknown>[]) rowsById.set(row.id as string, row)
      }
    }
    const items = ids.map(id => rowsById.get(id)).filter((row): row is Record<string, unknown> => !!row)

    let videoViews = 0
    const coverageItems = items.map(row => {
      const { source_type, source_metadata, ...item } = row
      const views = reachOverride({ url: item.url, source_type, source_metadata })
      if (views === null) return item
      videoViews += views
      const outlet = item.outlet as Record<string, unknown> | null
      return { ...item, monthly_unique_visitors: views, outlet: outlet && { ...outlet, monthly_unique_visitors: views } }
    }) as Record<string, unknown>[]

    // Compute summary stats
    let totalReach = 0
    let totalScoreSum = 0
    let scoredCount = 0
    const tierBreakdown: Record<string, number> = {}
    const typeBreakdown: Record<string, number> = {}
    const territoryBreakdown: Record<string, number> = {}

    for (const item of coverageItems) {
      const i = item as Record<string, unknown>
      const outlet = i.outlet as Record<string, unknown> | null
      const visitors = Number(outlet?.monthly_unique_visitors || i.monthly_unique_visitors || 0)
      totalReach += visitors

      if (i.review_score) {
        totalScoreSum += Number(i.review_score)
        scoredCount++
      }

      const tier = String(outlet?.tier || 'untiered')
      tierBreakdown[tier] = (tierBreakdown[tier] || 0) + 1

      const covType = String(i.coverage_type || 'article')
      typeBreakdown[covType] = (typeBreakdown[covType] || 0) + 1

      const territory = String(i.territory || 'Unknown')
      territoryBreakdown[territory] = (territoryBreakdown[territory] || 0) + 1
    }

    // Get campaign sections for grouping
    const campaigns = new Set<string>()
    for (const item of coverageItems) {
      if ((item as Record<string, unknown>).campaign_section) {
        campaigns.add(String((item as Record<string, unknown>).campaign_section))
      }
    }

    // Date range
    const dates = coverageItems
      .map(i => (i as Record<string, unknown>).publish_date)
      .filter(Boolean)
      .sort()
    const dateRange = {
      from: dates.length > 0 ? String(dates[0]) : null,
      to: dates.length > 0 ? String(dates[dates.length - 1]) : null,
    }

    return NextResponse.json({
      game: { name: game.name, slug: game.slug, steam_store_url: game.steam_store_url, release_date: game.release_date },
      client: { name: client?.name || '' },
      summary: {
        total_pieces: coverageItems.length,
        total_audience_reach: totalReach,
        estimated_views: Math.round(videoViews + (totalReach - videoViews) * 0.02),
        avg_review_score: scoredCount > 0 ? Math.round((totalScoreSum / scoredCount) * 10) / 10 : null,
        tier_breakdown: Object.entries(tierBreakdown).sort((a, b) => b[1] - a[1]),
        type_breakdown: Object.entries(typeBreakdown).sort((a, b) => b[1] - a[1]),
        territory_breakdown: Object.entries(territoryBreakdown).sort((a, b) => b[1] - a[1]),
        date_range: dateRange,
      },
      campaign_sections: Array.from(campaigns),
      items: coverageItems,
      coverage_types: Object.keys(typeBreakdown).sort(),
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
