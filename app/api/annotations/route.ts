import { NextRequest, NextResponse } from 'next/server'
import { requireFeature, getAllowedClientIds, type Caller } from '@/lib/api-auth'
import { getServerSupabase } from '@/lib/supabase'
import { ANNOTATION_TYPES, ANNOTATION_PLATFORMS } from '@/lib/chart-annotations'
import { findSpikes, coverageFor } from '@/lib/annotation-insights'
import { isValidPlanningDate } from '@/lib/dateUtils'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/
const SELECT = 'id, client_id, game_id, event_date, annotation_type, title, notes, platform, source_name, game:games(name)'

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

async function mayUseClient(caller: Caller, clientId: string) {
  const allowed = await getAllowedClientIds(caller)
  return allowed === null || allowed.includes(clientId)
}

// GET /api/annotations?client_id=&date_from=&date_to=
export async function GET(request: NextRequest) {
  const caller = await requireFeature('analytics', 'view')
  if (caller instanceof NextResponse) return caller

  const params = request.nextUrl.searchParams
  const clientId = params.get('client_id') || ''
  if (!UUID.test(clientId)) return bad('client_id is required')
  if (!(await mayUseClient(caller, clientId))) return bad('Forbidden', 403)

  // ?spikes=1: days with unusual revenue, with the PR coverage from just before
  if (params.get('spikes')) {
    const gameId = params.get('game_id')
    if (gameId && !UUID.test(gameId)) return bad('Unknown game')
    try {
      return NextResponse.json({ data: await findSpikes(getServerSupabase(), clientId, gameId) })
    } catch (err) {
      console.error('annotations spikes failed:', err)
      return bad('Could not check for spikes', 500)
    }
  }

  // ?coverage_for=<annotation id>: PR coverage around one annotation
  const coverageId = params.get('coverage_for')
  if (coverageId) {
    if (!UUID.test(coverageId)) return bad('Unknown annotation')
    try {
      return NextResponse.json({ data: await coverageFor(getServerSupabase(), clientId, coverageId) })
    } catch (err) {
      console.error('annotations coverage failed:', err)
      return bad('Could not load the coverage', 500)
    }
  }

  let query = getServerSupabase()
    .from('chart_annotations')
    .select(SELECT)
    .eq('client_id', clientId)
    .order('event_date', { ascending: false })
    .limit(500)

  const from = params.get('date_from')
  const to = params.get('date_to')
  const real = (d: string) => DATE.test(d) && isValidPlanningDate(d)
  if ((from && !real(from)) || (to && !real(to))) return bad('Please enter a valid date')
  if (from) query = query.gte('event_date', from)
  if (to) query = query.lte('event_date', to)

  const { data, error } = await query
  if (error) {
    console.error('annotations GET failed:', error)
    return bad('Could not load annotations', 500)
  }
  return NextResponse.json({ data })
}

export async function POST(request: NextRequest) {
  const caller = await requireFeature('analytics', 'edit')
  if (caller instanceof NextResponse) return caller

  const body = await request.json().catch(() => null)
  if (!body) return bad('Invalid request')
  const clientId = String(body.client_id || '')
  const gameId = body.game_id ? String(body.game_id) : null
  const eventDate = String(body.event_date || '')
  const type = String(body.annotation_type || '')
  const title = String(body.title || '').trim()
  const notes = String(body.notes || '').trim()
  const platform = body.platform ? String(body.platform) : null
  const sourceName = String(body.source_name || '').trim() || null

  if (!UUID.test(clientId)) return bad('client_id is required')
  if (gameId && !UUID.test(gameId)) return bad('Unknown game')
  if (!DATE.test(eventDate) || !isValidPlanningDate(eventDate)) return bad('Please enter a valid date')
  if (!ANNOTATION_TYPES.some(t => t.value === type)) return bad('Unknown annotation type')
  if (!title || title.length > 120) return bad('A title of up to 120 characters is required')
  if (notes.length > 1000) return bad('Notes can be up to 1000 characters')
  if (platform && !(ANNOTATION_PLATFORMS as readonly string[]).includes(platform)) return bad('Unknown platform')
  if (sourceName && sourceName.length > 120) return bad('The influencer or outlet name can be up to 120 characters')
  if (!(await mayUseClient(caller, clientId))) return bad('Forbidden', 403)

  const supabase = getServerSupabase()
  if (gameId) {
    const { data: game } = await supabase.from('games').select('client_id').eq('id', gameId).single()
    if (!game || game.client_id !== clientId) return bad('That game does not belong to this client')
  }

  const { data, error } = await supabase
    .from('chart_annotations')
    .insert([{ client_id: clientId, game_id: gameId, event_date: eventDate, annotation_type: type, title, notes: notes || null, platform, source_name: sourceName, created_by: caller.userId }])
    .select(SELECT)
    .single()
  if (error) {
    console.error('annotations POST failed:', error)
    return bad('Could not save the annotation', 500)
  }
  return NextResponse.json(data, { status: 201 })
}

// DELETE /api/annotations?id=&client_id=
export async function DELETE(request: NextRequest) {
  const caller = await requireFeature('analytics', 'edit')
  if (caller instanceof NextResponse) return caller

  const id = request.nextUrl.searchParams.get('id') || ''
  const clientId = request.nextUrl.searchParams.get('client_id') || ''
  if (!UUID.test(id) || !UUID.test(clientId)) return bad('id and client_id are required')
  if (!(await mayUseClient(caller, clientId))) return bad('Forbidden', 403)

  // Both must match, so one client's id cannot be used to delete another's note
  const { error } = await getServerSupabase()
    .from('chart_annotations')
    .delete()
    .eq('id', id)
    .eq('client_id', clientId)
  if (error) {
    console.error('annotations DELETE failed:', error)
    return bad('Could not delete the annotation', 500)
  }
  return NextResponse.json({ success: true })
}
