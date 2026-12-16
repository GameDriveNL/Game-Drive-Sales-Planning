import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { outstandingWishlists, wishlistSeries, type WishlistMovement } from '@/lib/wishlist-summary'
import { getPrimaryReach } from '@/lib/coverage-metrics'

function getSupabase() {
  return getServerSupabase()
}

// GET /api/dashboard — Dashboard metrics for a client
export async function GET(request: NextRequest) {
  const supabase = getSupabase()
  const { searchParams } = new URL(request.url)
  const clientId = searchParams.get('client_id')

  if (!clientId) {
    return NextResponse.json({ error: 'client_id is required' }, { status: 400 })
  }

  if (searchParams.get('trend')) return trend(supabase, clientId)

  try {
    const now = new Date()
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000)
    const fmt = (d: Date) => d.toISOString().split('T')[0]

    // --- Sales metrics (last 30 days vs prior 30 days) ---
    // Used to run two separate while(true)+.range() loops against
    // unified_performance_view and sum in JS — same anti-pattern as the
    // Reports/Analytics pages (see add_sales_report_summary_rpc.sql etc.),
    // just bounded to a fixed 60-day window so it never hung, only ran
    // slower than a landing page should (1.5-6s live-tested). This computes
    // both windows in one query instead of up to ~10-20 round trips.
    const { data: dashSales, error: dashSalesError } = await supabase.rpc('get_dashboard_sales_summary', {
      p_client_id: clientId,
      p_current_from: fmt(thirtyDaysAgo),
      p_current_to: fmt(now),
      p_prior_from: fmt(sixtyDaysAgo),
      p_prior_to: fmt(thirtyDaysAgo),
    })
    if (dashSalesError) throw dashSalesError

    const salesSummary = (dashSales || {}) as {
      current_revenue?: number
      current_units?: number
      prior_revenue?: number
      prior_units?: number
      top_products?: { name: string; value: number }[]
      platform_breakdown?: { name: string; value: number }[]
      revenue_trend?: { date: string; value: number }[]
    }

    const current = {
      revenue: Number(salesSummary.current_revenue || 0),
      units: Number(salesSummary.current_units || 0),
    }
    const prior = {
      revenue: Number(salesSummary.prior_revenue || 0),
      units: Number(salesSummary.prior_units || 0),
    }
    const revenueTrend = salesSummary.revenue_trend || []
    const topProducts = salesSummary.top_products || []
    const platformBreakdown = salesSummary.platform_breakdown || []

    // --- Coverage metrics ---
    // Paged: Supabase returns at most 1,000 rows per request, and the totals count every piece
    const coverage: Record<string, unknown>[] = []
    for (let start = 0; start < 20000; start += 1000) {
      const { data: page, error: covError } = await supabase
        .from('coverage_items')
        .select('id, title, url, publish_date, coverage_type, source_type, source_metadata, monthly_unique_visitors, review_score, outlet:outlets(name, tier, monthly_unique_visitors)')
        .eq('client_id', clientId)
        .in('approval_status', ['auto_approved', 'manually_approved'])
        .gte('publish_date', fmt(thirtyDaysAgo))
        .order('publish_date', { ascending: false })
        .order('id', { ascending: true })
        .range(start, start + 999)
      if (covError) throw covError
      coverage.push(...((page || []) as Record<string, unknown>[]))
      if (!page || page.length < 1000) break
    }
    let covReach = 0
    let covReviewSum = 0
    let covReviewCount = 0
    const covByTier: Record<string, number> = {}

    for (const item of coverage) {
      const i = item as Record<string, unknown>
      // Same reach as the client report: video views for YouTube, outlet traffic for articles
      const reachOutlet = i.outlet as { monthly_unique_visitors?: number | null } | null
      covReach += getPrimaryReach(
        (i.source_type as string | null) ?? null,
        (i.source_metadata as Record<string, unknown> | null) ?? null,
        reachOutlet?.monthly_unique_visitors ?? null,
        i.url,
      ) || 0
      if (i.review_score) { covReviewSum += Number(i.review_score); covReviewCount++ }
      const outlet = i.outlet as Record<string, unknown> | null
      const tier = String(outlet?.tier || 'D')
      covByTier[tier] = (covByTier[tier] || 0) + 1
    }

    // --- Games count ---
    const { data: gamesData } = await supabase
      .from('games')
      .select('id, name')
      .eq('client_id', clientId)

    // --- Client info ---
    const { data: clientData } = await supabase
      .from('clients')
      .select('id, name')
      .eq('id', clientId)
      .single()

    return NextResponse.json({
      client: clientData,
      games: gamesData || [],
      sales: {
        current_revenue: current.revenue,
        prior_revenue: prior.revenue,
        revenue_change: prior.revenue > 0 ? ((current.revenue - prior.revenue) / prior.revenue * 100) : 0,
        current_units: current.units,
        prior_units: prior.units,
        units_change: prior.units > 0 ? ((current.units - prior.units) / prior.units * 100) : 0,
        top_products: topProducts,
        platform_breakdown: platformBreakdown,
        revenue_trend: revenueTrend,
      },
      coverage: {
        total_pieces: coverage.length,
        audience_reach: covReach,
        avg_review_score: covReviewCount > 0 ? Math.round((covReviewSum / covReviewCount) * 10) / 10 : null,
        tier_breakdown: Object.entries(covByTier).sort((a, b) => a[0].localeCompare(b[0])).map(([name, value]) => ({ name, value })),
        recent_items: coverage.slice(0, 5),
      },
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

const TREND_DAYS = 90

/**
 * Daily revenue and outstanding wishlists for the last 90 days, for the
 * dashboard chart. Loaded apart from the metrics so a slow client does not
 * hold up the page, and each half can fail without taking the other down.
 */
async function trend(supabase: ReturnType<typeof getSupabase>, clientId: string) {
  const now = new Date()
  const fmt = (d: Date) => d.toISOString().split('T')[0]
  const to = fmt(now)
  const from = fmt(new Date(now.getTime() - (TREND_DAYS - 1) * 24 * 60 * 60 * 1000))

  const revenue = (async () => {
    // The prior window is empty (a single day, end exclusive): only the daily trend is wanted
    const { data, error } = await supabase.rpc('get_dashboard_sales_summary', {
      p_client_id: clientId,
      p_current_from: from,
      p_current_to: to,
      p_prior_from: from,
      p_prior_to: from,
    })
    if (error) throw error
    return ((data || {}) as { revenue_trend?: { date: string; value: number }[] }).revenue_trend || []
  })()

  const wishlists = (async () => {
    const history: WishlistMovement[] = []
    for (let page = 0; page < 50; page++) {
      const { data, error } = await supabase
        .from('steam_wishlists')
        .select('game_id, date, additions, deletions, purchases_and_activations, gifts, total_wishlists')
        .eq('client_id', clientId)
        .lte('date', to)
        .order('date', { ascending: false })
        .order('game_id', { ascending: true })
        .range(page * 1000, page * 1000 + 999)
      if (error) throw error
      history.push(...(data || []))
      if (!data || data.length < 1000) break
    }
    const outstanding = outstandingWishlists(history)
    return {
      has_data: history.length > 0,
      total: outstanding.total,
      total_is_calculated: outstanding.calculated,
      series: history.length > 0 ? wishlistSeries(history, from, to) : []
    }
  })()

  const [revenueResult, wishlistResult] = await Promise.allSettled([revenue, wishlists])
  const failed = (r: PromiseSettledResult<unknown>) =>
    r.status === 'rejected' ? (r.reason instanceof Error ? r.reason.message : 'Unknown error') : null

  return NextResponse.json({
    from,
    to,
    revenue: revenueResult.status === 'fulfilled' ? revenueResult.value : [],
    revenue_error: failed(revenueResult),
    wishlists: wishlistResult.status === 'fulfilled' ? wishlistResult.value : { has_data: false, total: 0, total_is_calculated: false, series: [] },
    wishlists_error: failed(wishlistResult),
  })
}
