import { addDays, format } from 'date-fns'
import { validateSale } from '@/lib/validation'
import { calculateCooldownEnd, normalizeToLocalDate } from '@/lib/dateUtils'
import { flagsForStatus, isDenied, stageLabel } from '@/lib/sale-stage'
import type { Sale, Platform } from '@/lib/types'
import type { Account } from '@/lib/mcp/auth'
import { bool, callRoute, checkDate, date, db, list, need, num, obj, pick, requireClient, str, ToolError, type Args, type Tool } from '@/lib/mcp/core'

const STATUSES = ['planned', 'submitted', 'confirmed', 'live', 'ended'] as const
const TYPES = ['custom', 'seasonal', 'festival', 'special']
const day = (d: Date) => format(d, 'yyyy-MM-dd')

type Row = Sale & { product?: { name: string; game: { id: string; name: string; client_id: string } }; platform?: { name: string } }

async function productClients(me: Account, productIds: string[]) {
  const ids = Array.from(new Set(productIds))
  const { data, error } = await db().from('products').select('id, name, game:games(client_id)').in('id', ids)
  if (error) throw new ToolError(error.message)
  const found = new Map((data || []).map(p => [p.id as string, (p.game as unknown as { client_id: string } | null)?.client_id ?? null]))
  for (const id of ids) {
    if (!found.has(id)) throw new ToolError(`No product with id ${id}. Use list_products to find the id.`)
    requireClient(me, found.get(id))
  }
  return found
}

async function platformById(ids: string[]) {
  const { data, error } = await db().from('platforms').select('*').in('id', Array.from(new Set(ids)))
  if (error) throw new ToolError(error.message)
  const map = new Map((data || []).map(p => [p.id as string, p as Platform]))
  for (const id of ids) if (!map.has(id)) throw new ToolError(`No platform with id ${id}. Use list_platforms to find the id.`)
  return map
}

async function salesOf(productIds: string[]): Promise<Sale[]> {
  const rows: Sale[] = []
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db().from('sales').select('*').in('product_id', Array.from(new Set(productIds))).order('id').range(from, from + 999)
    if (error) throw new ToolError(error.message)
    rows.push(...((data || []) as Sale[]))
    if (!data || data.length < 1000) break
  }
  return rows
}

type Proposed = { id?: string; product_id: string; platform_id: string; start_date: string; end_date: string; sale_type?: string; submission_status?: string | null }

/** Runs the app's own cooldown check on each proposed sale, against the calendar and against the other proposals. */
async function conflictsFor(proposed: Proposed[]) {
  const platforms = await platformById(proposed.map(p => p.platform_id))
  const changing = new Set(proposed.map(p => p.id).filter(Boolean))
  const world = (await salesOf(proposed.map(p => p.product_id))).filter(s => !changing.has(s.id))
  return proposed.map((p, i) => {
    checkDate(p.start_date, 'start_date')
    checkDate(p.end_date, 'end_date')
    if (p.end_date < p.start_date) throw new ToolError(`Sale ${i + 1}: end_date ${p.end_date} is before start_date ${p.start_date}`)
    const platform = platforms.get(p.platform_id)!
    const others = proposed.filter((_, j) => j !== i).map((o, j) => ({ ...o, id: o.id || `proposed-${j}` })) as unknown as Sale[]
    const result = validateSale(p as Parameters<typeof validateSale>[0], [...world, ...others], platform, p.id)
    const length = Math.round((Date.parse(p.end_date) - Date.parse(p.start_date)) / 86400000) + 1
    const warnings: string[] = []
    if (platform.max_sale_days && length > platform.max_sale_days) warnings.push(`${length} days is longer than the ${platform.max_sale_days} day maximum on ${platform.name}`)
    return {
      sale: i + 1,
      start_date: p.start_date,
      end_date: p.end_date,
      platform: platform.name,
      ok: result.valid,
      conflicts_with: result.conflicts.map(c => ({ id: c.id, name: c.sale_name, start_date: c.start_date, end_date: c.end_date })),
      cooldown_days: platform.cooldown_days || 0,
      next_sale_can_start: day(calculateCooldownEnd(normalizeToLocalDate(p.end_date), platform.cooldown_days || 0)),
      warnings,
    }
  })
}

const saleProps = {
  product_id: str('Product id from list_products'),
  platform_id: str('Platform id from list_platforms'),
  start_date: date('First day of the sale'),
  end_date: date('Last day of the sale'),
  discount_percentage: num('Discount in percent'),
  sale_name: str('Name of the sale, e.g. Steam Summer Sale'),
  sale_type: str('Kind of sale', { enum: TYPES }),
  status: str('Stage', { enum: STATUSES }),
  denied: bool('True if the platform turned the sale down. A denied sale blocks no dates.'),
  notes: str('Notes'),
  comment: str('Comment, or the reason a sale was denied'),
}

function toRow(args: Args) {
  const row: Args = pick(args, ['product_id', 'platform_id', 'start_date', 'end_date', 'discount_percentage', 'sale_name', 'sale_type', 'status', 'notes', 'comment'])
  if (row.status !== undefined) {
    if (!STATUSES.includes(row.status)) throw new ToolError(`status must be one of ${STATUSES.join(', ')}`)
    Object.assign(row, flagsForStatus(row.status))
  }
  if (row.sale_type !== undefined && !TYPES.includes(row.sale_type)) throw new ToolError(`sale_type must be one of ${TYPES.join(', ')}`)
  if (args.denied !== undefined) row.submission_status = args.denied ? 'rejected' : 'draft'
  return row
}

export const salesTools: Tool[] = [
  {
    name: 'list_platforms',
    title: 'List platforms and their rules',
    kind: 'read',
    description: 'Stores (Steam, PlayStation, Xbox, Nintendo, Epic and others) with their ids, cooldown days, maximum sale length, submission lead time and discount limits.',
    run: (_args, me) => callRoute(me, 'GET', 'platforms'),
  },
  {
    name: 'update_platform',
    title: 'Change a platform\'s rules',
    kind: 'write',
    needs: ['platform_settings', 'edit'],
    description: 'Changes a store\'s sale rules for everyone at Game Drive. Confirm the new value with the person first.',
    props: { platform_id: str('Platform id'), cooldown_days: num('Days required between sales'), max_sale_days: num('Longest allowed sale'), submission_lead_days: num('Days before the start a sale must be submitted'), min_discount_percent: num('Lowest allowed discount'), max_discount_percent: num('Highest allowed discount'), approval_required: bool('Store must approve sales'), special_sales_no_cooldown: bool('Seasonal and special sales skip the cooldown'), notes: str('Notes') },
    required: ['platform_id'],
    run: (args, me) => callRoute(me, 'PUT', 'platforms', { body: { id: args.platform_id, ...pick(args, ['cooldown_days', 'max_sale_days', 'submission_lead_days', 'min_discount_percent', 'max_discount_percent', 'approval_required', 'special_sales_no_cooldown', 'notes']) } }),
  },
  {
    name: 'list_platform_events',
    title: 'List store events',
    kind: 'read',
    needs: ['sales_timeline', 'view'],
    description: 'Store wide events on the calendar (seasonal sales, festivals, publisher sales) with their dates.',
    props: { start_date: date('Events from this date'), end_date: date('Events up to this date'), platform_id: str('Only this platform') },
    run: (args, me) => callRoute(me, 'GET', 'platform-events', { query: pick(args, ['start_date', 'end_date', 'platform_id']) }),
  },
  {
    name: 'save_platform_event',
    title: 'Add or change a store event',
    kind: 'write',
    needs: ['sales_timeline', 'edit'],
    description: 'Without event_id adds a store event (needs platform_id, name, start_date, end_date). With event_id changes it. Events are shared by the whole team.',
    props: { event_id: str('Event id, to change one'), platform_id: str('Platform id'), name: str('Event name'), start_date: date('First day'), end_date: date('Last day'), event_type: str('e.g. seasonal, festival'), region: str('Region'), requires_cooldown: bool('Counts toward cooldowns'), is_recurring: bool('Happens every year'), notes: str('Notes') },
    run: (args, me) => {
      const fields = pick(args, ['platform_id', 'name', 'start_date', 'end_date', 'event_type', 'region', 'requires_cooldown', 'is_recurring', 'notes'])
      return args.event_id
        ? callRoute(me, 'PUT', 'platform-events', { body: { id: args.event_id, ...fields } })
        : callRoute(me, 'POST', 'platform-events', { body: fields })
    },
  },
  {
    name: 'delete_platform_event',
    title: 'Delete a store event',
    kind: 'delete',
    needs: ['sales_timeline', 'edit'],
    description: 'Removes a store event from everyone\'s calendar. Confirm with the person first.',
    props: { event_id: str('Event id') },
    required: ['event_id'],
    run: (args, me) => callRoute(me, 'DELETE', 'platform-events', { query: { id: args.event_id } }),
  },
  {
    name: 'list_sales',
    title: 'List planned and past sales',
    kind: 'read',
    needs: ['sales_timeline', 'view'],
    description: 'Sales on the calendar. Filter by client, game, product, platform and date range (a sale is included if any of it falls in the range). Returns up to 400 at a time; use offset for more.',
    props: { client_id: str('Only this client'), game_id: str('Only this game'), product_id: str('Only this product'), platform_id: str('Only this platform'), from: date('Sales running on or after'), to: date('Sales running on or before'), offset: num('Skip this many') },
    run: async (args, me) => {
      need(me, 'sales_timeline', 'view')
      let query = db().from('sales')
        .select('*, product:products!inner(name, game:games!inner(id, name, client_id)), platform:platforms(name)', { count: 'exact' })
        .order('start_date').order('id')
      if (me.clientIds) query = query.in('product.game.client_id', me.clientIds)
      if (args.client_id) query = query.eq('product.game.client_id', args.client_id)
      if (args.game_id) query = query.eq('product.game.id', args.game_id)
      if (args.product_id) query = query.eq('product_id', args.product_id)
      if (args.platform_id) query = query.eq('platform_id', args.platform_id)
      if (args.from) query = query.gte('end_date', checkDate(args.from, 'from'))
      if (args.to) query = query.lte('start_date', checkDate(args.to, 'to'))
      const offset = Math.max(0, Number(args.offset) || 0)
      const { data, error, count } = await query.range(offset, offset + 399)
      if (error) throw new ToolError(error.message)
      return {
        total: count,
        sales: ((data || []) as unknown as Row[]).map(s => ({
          id: s.id,
          game: s.product?.game.name,
          product: s.product?.name,
          product_id: s.product_id,
          platform: s.platform?.name,
          platform_id: s.platform_id,
          name: s.sale_name,
          start_date: s.start_date,
          end_date: s.end_date,
          discount_percentage: s.discount_percentage,
          type: s.sale_type,
          stage: stageLabel(s),
          notes: s.notes || undefined,
          comment: (s as unknown as { comment?: string }).comment || undefined,
        })),
      }
    },
  },
  {
    name: 'check_sale_dates',
    title: 'Check sale dates against cooldowns',
    kind: 'read',
    needs: ['sales_timeline', 'view'],
    description: 'Checks one or more proposed sales against the calendar and each store\'s cooldown rules, without saving anything. Use it while planning.',
    props: { sales: list('Proposed sales', obj({ product_id: saleProps.product_id, platform_id: saleProps.platform_id, start_date: saleProps.start_date, end_date: saleProps.end_date, sale_type: saleProps.sale_type }, ['product_id', 'platform_id', 'start_date', 'end_date'])) },
    required: ['sales'],
    run: async (args, me) => {
      need(me, 'sales_timeline', 'view')
      if (!Array.isArray(args.sales) || !args.sales.length) throw new ToolError('Give at least one sale to check.')
      const proposed = args.sales as Proposed[]
      await productClients(me, proposed.map(p => p.product_id))
      return conflictsFor(proposed)
    },
  },
  {
    name: 'find_open_sale_windows',
    title: 'Find open sale windows',
    kind: 'read',
    needs: ['sales_timeline', 'view'],
    description: 'For one product on one platform, the date ranges between from and to where a new sale fits, respecting existing sales and the cooldown on both sides.',
    props: { product_id: saleProps.product_id, platform_id: saleProps.platform_id, from: date('Look from'), to: date('Look until'), min_days: num('Shortest window worth listing, in days (default 7)') },
    required: ['product_id', 'platform_id', 'from', 'to'],
    run: async (args, me) => {
      need(me, 'sales_timeline', 'view')
      await productClients(me, [args.product_id])
      const platform = (await platformById([args.platform_id])).get(args.platform_id)!
      const from = normalizeToLocalDate(checkDate(args.from, 'from'))
      const to = normalizeToLocalDate(checkDate(args.to, 'to'))
      const cd = platform.cooldown_days || 0
      const min = Math.max(1, Number(args.min_days) || 7)
      const booked = (await salesOf([args.product_id]))
        .filter(s => s.platform_id === args.platform_id && !isDenied(s))
        .sort((a, b) => a.start_date.localeCompare(b.start_date))
      const windows: { earliest_start: string; latest_end: string; days: number }[] = []
      let open = from
      const add = (end: Date) => {
        const last = end > to ? to : end
        const days = Math.round((last.getTime() - open.getTime()) / 86400000) + 1
        if (days >= min) windows.push({ earliest_start: day(open), latest_end: day(last), days })
      }
      for (const s of booked) {
        add(addDays(normalizeToLocalDate(s.start_date), -Math.max(cd, 1)))
        const free = calculateCooldownEnd(normalizeToLocalDate(s.end_date), Math.max(cd, 1))
        if (free > open) open = free
      }
      add(to)
      return { platform: platform.name, cooldown_days: cd, max_sale_days: platform.max_sale_days, windows }
    },
  },
  {
    name: 'create_sales',
    title: 'Add sales to the calendar',
    kind: 'write',
    needs: ['sales_timeline', 'edit'],
    description: 'Adds one or more sales to the live calendar the whole team sees. All are checked against cooldowns first and nothing is saved if any conflicts, unless allow_conflicts is true (only after the person has seen the conflicts and said to go ahead). Show the person the list of sales before saving a batch.',
    props: { sales: list('Sales to add (up to 200)', obj(saleProps, ['product_id', 'platform_id', 'start_date', 'end_date'])), allow_conflicts: bool('Save even though some dates conflict') },
    required: ['sales'],
    run: async (args, me) => {
      need(me, 'sales_timeline', 'edit')
      const sales = args.sales as Args[]
      if (!Array.isArray(sales) || !sales.length || sales.length > 200) throw new ToolError('Give between 1 and 200 sales.')
      const owners = await productClients(me, sales.map(s => s.product_id))
      const rows = sales.map(s => {
        const row = toRow({ sale_type: 'custom', status: 'planned', ...s })
        return { ...row, client_id: owners.get(s.product_id) }
      })
      const checked = await conflictsFor(rows as unknown as Proposed[])
      const bad = checked.filter(c => !c.ok)
      if (bad.length && !args.allow_conflicts) return { saved: 0, reason: 'Nothing was saved because these conflict. Change the dates, or ask the person whether to save anyway.', conflicts: bad }
      const { data, error } = await db().from('sales').insert(rows).select('id, sale_name, start_date, end_date')
      if (error) throw new ToolError(error.message)
      return { saved: data?.length || 0, sales: data, conflicts: bad.length ? bad : undefined }
    },
  },
  {
    name: 'update_sales',
    title: 'Change sales',
    kind: 'write',
    needs: ['sales_timeline', 'edit'],
    description: 'Changes existing sales: dates, discount, name, stage, notes. Date, product or platform changes are checked against cooldowns and nothing is saved if any conflicts, unless allow_conflicts is true.',
    props: { sales: list('Changes (up to 200)', obj({ sale_id: str('Sale id from list_sales'), ...saleProps }, ['sale_id'])), allow_conflicts: bool('Save even though some dates conflict') },
    required: ['sales'],
    run: async (args, me) => {
      need(me, 'sales_timeline', 'edit')
      const changes = args.sales as Args[]
      if (!Array.isArray(changes) || !changes.length || changes.length > 200) throw new ToolError('Give between 1 and 200 changes.')
      const ids = changes.map(c => String(c.sale_id))
      if (new Set(ids).size !== ids.length) throw new ToolError('Each sale_id may appear once.')
      const { data: current, error } = await db().from('sales').select('*').in('id', ids)
      if (error) throw new ToolError(error.message)
      const byId = new Map((current || []).map(s => [s.id as string, s as Sale]))
      for (const id of ids) if (!byId.has(id)) throw new ToolError(`No sale with id ${id}. Use list_sales to find the id.`)
      await productClients(me, [...(current || []).map(s => s.product_id), ...changes.map(c => c.product_id).filter(Boolean)])
      const rows = changes.map(c => toRow(c))
      const moved = changes.flatMap((c, i) => {
        const touches = ['product_id', 'platform_id', 'start_date', 'end_date', 'sale_type', 'submission_status'].some(k => rows[i][k] !== undefined)
        return touches ? [{ ...byId.get(ids[i])!, ...rows[i] } as unknown as Proposed] : []
      })
      const bad = moved.length ? (await conflictsFor(moved)).filter(c => !c.ok) : []
      if (bad.length && !args.allow_conflicts) return { saved: 0, reason: 'Nothing was saved because these conflict. Change the dates, or ask the person whether to save anyway.', conflicts: bad }
      let saved = 0
      for (let i = 0; i < ids.length; i++) {
        if (!Object.keys(rows[i]).length) continue
        const { error: e } = await db().from('sales').update(rows[i]).eq('id', ids[i])
        if (e) throw new ToolError(`${saved} saved, then: ${e.message}`)
        saved++
      }
      return { saved, conflicts: bad.length ? bad : undefined }
    },
  },
  {
    name: 'delete_sales',
    title: 'Delete sales',
    kind: 'delete',
    needs: ['sales_timeline', 'edit'],
    description: 'Permanently removes sales from the calendar. List the exact sales to the person and get a yes first. For a sale the store turned down, use update_sales with denied true instead, which keeps the record.',
    props: { sale_ids: list('Sale ids to delete (up to 100)') },
    required: ['sale_ids'],
    run: async (args, me) => {
      need(me, 'sales_timeline', 'edit')
      const ids = args.sale_ids as string[]
      if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw new ToolError('Give between 1 and 100 sale ids.')
      const { data: current, error } = await db().from('sales').select('id, product_id').in('id', ids)
      if (error) throw new ToolError(error.message)
      if (!current?.length) throw new ToolError('None of those sales exist.')
      await productClients(me, current.map(s => s.product_id))
      const { data, error: delError } = await db().from('sales').delete().in('id', current.map(s => s.id)).select('id, sale_name, start_date, end_date')
      if (delError) throw new ToolError(delError.message)
      return { deleted: data }
    },
  },
  {
    name: 'predict_sale',
    title: 'Predict how a sale would do',
    kind: 'read',
    needs: ['sales_timeline', 'view'],
    description: 'GameDrive\'s estimate of units and revenue for a proposed sale, based on this product\'s past sales.',
    props: { client_id: str('Client id'), product_id: saleProps.product_id, platform_id: saleProps.platform_id, discount_percentage: num('Discount in percent'), duration_days: num('Length in days'), start_date: date('First day'), goal_type: str('acquisition, visibility, event or revenue') },
    required: ['client_id', 'product_id'],
    run: (args, me) => callRoute(me, 'POST', 'sales/predict', { body: pick(args, ['client_id', 'product_id', 'platform_id', 'discount_percentage', 'duration_days', 'start_date', 'goal_type']) }),
  },
  {
    name: 'list_calendar_versions',
    title: 'List saved calendar versions',
    kind: 'read',
    needs: ['sales_timeline', 'view'],
    description: 'Saved versions (snapshots) of the sales calendar, newest first. Give version_id to get the sales inside one.',
    props: { client_id: str('Only this client'), version_id: str('Return this version with its sales') },
    run: async (args, me) => {
      need(me, 'sales_timeline', 'view')
      const columns = 'id, name, description, client_id, product_id, sale_count, date_range_start, date_range_end, is_committed, is_active, created_at'
      let query = db().from('calendar_versions').select(args.version_id ? `${columns}, sales_snapshot` : columns).order('created_at', { ascending: false }).limit(100)
      if (me.clientIds) query = query.in('client_id', me.clientIds)
      if (args.client_id) query = query.eq('client_id', args.client_id)
      if (args.version_id) query = query.eq('id', args.version_id)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      return data
    },
  },
]
