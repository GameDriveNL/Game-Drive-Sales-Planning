import { NextRequest, NextResponse } from 'next/server'
import { requireFeature, getAllowedClientIds, type Caller } from '@/lib/api-auth'
import { getServerSupabase } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

async function mayUseClient(caller: Caller, clientId: string) {
  const allowed = await getAllowedClientIds(caller)
  return allowed === null || allowed.includes(clientId)
}

// GET /api/retail-regions?client_id= : the client's own names for its retail key regions
export async function GET(request: NextRequest) {
  const caller = await requireFeature('analytics', 'view')
  if (caller instanceof NextResponse) return caller

  const clientId = request.nextUrl.searchParams.get('client_id') || ''
  if (!UUID.test(clientId)) return bad('client_id is required')
  if (!(await mayUseClient(caller, clientId))) return bad('Forbidden', 403)

  const { data, error } = await getServerSupabase()
    .from('retail_region_names').select('region_key, label').eq('client_id', clientId)
  if (error) {
    console.error('retail-regions GET failed:', error)
    return bad('Could not load the region names', 500)
  }
  return NextResponse.json({ names: Object.fromEntries((data || []).map(r => [r.region_key, r.label])) })
}

// POST { client_id, region_key, label } : name a region. An empty label goes back to Steam's name.
export async function POST(request: NextRequest) {
  const caller = await requireFeature('analytics', 'edit')
  if (caller instanceof NextResponse) return caller

  const body = await request.json().catch(() => null)
  if (!body) return bad('Invalid request')
  const clientId = String(body.client_id || '')
  const key = String(body.region_key || '').trim()
  const label = String(body.label || '').trim()
  if (!UUID.test(clientId)) return bad('client_id is required')
  if (!(await mayUseClient(caller, clientId))) return bad('Forbidden', 403)
  if (!key || key.length > 80) return bad('Unknown region')
  if (label.length > 120) return bad('That name is too long')

  const table = getServerSupabase().from('retail_region_names')
  const { error } = label
    ? await table.upsert({ client_id: clientId, region_key: key, label, updated_at: new Date().toISOString() })
    : await table.delete().eq('client_id', clientId).eq('region_key', key)
  if (error) {
    console.error('retail-regions POST failed:', error)
    return bad('Could not save the name', 500)
  }
  return NextResponse.json({ ok: true })
}
