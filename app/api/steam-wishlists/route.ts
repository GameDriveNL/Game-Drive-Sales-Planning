import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { parseWishlistCsv } from '@/lib/wishlist-csv'
import { outstandingWishlists, type WishlistMovement } from '@/lib/wishlist-summary'

function getSupabase() {
  return getServerSupabase()
}

// GET /api/steam-wishlists?game_id=xxx&date_from=&date_to=
export async function GET(request: NextRequest) {
  const supabase = getSupabase()
  const { searchParams } = new URL(request.url)
  const gameId = searchParams.get('game_id')
  const clientId = searchParams.get('client_id')
  const dateFrom = searchParams.get('date_from')
  const dateTo = searchParams.get('date_to')

  try {
    let query = supabase
      .from('steam_wishlists')
      .select('*, game:games(id, name)')
      .order('date', { ascending: false })

    if (gameId) query = query.eq('game_id', gameId)
    if (clientId) query = query.eq('client_id', clientId)
    if (dateFrom) query = query.gte('date', dateFrom)
    if (dateTo) query = query.lte('date', dateTo)

    const { data, error } = await query.limit(1000)
    if (error) throw error

    // Compute summary
    const rows = data || []

    // Outstanding wishlists need the whole history, not only the 1000 rows
    // listed above or the chosen date range's start
    const history: WishlistMovement[] = []
    for (let page = 0; page < 50; page++) {
      let all = supabase
        .from('steam_wishlists')
        .select('game_id, date, additions, deletions, purchases_and_activations, gifts, total_wishlists')
        .order('date', { ascending: false })
        .order('game_id', { ascending: true })
        .range(page * 1000, page * 1000 + 999)
      if (gameId) all = all.eq('game_id', gameId)
      if (clientId) all = all.eq('client_id', clientId)
      if (dateTo) all = all.lte('date', dateTo)
      const { data: batch, error: batchError } = await all
      if (batchError) throw batchError
      history.push(...(batch || []))
      if (!batch || batch.length < 1000) break
    }
    const outstanding = outstandingWishlists(history)

    const summary = {
      total_wishlists: outstanding.total,
      total_is_calculated: outstanding.calculated,
      calculated_since: outstanding.since,
      total_rows: rows.length,
      date_range: rows.length > 0 ? { from: rows[rows.length - 1].date, to: rows[0].date } : null,
      total_additions: rows.reduce((sum, r) => sum + (r.additions || 0), 0),
      total_deletions: rows.reduce((sum, r) => sum + (r.deletions || 0), 0),
      total_purchases: rows.reduce((sum, r) => sum + (r.purchases_and_activations || 0), 0),
    }

    return NextResponse.json({ data: rows, summary })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

// POST /api/steam-wishlists — Single or bulk upsert (manual or CSV import)
export async function POST(request: NextRequest) {
  const supabase = getSupabase()

  try {
    const contentType = request.headers.get('content-type') || ''

    // Handle CSV upload
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData()
      const file = formData.get('file') as File
      const gameId = formData.get('game_id') as string
      const clientId = formData.get('client_id') as string

      if (!file || !gameId || !clientId) {
        return NextResponse.json({ error: 'file, game_id, and client_id are required' }, { status: 400 })
      }

      const parsed = parseWishlistCsv(await file.text())
      if (parsed.error) {
        return NextResponse.json({ error: parsed.error }, { status: 400 })
      }
      if (parsed.rows.length === 0) {
        return NextResponse.json({ error: 'No valid rows found in CSV' }, { status: 400 })
      }

      const rows = parsed.rows.map(row => ({
        ...row,
        game_id: gameId,
        client_id: clientId,
        source: 'csv_import',
      }))

      const { error } = await supabase
        .from('steam_wishlists')
        .upsert(rows, { onConflict: 'game_id,date' })

      if (error) throw error

      return NextResponse.json({ imported: rows.length })
    }

    // JSON body — single or bulk
    const body = await request.json()
    const items = Array.isArray(body) ? body : [body]

    for (const item of items) {
      if (!item.game_id || !item.client_id || !item.date) {
        return NextResponse.json({ error: 'game_id, client_id, and date are required' }, { status: 400 })
      }
    }

    const { data, error } = await supabase
      .from('steam_wishlists')
      .upsert(items.map(item => ({
        ...item,
        source: item.source || 'manual',
      })), { onConflict: 'game_id,date' })
      .select()

    if (error) throw error

    return NextResponse.json(data)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

// DELETE /api/steam-wishlists?id=xxx
export async function DELETE(request: NextRequest) {
  const supabase = getSupabase()
  const { searchParams } = new URL(request.url)
  const id = searchParams.get('id')

  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 })
  }

  const { error } = await supabase.from('steam_wishlists').delete().eq('id', id)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
