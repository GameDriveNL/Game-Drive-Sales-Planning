import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { outstandingWishlists, wishlistSeries, type WishlistMovement } from '@/lib/wishlist-summary'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const supabase = getServerSupabase()
  const { searchParams } = new URL(request.url)
  const gameId = searchParams.get('game_id')
  const clientId = searchParams.get('client_id')

  if (!clientId) return NextResponse.json({ error: 'client_id is required' }, { status: 400 })

  // Runs alongside the wishlist reads; it is the slower of the two
  const launchRequest = gameId
    ? Promise.resolve(supabase.rpc('get_game_launch_sales', { p_client_id: clientId, p_game_id: gameId }))
    : null

  // PostgREST returns at most 1,000 rows per request, so read page by page
  const rows: WishlistMovement[] = []
  for (let from = 0; from < 100_000; from += 1000) {
    let query = supabase
      .from('steam_wishlists')
      .select('game_id, date, additions, deletions, purchases_and_activations, gifts, total_wishlists')
      .eq('client_id', clientId)
      .order('date', { ascending: true })
      .order('game_id', { ascending: true })
      .range(from, from + 999)
    if (gameId) query = query.eq('game_id', gameId)

    const { data, error } = await query
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    rows.push(...((data || []) as WishlistMovement[]))
    if (!data || data.length < 1000) break
  }

  // Steam sends daily movements and no running total, so the count is worked
  // out the same way as on the Wishlists page
  const outstanding = outstandingWishlists(rows)
  const firstDate = rows[0]?.date ?? null
  const lastDate = rows[rows.length - 1]?.date ?? null
  const series = firstDate && lastDate ? wishlistSeries(rows, firstDate, lastDate) : []

  const recent = rows.filter(r => lastDate && Date.parse(lastDate) - Date.parse(r.date) < 30 * 86400000)
  const recentDays = new Set(recent.map(r => r.date)).size
  const avgOf = (pick: (r: WishlistMovement) => number | null) =>
    recentDays > 0 ? recent.reduce((s, r) => s + (pick(r) || 0), 0) / recentDays : 0

  let launch: Record<string, unknown> = { status: 'no_game' }
  if (launchRequest) {
    const { data, error } = await launchRequest
    if (error) console.error('Forecast launch sales failed:', error.message)
    launch = error || !data ? { status: 'error' } : data
  }

  return NextResponse.json({
    wishlist_history: series,
    current_wishlists: outstanding.total,
    wishlists_calculated: outstanding.calculated,
    wishlists_since: outstanding.since,
    has_wishlist_data: rows.length > 0,
    latest_date: lastDate,
    earliest_date: firstDate,
    avg_daily_additions: Math.round(avgOf(r => r.additions) * 10) / 10,
    avg_daily_conversions: Math.round(avgOf(r => r.purchases_and_activations) * 10) / 10,
    launch,
  })
}
