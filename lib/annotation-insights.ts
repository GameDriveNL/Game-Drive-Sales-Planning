/**
 * Server side helpers for chart annotations: finding days with unusual revenue
 * and the PR coverage that goes with a date or a named influencer or outlet.
 */
import { reachOverride } from '@/lib/coverage-metrics'
import type { SupabaseClient } from '@supabase/supabase-js'

const DAY = 86400000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const at = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)

export interface CoveragePiece {
  title: string
  url: string
  outlet: string | null
  tier: string | null
  date: string | null
  reach: number
}

export interface CoverageMatch {
  from: string
  to: string
  source_name: string | null
  total: number
  reach: number
  pieces: CoveragePiece[]
}

async function coverageBetween(
  supabase: SupabaseClient, clientId: string, gameId: string | null, from: string, to: string
): Promise<CoveragePiece[]> {
  const pieces: CoveragePiece[] = []
  for (let page = 0; page < 10; page++) {
    let q = supabase
      .from('coverage_items')
      .select('id, title, url, publish_date, source_type, source_metadata, monthly_unique_visitors, outlet:outlets(name, tier, monthly_unique_visitors)')
      .eq('client_id', clientId)
      .in('approval_status', ['auto_approved', 'manually_approved'])
      .gte('publish_date', from)
      .lte('publish_date', to)
      .order('publish_date', { ascending: true })
      .order('id', { ascending: true })
      .range(page * 1000, page * 1000 + 999)
    if (gameId) q = q.eq('game_id', gameId)
    const { data, error } = await q
    if (error) throw error
    for (const row of data || []) {
      const joined = row.outlet as unknown
      const outlet = (Array.isArray(joined) ? joined[0] : joined) as { name: string; tier: string | null; monthly_unique_visitors: number | null } | null
      pieces.push({
        title: row.title || row.url,
        url: row.url,
        outlet: outlet?.name || null,
        tier: outlet?.tier || null,
        date: row.publish_date,
        reach: reachOverride(row) ?? Number(row.monthly_unique_visitors || outlet?.monthly_unique_visitors || 0),
      })
    }
    if (!data || data.length < 1000) break
  }
  return pieces.sort((a, b) => b.reach - a.reach)
}

const simple = (text: string) => text.toLowerCase().replace(/[\s.,:;!?'"()\[\]_@|/\\-]+/g, '')

/** PR coverage from a week before to two weeks after an annotation, narrowed to its influencer or outlet if it names one */
export async function coverageFor(supabase: SupabaseClient, clientId: string, annotationId: string): Promise<CoverageMatch | null> {
  const { data: note, error } = await supabase
    .from('chart_annotations')
    .select('event_date, game_id, source_name')
    .eq('id', annotationId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error) throw error
  if (!note) return null

  const from = iso(at(note.event_date) - 7 * DAY)
  const to = iso(at(note.event_date) + 14 * DAY)
  let pieces = await coverageBetween(supabase, clientId, note.game_id, from, to)
  if (note.source_name) {
    const wanted = simple(note.source_name)
    pieces = pieces.filter(p => simple(p.outlet || '').includes(wanted) || simple(p.title).includes(wanted))
  }
  return {
    from, to,
    source_name: note.source_name,
    total: pieces.length,
    reach: pieces.reduce((s, p) => s + p.reach, 0),
    pieces: pieces.slice(0, 8),
  }
}

export interface Spike {
  date: string
  revenue: number
  typical: number
  times: number
  coverage_total: number
  coverage: CoveragePiece[]
}

/**
 * Days in the last 90 that made at least 2.5 times a normal day. Neighbouring
 * spike days count once, at their first day. Days that already have an
 * annotation within two days are left out.
 */
export async function findSpikes(supabase: SupabaseClient, clientId: string, gameId: string | null): Promise<Spike[]> {
  const to = iso(Date.now())
  const from = iso(Date.now() - 90 * DAY)
  const range = { p_client_id: clientId, p_date_from: from, p_date_to: to }

  let response
  if (gameId) {
    const { data: names, error: namesError } = await supabase.rpc('get_game_product_names', { ...range, p_game_id: gameId })
    if (namesError) throw namesError
    response = await supabase.rpc('get_sales_report_summary_for_products', { ...range, p_product_names: names || [] })
  } else {
    response = await supabase.rpc('get_sales_report_summary', range)
  }
  if (response.error) throw response.error

  const raw = (response.data as { daily_revenue?: unknown } | null)?.daily_revenue
  const entries: [string, number][] = Array.isArray(raw)
    ? (raw as Record<string, unknown>[]).map(r => [String(r.date), Number(r.value ?? r.revenue ?? 0)])
    : Object.entries((raw || {}) as Record<string, unknown>).map(([d, v]) => [d, Number(v)])
  const days = entries
    .map(([date, revenue]) => ({ date: date.slice(0, 10), revenue }))
    .filter(d => d.revenue > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
  if (days.length < 14) return []

  const sorted = days.map(d => d.revenue).sort((a, b) => a - b)
  const typical = sorted[Math.floor(sorted.length / 2)]
  const threshold = typical * 2.5

  let notesQuery = supabase.from('chart_annotations').select('event_date, game_id').eq('client_id', clientId).gte('event_date', from)
  if (gameId) notesQuery = notesQuery.or(`game_id.eq.${gameId},game_id.is.null`)
  const { data: notes, error: notesError } = await notesQuery
  if (notesError) throw notesError

  const starts: typeof days = []
  let previous = -Infinity
  for (const day of days) {
    if (day.revenue < threshold) continue
    if (at(day.date) - previous > 2 * DAY) starts.push(day)
    previous = at(day.date)
  }
  const open = starts
    .filter(d => !(notes || []).some(n => Math.abs(at(n.event_date) - at(d.date)) <= 2 * DAY))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)
  if (open.length === 0) return []

  const pieces = await coverageBetween(supabase, clientId, gameId, iso(at(from) - 7 * DAY), to)
  return open
    .map(day => {
      const near = pieces.filter(p => p.date && at(p.date) >= at(day.date) - 3 * DAY && at(p.date) <= at(day.date))
      return {
        date: day.date,
        revenue: Math.round(day.revenue),
        typical: Math.round(typical),
        times: Math.round((day.revenue / typical) * 10) / 10,
        coverage_total: near.length,
        coverage: near.slice(0, 3),
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date))
}
