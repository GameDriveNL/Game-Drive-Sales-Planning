// Games still being scanned although PR tracking is off, so someone can decide
// whether to keep or stop. "Keep" asks again after REASK_DAYS.
import { NextResponse } from 'next/server'
import { getAllowedClientIds, requireFeature } from '@/lib/api-auth'
import { serverSupabase as supabase } from '@/lib/supabase'
import { stopScanning } from '@/lib/pr-switched-off'

export const dynamic = 'force-dynamic'

const REASK_DAYS = 60

export async function GET() {
  const caller = await requireFeature('pr_coverage', 'view')
  if (caller instanceof NextResponse) return caller
  const allowed = await getAllowedClientIds(caller)

  let query = supabase
    .from('games')
    .select('id, name, pr_coverage_until, pr_scan_reviewed_at, client:clients(name)')
    .eq('pr_tracking_enabled', false)
    .order('name')
  if (allowed) query = query.in('client_id', allowed)

  const [games, sources] = await Promise.all([
    query,
    supabase.from('coverage_sources').select('game_id').eq('is_active', true).not('game_id', 'is', null),
  ])
  const error = games.error || sources.error
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const scanned = new Set((sources.data || []).map(s => s.game_id))
  const askAgainBefore = Date.now() - REASK_DAYS * 24 * 60 * 60 * 1000
  const today = new Date().toISOString().split('T')[0]

  const pending = (games.data || [])
    .filter(g => scanned.has(g.id))
    .filter(g => !g.pr_scan_reviewed_at || new Date(g.pr_scan_reviewed_at).getTime() < askAgainBefore)
    .map(g => ({
      id: g.id,
      name: g.name,
      client: (g.client as unknown as { name: string } | null)?.name || '',
      ended: g.pr_coverage_until && g.pr_coverage_until < today ? g.pr_coverage_until : null,
    }))

  return NextResponse.json({ games: pending, reask_days: REASK_DAYS })
}

export async function POST(request: Request) {
  const caller = await requireFeature('pr_coverage', 'edit')
  if (caller instanceof NextResponse) return caller

  const { game_id, action } = await request.json()
  if (!game_id || (action !== 'keep' && action !== 'stop')) {
    return NextResponse.json({ error: 'game_id and action (keep or stop) are required' }, { status: 400 })
  }

  if (action === 'stop') {
    const stopError = await stopScanning(supabase, [game_id])
    if (stopError) return NextResponse.json({ error: stopError.message }, { status: 500 })
  }

  const { error } = await supabase
    .from('games')
    .update({ pr_scan_reviewed_at: new Date().toISOString() })
    .eq('id', game_id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ success: true })
}
