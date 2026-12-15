/**
 * Sales, platform sale events and chart annotations that belong in a campaign
 * on the Planning page.
 *
 * Worked out on every read rather than copied into the campaign, so a sale
 * added, moved, denied or deleted later is reflected, as is a change to the
 * campaign's own dates or game. The campaign only stores what was removed.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type PlanningLinkKind = 'sale' | 'event' | 'note'

export interface PlanningLink {
  /** `<kind>:<uuid>`, also the value stored in planning_items.excluded_links */
  key: string
  kind: PlanningLinkKind
  label: string
  detail: string
  start_date: string
  end_date: string
  removed: boolean
}

interface Campaign {
  start_date: string
  end_date: string | null
  game_id?: string | null
  excluded_links?: string[] | null
}

export const LINK_KEY = /^(sale|event|note):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const PAGE = 1000

type PageResult = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>

/** Reads every row of a query, past the 1000 row response cap. */
async function all<T>(page: (from: number, to: number) => PageResult): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    rows.push(...((data || []) as T[]))
    if (!data || data.length < PAGE) return rows
  }
}

interface ProductRow {
  id: string
  game_id: string
  product_platforms: { platform_id: string }[] | null
}

interface SaleRow {
  id: string
  product_id: string
  platform_id: string
  start_date: string
  end_date: string
  sale_name: string | null
  discount_percentage: number | string | null
  status: string | null
  submission_status?: string | null
  product: { name: string; game_id: string }
  platform: { name: string } | null
}

interface EventRow {
  id: string
  platform_id: string
  name: string
  start_date: string
  end_date: string
  platform: { name: string } | null
}

interface NoteRow {
  id: string
  game_id: string | null
  event_date: string
  title: string
}

/** Returns the campaigns with a `linked` list added to each. */
export async function withLinks<T extends Campaign>(
  supabase: SupabaseClient,
  clientId: string,
  campaigns: T[]
): Promise<(T & { linked: PlanningLink[] })[]> {
  if (campaigns.length === 0) return []

  const endOf = (c: Campaign) => c.end_date || c.start_date
  const from = campaigns.reduce((min, c) => (c.start_date < min ? c.start_date : min), campaigns[0].start_date)
  const to = campaigns.reduce((max, c) => (endOf(c) > max ? endOf(c) : max), endOf(campaigns[0]))

  const [products, allSales, events, notes] = await Promise.all([
    all<ProductRow>((a, b) => supabase
      .from('products')
      .select('id, game_id, product_platforms(platform_id), game:games!inner(client_id)')
      .eq('game.client_id', clientId)
      .order('id')
      .range(a, b)),
    // Not limited by date: the platforms of all sales are needed below
    all<SaleRow>((a, b) => supabase
      .from('sales')
      .select('*, product:products!inner(name, game_id, game:games!inner(client_id)), platform:platforms(name)')
      .eq('product.game.client_id', clientId)
      .order('id')
      .range(a, b)),
    all<EventRow>((a, b) => supabase
      .from('platform_events')
      .select('id, platform_id, name, start_date, end_date, platform:platforms(name)')
      .lte('start_date', to)
      .gte('end_date', from)
      .order('id')
      .range(a, b)),
    all<NoteRow>((a, b) => supabase
      .from('chart_annotations')
      .select('id, game_id, event_date, title')
      .eq('client_id', clientId)
      .gte('event_date', from)
      .lte('event_date', to)
      .order('id')
      .range(a, b)),
  ])

  const sales = allSales.filter(s => s.submission_status !== 'rejected' && s.status !== 'rejected')

  return campaigns.map(campaign => {
    const start = campaign.start_date
    const end = endOf(campaign)
    const gameId = campaign.game_id || null
    const excluded = new Set(campaign.excluded_links || [])
    const overlaps = (s: string, e: string) => s <= end && e >= start

    // A platform event counts when one of the products is on that platform:
    // the product's platform list if it has one, otherwise where it has sales.
    const platforms = new Set<string>()
    for (const product of products) {
      if (gameId && product.game_id !== gameId) continue
      const listed = product.product_platforms || []
      if (listed.length > 0) listed.forEach(pp => platforms.add(pp.platform_id))
      else sales.forEach(s => { if (s.product_id === product.id) platforms.add(s.platform_id) })
    }

    const linked: Omit<PlanningLink, 'removed'>[] = []
    for (const s of sales) {
      if (gameId && s.product.game_id !== gameId) continue
      if (!overlaps(s.start_date, s.end_date)) continue
      const discount = s.discount_percentage === null ? NaN : Number(s.discount_percentage)
      linked.push({
        key: `sale:${s.id}`,
        kind: 'sale',
        label: s.sale_name || `${s.product.name} sale`,
        detail: [s.product.name, s.platform?.name, discount > 0 ? `${discount}% off` : null].filter(Boolean).join(', '),
        start_date: s.start_date,
        end_date: s.end_date,
      })
    }
    for (const e of events) {
      if (!platforms.has(e.platform_id) || !overlaps(e.start_date, e.end_date)) continue
      linked.push({
        key: `event:${e.id}`,
        kind: 'event',
        label: e.name,
        detail: e.platform?.name || '',
        start_date: e.start_date,
        end_date: e.end_date,
      })
    }
    for (const n of notes) {
      // A note without a game applies to all of the client's games
      if (gameId && n.game_id && n.game_id !== gameId) continue
      if (!overlaps(n.event_date, n.event_date)) continue
      linked.push({
        key: `note:${n.id}`,
        kind: 'note',
        label: n.title,
        detail: 'Chart annotation',
        start_date: n.event_date,
        end_date: n.event_date,
      })
    }

    linked.sort((x, y) => x.start_date.localeCompare(y.start_date) || x.label.localeCompare(y.label))
    return { ...campaign, linked: linked.map(l => ({ ...l, removed: excluded.has(l.key) })) }
  })
}
