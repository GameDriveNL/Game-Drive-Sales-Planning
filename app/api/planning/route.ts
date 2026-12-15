import { NextRequest, NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { withLinks, LINK_KEY } from '@/lib/planning-links'

export const dynamic = 'force-dynamic'

async function gameBelongsTo(gameId: unknown, clientId: string) {
  const { data } = await getServerSupabase().from('games').select('client_id').eq('id', String(gameId)).single()
  return !!data && data.client_id === clientId
}

export async function GET(request: NextRequest) {
  const supabase = getServerSupabase()
  const { searchParams } = new URL(request.url)
  const clientId = searchParams.get('client_id')
  const year = parseInt(searchParams.get('year') || String(new Date().getFullYear()))

  if (!clientId) {
    return NextResponse.json({ error: 'client_id is required' }, { status: 400 })
  }

  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`

  const { data, error } = await supabase
    .from('planning_items')
    .select('*')
    .eq('client_id', clientId)
    .lte('start_date', yearEnd)
    .gte('end_date', yearStart)
    .order('category')
    .order('start_date')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  try {
    return NextResponse.json(await withLinks(supabase, clientId, data || []))
  } catch (err) {
    // The campaigns themselves still load; the page says the rest could not
    console.error('planning links failed:', err)
    return NextResponse.json((data || []).map(item => ({ ...item, linked: null })))
  }
}

export async function POST(request: NextRequest) {
  const supabase = getServerSupabase()
  const body = await request.json()
  const { client_id, game_id, title, category, start_date, end_date, color, notes } = body

  if (!client_id || !title || !start_date) {
    return NextResponse.json({ error: 'client_id, title, and start_date are required' }, { status: 400 })
  }
  if (game_id && !(await gameBelongsTo(game_id, client_id))) {
    return NextResponse.json({ error: 'That game does not belong to this client' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('planning_items')
    .insert({ client_id, game_id: game_id || null, title: title.trim(), category: category || 'general', start_date, end_date: end_date || start_date, color: color || null, notes: notes?.trim() || null })
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

/** Removes an automatic entry from a campaign, or puts it back. The sale or event itself is untouched. */
async function setLinkRemoved(id: string, key: unknown, removed: boolean) {
  if (typeof key !== 'string' || !LINK_KEY.test(key)) {
    return NextResponse.json({ error: 'Unknown entry' }, { status: 400 })
  }
  const supabase = getServerSupabase()
  // Retried when another removal landed between the read and the write
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: row, error: readError } = await supabase
      .from('planning_items')
      .select('excluded_links')
      .eq('id', id)
      .single()
    if (readError) return NextResponse.json({ error: readError.message }, { status: 500 })

    const current: string[] = row.excluded_links || []
    if (current.includes(key) === removed) return NextResponse.json({ success: true })
    const next = removed ? [...current, key] : current.filter(k => k !== key)

    const { data: saved, error } = await supabase
      .from('planning_items')
      .update({ excluded_links: next, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('excluded_links', `{${current.join(',')}}`)
      .select('id')
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (saved && saved.length > 0) return NextResponse.json({ success: true })
  }
  return NextResponse.json({ error: 'The campaign was being changed at the same time. Please try again.' }, { status: 409 })
}

export async function PUT(request: NextRequest) {
  const supabase = getServerSupabase()
  const body = await request.json()
  const { id, game_id, title, category, start_date, end_date, color, notes, remove_link, restore_link } = body

  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

  if (remove_link !== undefined) return setLinkRemoved(id, remove_link, true)
  if (restore_link !== undefined) return setLinkRemoved(id, restore_link, false)

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (game_id !== undefined) {
    if (game_id) {
      const { data: item } = await supabase.from('planning_items').select('client_id').eq('id', id).single()
      if (!item || !(await gameBelongsTo(game_id, item.client_id))) {
        return NextResponse.json({ error: 'That game does not belong to this client' }, { status: 400 })
      }
    }
    update.game_id = game_id || null
  }
  if (title !== undefined) update.title = title.trim()
  if (category !== undefined) update.category = category
  if (start_date !== undefined) update.start_date = start_date
  if (end_date !== undefined) update.end_date = end_date || start_date
  if (color !== undefined) update.color = color || null
  if (notes !== undefined) update.notes = notes?.trim() || null

  const { data, error } = await supabase
    .from('planning_items')
    .update(update)
    .eq('id', id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

export async function DELETE(request: NextRequest) {
  const supabase = getServerSupabase()
  const { searchParams } = new URL(request.url)
  const id = searchParams.get('id')

  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

  const { error } = await supabase.from('planning_items').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
