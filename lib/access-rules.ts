/**
 * What an account limited to certain clients (no all_clients) must send to
 * each route that handles client data. A route and method without a rule here
 * is refused for those accounts.
 *
 * A rule must match what the handler really reads: a field the handler ignores
 * must never be able to stand in for the one it filters by. Check the handler
 * before adding or loosening a rule.
 *
 * `client_id` and `game_id` values are always checked, wherever they appear.
 *
 * Edge safe: no Node APIs.
 */
import { readRequestFields, type Entries } from '@/lib/request-ids'
import { ownersOf, type RecordKind, type Rest } from '@/lib/access-records'

export interface ClientRule {
  /**
   * Fields the handler scopes by. Each entry must have a value; an inner list
   * means any one of them. Looked for in the query on GET and DELETE, and in
   * every top level body object on POST and PUT, unless prefixed `body:`.
   */
  need: (string | string[])[]
  /** Fields holding record ids. A key ending in [] must be a list. */
  records?: Record<string, RecordKind>
  /** Other id fields that name nothing owned by a client. */
  plain?: string[]
  /** Body fields holding free form data, where other ids may appear. */
  free?: string[]
  /** A write may not leave all of these empty. */
  keepOwner?: string[]
  /** A bulk write that only names records may span several of the user's clients. */
  manyClients?: boolean
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'

const BY_CLIENT: ClientRule = { need: ['client_id'] }
const BY_GAME_OR_CLIENT: ClientRule = { need: [['game_id', 'client_id']] }
const byId = (kind: RecordKind, extra: Partial<ClientRule> = {}): ClientRule => ({
  ...extra,
  need: ['id'],
  records: { id: kind, ...extra.records },
})

const PRODUCT_FIELDS = ['steam_product_id', 'platform_ids']
const PREDICT: ClientRule = {
  need: ['client_id', 'product_id'],
  records: { product_id: 'product' },
  plain: ['platform_id', 'sale_id'],
}
const IMPORT_ROWS: ClientRule = { need: ['game_id', 'client_id'], plain: ['bundle_id'] }

export const CLIENT_RULES: Record<string, Partial<Record<Method, ClientRule>>> = {
  // Creating and deleting clients is not for client limited accounts
  'clients': { PUT: byId('client', { plain: ['steam_partner_id'] }) },
  'games': {
    POST: { need: ['client_id'], plain: ['steam_app_id'] },
    PUT: byId('game', { plain: ['steam_app_id'], keepOwner: ['client_id'] }),
    DELETE: byId('game'),
  },
  'products': {
    GET: { need: ['game_id'] },
    POST: { need: ['game_id'], plain: PRODUCT_FIELDS },
    PUT: byId('product', { plain: PRODUCT_FIELDS }),
    DELETE: byId('product'),
  },

  // Syncs. A direct Steam sync routes rows to other clients, so it has no rule
  'steam-sync': { GET: BY_CLIENT },
  'steam-sync/trigger': { POST: BY_CLIENT },
  'steam-sync/status': { GET: { need: [['job_id', 'client_id']], records: { job_id: 'sync_job' } } },
  'steam-sync/auto-sync': { GET: BY_CLIENT, POST: BY_CLIENT },
  'steam-sync/backfill-activations': { POST: BY_CLIENT },
  'playstation-sync': { GET: BY_CLIENT, POST: { need: ['client_id'], plain: ['dataset_id'] } },
  'playstation-sync/auto-sync': { GET: BY_CLIENT, POST: BY_CLIENT },

  'product-matching': { GET: BY_CLIENT },
  'product-matching/backfill': { POST: BY_CLIENT },
  'product-matching/confirm': {
    POST: { need: ['mapping_id', 'product_id'], records: { mapping_id: 'product_mapping', product_id: 'product' } },
  },
  'product-matching/ignore': { POST: { need: ['mapping_id'], records: { mapping_id: 'product_mapping' } } },
  'product-matching/create': {
    POST: {
      need: ['mapping_id', 'client_id'],
      records: { mapping_id: 'product_mapping' },
      plain: ['steam_app_id', ...PRODUCT_FIELDS],
    },
  },

  // Sales and analytics
  'planning': { GET: BY_CLIENT, POST: BY_CLIENT, PUT: byId('planning_item'), DELETE: byId('planning_item') },
  'sales/validate': {
    POST: { need: ['productId'], records: { productId: 'product', excludeSaleId: 'sale' }, plain: ['platformId'] },
  },
  'sales/predict': { POST: PREDICT },
  'sales/predict-batch': { POST: PREDICT },
  'dashboard': { GET: BY_CLIENT },
  'forecast': { GET: BY_CLIENT },
  'reports': { GET: BY_CLIENT, POST: { need: ['client_id'], free: ['custom_fields'] } },
  'reports/share': {
    GET: { need: ['token'], records: { token: 'share_token' } },
    POST: { need: ['client_id'], free: ['sections'] },
  },
  'reports/data-table': { GET: BY_CLIENT },
  'steam-wishlists': { GET: BY_GAME_OR_CLIENT, POST: IMPORT_ROWS, DELETE: byId('wishlist') },
  'steam-bundles': { GET: BY_GAME_OR_CLIENT, POST: IMPORT_ROWS, DELETE: byId('bundle') },
  'annotations': { GET: BY_CLIENT, POST: BY_CLIENT, DELETE: byId('chart_annotation') },
  'retail-regions': { GET: BY_CLIENT, POST: BY_CLIENT },

  // PR coverage
  'campaign-attributions': {
    GET: BY_GAME_OR_CLIENT,
    POST: { need: [['game_id', 'client_id']], records: { campaign_id: 'campaign' } },
    DELETE: byId('attribution'),
  },
  'competitor-games': {
    GET: { need: [['client_id', 'own_game_id']], records: { own_game_id: 'game' } },
    POST: { need: ['client_id'], records: { own_game_id: 'game' } },
    PUT: byId('competitor_game', { records: { own_game_id: 'game' } }),
    DELETE: byId('competitor_game'),
  },
  'competitor-scan': {
    POST: { need: ['competitor_game_id'], records: { competitor_game_id: 'competitor_game' } },
  },
  'correlation-candidates': {
    GET: BY_GAME_OR_CLIENT,
    PUT: byId('correlation', { records: { coverage_item_id: 'coverage_item' }, free: ['annotation_data'] }),
  },
  'coverage-items': {
    GET: { ...BY_GAME_OR_CLIENT, records: { campaign_id: 'campaign' }, plain: ['outlet_id'] },
    POST: {
      need: [['game_id', 'client_id']],
      records: { campaign_id: 'campaign' },
      plain: ['outlet_id'],
      free: ['source_metadata', 'quotes'],
    },
    PUT: {
      need: [['id', 'bulk_ids']],
      records: { id: 'coverage_item', 'bulk_ids[]': 'coverage_item', campaign_id: 'campaign' },
      plain: ['outlet_id'],
      free: ['quotes'],
      keepOwner: ['client_id'],
      manyClients: true,
    },
    DELETE: {
      need: [['id', 'body:bulk_ids']],
      records: { id: 'coverage_item', 'bulk_ids[]': 'coverage_item' },
      manyClients: true,
    },
  },
  'coverage-export': { GET: { ...BY_GAME_OR_CLIENT, records: { campaign_id: 'campaign' } } },
  'coverage-timeline': { GET: BY_GAME_OR_CLIENT },
  'coverage/scan-review': { POST: { need: ['game_id'] } },
  'coverage/reception': { GET: BY_CLIENT },
  // Without a list of items it enriches every client's
  'coverage-enrich': {
    POST: { need: ['item_ids'], records: { 'item_ids[]': 'coverage_item' }, manyClients: true },
  },
  'coverage-digest': { GET: BY_CLIENT, POST: BY_CLIENT, DELETE: byId('digest_config') },
  'coverage-keywords': {
    GET: BY_GAME_OR_CLIENT,
    POST: { need: ['client_id', 'game_id'] },
    PUT: byId('coverage_keyword'),
    DELETE: byId('coverage_keyword'),
  },
  // Sources belong to a game; a source without one applies to everybody
  'coverage-sources': {
    GET: { need: ['game_id'], plain: ['outlet_id'] },
    POST: { need: ['game_id'], plain: ['outlet_id'], free: ['config'] },
    PUT: byId('coverage_source', { plain: ['outlet_id'], free: ['config'], keepOwner: ['game_id'] }),
    DELETE: byId('coverage_source'),
  },
  'creator-watch': {
    GET: BY_GAME_OR_CLIENT,
    POST: { need: [['game_id', 'client_id']] },
    PUT: byId('creator', { keepOwner: ['client_id', 'game_id'] }),
    DELETE: byId('creator'),
  },
  'coverage-health/creator-watch': {
    POST: { need: [['creator_id', 'game_id']], records: { creator_id: 'creator' } },
  },
  'discord-webhooks': {
    GET: BY_CLIENT,
    POST: { need: ['client_id'], records: { id: 'webhook' } },
    DELETE: byId('webhook'),
  },
  'pr-annotations': {
    GET: BY_GAME_OR_CLIENT,
    POST: { need: [['game_id', 'client_id']] },
    PUT: byId('pr_annotation', { keepOwner: ['client_id', 'game_id'] }),
    DELETE: {
      need: [['id', 'body:bulk_ids']],
      records: { id: 'pr_annotation', 'bulk_ids[]': 'pr_annotation' },
      manyClients: true,
    },
  },
  'pr-insights': {
    GET: BY_GAME_OR_CLIENT,
    PUT: byId('pr_insight'),
    POST: { need: ['client_id', 'game_id'] },
  },
  // The RSS scan can file items under other clients, so it has no rule
  'tavily-scan': { POST: { need: ['source_id'], records: { source_id: 'coverage_source' } } },
  'sullygnome-import': { POST: { need: ['client_id', 'game_id'], records: { source_id: 'coverage_source' } } },
}

const FIXED: Record<string, RecordKind> = {
  client_id: 'client',
  clientId: 'client',
  'client_ids[]': 'client',
  game_id: 'game',
  gameId: 'game',
  'game_ids[]': 'game',
}

const isIdField = (key: string) => /^ids?$|_ids?$|[a-z]Ids?$/.test(key) || key === 'token'
const isBlank = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)

export type Verdict =
  | { ok: true }
  | { ok: false; status: number; code: string; error: string }

const refuse = (code: string, error: string, status = 403): Verdict => ({ ok: false, status, code, error })

/** Whether a client limited user holding `allowed` may send this request. */
export async function checkClientRequest(
  request: Parameters<typeof readRequestFields>[0],
  path: string,
  allowed: Set<string>,
  rest: Rest
): Promise<Verdict> {
  const rawMethod = request.method.toUpperCase()
  const method = (rawMethod === 'HEAD' || rawMethod === 'OPTIONS' ? 'GET' : rawMethod) as Method
  const rule = CLIENT_RULES[path.replace(/^\/api\//, '').replace(/\/+$/, '')]?.[method]
  if (!rule) return refuse('client_restricted', 'Not available for client restricted accounts')

  const sent = await readRequestFields(request)
  if ('problem' in sent) {
    return sent.problem === 'too_large'
      ? refuse('too_large', 'Request too large to check', 413)
      : refuse('unreadable', 'Request could not be checked', 400)
  }

  const wanted = new Map<RecordKind, Set<string>>()
  const want = (kind: RecordKind, id: string) => {
    if (!wanted.has(kind)) wanted.set(kind, new Set())
    wanted.get(kind)!.add(id)
  }
  const badValue = refuse('client_forbidden', 'That id cannot be checked')

  let problem: Verdict | null = null
  function visit(key: string, value: unknown, free: boolean, depth: number) {
    if (problem) return
    if (depth > 20) { problem = refuse('unreadable', 'Request could not be checked', 400); return }
    const listKind = rule!.records?.[`${key}[]`] ?? FIXED[`${key}[]`]
    const kind = rule!.records?.[key] ?? FIXED[key]
    if (listKind || kind) {
      if (isBlank(value)) return
      const values = listKind ? value : [value]
      if (!Array.isArray(values) || !values.every((v) => typeof v === 'string' && v)) { problem = badValue; return }
      values.forEach((v) => want((listKind ?? kind)!, v as string))
      return
    }
    if (isIdField(key) && !isBlank(value) && !free && !rule!.plain?.includes(key)) {
      problem = refuse('unknown_id', `This account cannot use the field "${key}" here`)
      return
    }
    if (value && typeof value === 'object') {
      const inside = free || (depth === 0 && !!rule!.free?.includes(key))
      if (Array.isArray(value)) value.forEach((item) => visit('', item, inside, depth + 1))
      else Object.entries(value).forEach(([k, v]) => visit(k, v, inside, depth + 1))
    }
  }

  // A repeated id field is read differently by different code
  for (const entries of [sent.query, ...sent.items]) {
    const seen = new Set<string>()
    for (const [key] of entries) {
      if (!isIdField(key)) continue
      if (seen.has(key)) return refuse('repeated_id', `The field "${key}" is repeated`, 400)
      seen.add(key)
    }
  }
  sent.query.forEach(([k, v]) => visit(k, v, false, 0))
  sent.items.forEach((entries) => entries.forEach(([k, v]) => visit(k, v, false, 0)))
  if (problem) return problem

  const has = (entries: Entries, name: string) => entries.some(([k, v]) => k === name && !isBlank(v))
  const readsQuery = method === 'GET' || method === 'DELETE'
  for (const requirement of rule.need) {
    const names = Array.isArray(requirement) ? requirement : [requirement]
    const inQuery = names.filter((n) => readsQuery && !n.startsWith('body:'))
    const inBody = names.filter((n) => !readsQuery || n.startsWith('body:')).map((n) => n.replace(/^body:/, ''))
    const met =
      inQuery.some((n) => has(sent.query, n)) ||
      (inBody.length > 0 && sent.items.length > 0 && sent.items.every((item) => inBody.some((n) => has(item, n))))
    if (!met) {
      return refuse('client_required', `This account must send ${names.map((n) => n.replace(/^body:/, '')).join(' or ')}`)
    }
  }

  if (rule.keepOwner) {
    const owners = rule.keepOwner
    const orphans = sent.items.some(
      (item) => item.some(([k, v]) => owners.includes(k) && isBlank(v)) && !owners.some((n) => has(item, n))
    )
    if (orphans) return refuse('client_required', 'A record cannot be left without a client')
  }

  const owned = await ownersOf(rest, wanted)
  if (!owned || !Array.from(owned).every((id) => allowed.has(id))) {
    return refuse('client_forbidden', 'You do not have access to this client')
  }
  // A write must not link one client's records to another's
  const links = [sent.query, ...sent.items].some((entries) =>
    ['id', 'client_id', 'game_id', 'campaign_id'].some((name) => has(entries, name))
  )
  if (method !== 'GET' && (!rule.manyClients || links) && owned.size > 1) {
    return refuse('client_mismatch', 'Those records belong to different clients')
  }
  return { ok: true }
}
