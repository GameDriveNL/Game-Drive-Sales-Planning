import { reachOverride } from '@/lib/coverage-metrics'
import { fetchAllCoverageRows, largeJson } from '@/lib/coverage-rows'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'

function getSupabase() {
  return getServerSupabase()
}

export const maxDuration = 60

// GET /api/coverage-timeline — Coverage items + sales events for timeline view
export async function GET(request: NextRequest) {
  const supabase = getSupabase()
  const { searchParams } = new URL(request.url)

  const clientId = searchParams.get('client_id')
  const gameId = searchParams.get('game_id')
  const dateFrom = searchParams.get('date_from')
  const dateTo = searchParams.get('date_to')

  try {
    // Fetch coverage items
    const idQuery = () => {
      let q = supabase
        .from('coverage_items')
        .select('id')
        .in('approval_status', ['auto_approved', 'manually_approved'])
        .order('publish_date', { ascending: true })
        .order('id', { ascending: true })

      if (clientId) q = q.eq('client_id', clientId)
      if (gameId) q = q.eq('game_id', gameId)
      if (dateFrom) q = q.gte('publish_date', dateFrom)
      if (dateTo) q = q.lte('publish_date', dateTo)
      return q
    }

    // Fetch sales events for overlay
    let salesQuery = supabase
      .from('sales')
      .select('id, start_date, end_date, sale_name, sale_type, status, submission_status, discount_percentage, product:products(id, name, game:games(id, name, client_id)), platform:platforms(id, name)')
      .order('start_date', { ascending: true })

    if (dateFrom) salesQuery = salesQuery.gte('end_date', dateFrom)
    if (dateTo) salesQuery = salesQuery.lte('start_date', dateTo)

    // Fetch coverage campaigns for section grouping
    let campaignsQuery = supabase
      .from('coverage_campaigns')
      .select('id, name, start_date, end_date, client_id, game_id')

    if (clientId) campaignsQuery = campaignsQuery.eq('client_id', clientId)
    else if (gameId) {
      // Only the campaigns of the client that owns the game
      const { data: game, error: gameError } = await supabase.from('games').select('client_id').eq('id', gameId).single()
      if (gameError || !game?.client_id) throw new Error('Game not found')
      campaignsQuery = campaignsQuery.eq('client_id', game.client_id)
    }

    const [covRows, salesResult, campaignsResult] = await Promise.all([
      fetchAllCoverageRows(
        supabase,
        (from, to) => idQuery().range(from, to),
        'id, title, url, publish_date, coverage_type, sentiment, source_type, source_metadata, monthly_unique_visitors, review_score, campaign_section, campaign_id, is_original, duplicate_group_id, outlet:outlets(id, name, tier, monthly_unique_visitors), game:games(id, name), campaign:coverage_campaigns(id, name)',
      ),
      salesQuery,
      campaignsQuery,
    ])

    // Filter sales by client if needed (via product.game.client_id)
    // Denied sales never ran, so they are no part of the overlay
    let salesData = (salesResult.data || []).filter((s: { submission_status?: string | null }) => s.submission_status !== 'rejected')
    if (clientId) {
      salesData = salesData.filter((s: Record<string, unknown>) => {
        const product = s.product as { game?: { client_id?: string } } | null
        return product?.game?.client_id === clientId
      })
    }

    // Filter sales by game if needed
    if (gameId) {
      salesData = salesData.filter((s: Record<string, unknown>) => {
        const product = s.product as { game?: { id?: string } } | null
        return product?.game?.id === gameId
      })
    }

    return largeJson(request, {
      coverage: covRows.map(row => {
        const { source_type, source_metadata, ...item } = row as Record<string, unknown>
        const views = reachOverride({ url: item.url, source_type, source_metadata })
        if (views === null) return item
        const outlet = item.outlet as Record<string, unknown> | null
        return { ...item, monthly_unique_visitors: views, outlet: outlet && { ...outlet, monthly_unique_visitors: views } }
      }),
      sales: salesData,
      campaigns: campaignsResult.data || [],
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
