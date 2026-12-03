/**
 * Finds which client owns a record, so a client restricted account can only
 * name records belonging to its own clients.
 *
 * Edge safe: only uses the REST function it is given.
 */
export interface RecordSource {
  table: string
  /** Column the request value is matched on. Default `id`. */
  key?: 'id' | 'token'
  /** Columns that lead to the owner. Every one that is set is checked. */
  via: ('id' | 'client_id' | 'game_id' | 'product_id')[]
}

const from = (table: string, ...via: RecordSource['via']): RecordSource => ({ table, via })

export const RECORDS = {
  client: from('clients', 'id'),
  game: from('games', 'client_id'),
  product: from('products', 'game_id'),
  sync_job: from('sync_jobs', 'client_id'),
  product_mapping: from('api_product_mappings', 'client_id'),
  chart_annotation: from('chart_annotations', 'client_id'),
  planning_item: from('planning_items', 'client_id'),
  wishlist: from('steam_wishlists', 'client_id', 'game_id'),
  bundle: from('steam_bundles', 'client_id', 'game_id'),
  share_token: { table: 'report_share_tokens', key: 'token', via: ['client_id', 'game_id'] } as RecordSource,
  attribution: from('campaign_attributions', 'client_id', 'game_id'),
  campaign: from('coverage_campaigns', 'client_id'),
  competitor_game: from('competitor_games', 'client_id'),
  sale: from('sales', 'product_id'),
  coverage_item: from('coverage_items', 'client_id', 'game_id'),
  coverage_keyword: from('coverage_keywords', 'client_id', 'game_id'),
  coverage_source: from('coverage_sources', 'game_id'),
  creator: from('creator_watch', 'client_id', 'game_id'),
  webhook: from('discord_webhooks', 'client_id', 'game_id'),
  pr_annotation: from('pr_annotations', 'client_id', 'game_id'),
  pr_insight: from('pr_insights', 'client_id', 'game_id'),
  digest_config: from('coverage_digest_config', 'client_id'),
  correlation: from('correlation_candidates', 'client_id', 'game_id'),
} satisfies Record<string, RecordSource>

export type RecordKind = keyof typeof RECORDS

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[A-Za-z0-9_-]{6,200}$/
const BATCH = 100
/** More records than this in one request is not something the app does. */
export const MAX_RECORDS = 1000

export type Rest = <T>(path: string) => Promise<T>

/**
 * The clients that own the given records, or null when any of them cannot be
 * traced to a client (unknown id, malformed id, or a record with no owner).
 */
export async function ownersOf(
  rest: Rest,
  wanted: Map<RecordKind, Set<string>>
): Promise<Set<string> | null> {
  const total = Array.from(wanted.values()).reduce((sum, ids) => sum + ids.size, 0)
  if (total > MAX_RECORDS) return null

  const clients = new Set<string>()
  // Resolve outer records first: they can add games and products to look up
  const queue = new Map<RecordKind, Set<string>>()
  wanted.forEach((ids, kind) => queue.set(kind, new Set(ids)))
  const order: RecordKind[] = [
    ...(Object.keys(RECORDS) as RecordKind[]).filter((k) => k !== 'product' && k !== 'game' && k !== 'client'),
    'product',
    'game',
    'client',
  ]

  for (const kind of order) {
    const ids = Array.from(queue.get(kind) ?? [])
    if (ids.length === 0) continue
    const source: RecordSource = RECORDS[kind]
    const key = source.key ?? 'id'
    const shape = key === 'token' ? TOKEN : UUID
    if (!ids.every((id) => shape.test(id))) return null

    // A client id is its own owner, and an unknown one simply is not allowed
    if (kind === 'client') {
      ids.forEach((id) => clients.add(id))
      continue
    }

    const columns = Array.from(new Set<string>([key, ...source.via])).join(',')
    for (let i = 0; i < ids.length; i += BATCH) {
      const batch = ids.slice(i, i + BATCH)
      const rows = await rest<Record<string, string | null>[]>(
        `${source.table}?${key}=in.(${batch.join(',')})&select=${columns}`
      )
      const found = new Set(rows.map((row) => String(row[key]).toLowerCase()))
      if (!batch.every((id) => found.has(id.toLowerCase()))) return null

      for (const row of rows) {
        let owned = false
        for (const column of source.via) {
          const value = row[column]
          if (!value) continue
          owned = true
          const next: RecordKind = column === 'game_id' ? 'game' : column === 'product_id' ? 'product' : 'client'
          if (!queue.has(next)) queue.set(next, new Set())
          queue.get(next)!.add(value)
        }
        if (!owned) return null
      }
    }
  }
  return clients
}
