import { ANNOTATION_TYPES, ANNOTATION_PLATFORMS } from '@/lib/chart-annotations'
import { callRoute, checkDate, date, db, gameClient, need, num, pick, requireClient, str, ToolError, type Tool } from '@/lib/mcp/core'

const client = str('Client id from list_clients')
const game = str('Game id from list_games')

type Piece = Record<string, any>

/** The best few pieces by reach, without scanner metadata. A full list is too long for Claude to read. */
function bestPieces(items: Piece[] | undefined, keep: number) {
  return (items || [])
    .slice()
    .sort((a, b) => (b.display_visitors || 0) - (a.display_visitors || 0))
    .slice(0, keep)
    .map(i => ({
      title: i.title,
      url: i.url,
      date: i.publish_date || undefined,
      game: i.game?.name,
      outlet: i.outlet?.name,
      tier: i.outlet?.tier || undefined,
      source: i.source_type,
      type: i.coverage_type,
      reach: i.display_visitors || undefined,
      sentiment: i.sentiment || undefined,
      review_score: i.review_score || undefined,
      quotes: i.quotes || undefined,
    }))
}

function readableReport(report: Piece) {
  const coverage = report.coverage
  if (!coverage) return report
  const { items, by_filter, ...totals } = coverage
  return {
    ...report,
    coverage: {
      ...totals,
      top_pieces: bestPieces(items, 25),
      press: by_filter?.press && { ...by_filter.press, items: undefined, top_pieces: bestPieces(by_filter.press.items, 10) },
      social: by_filter?.social && { ...by_filter.social, items: undefined, top_pieces: bestPieces(by_filter.social.items, 10) },
      note: 'Totals count every approved piece. Only the top pieces are listed here; use search_coverage for more.',
    },
  }
}

export const analyticsTools: Tool[] = [
  {
    name: 'get_client_dashboard',
    title: 'Client dashboard',
    kind: 'read',
    needs: ['analytics', 'view'],
    description: 'A client at a glance: revenue and units for the last 30 days against the 30 before, top products, platforms, recent coverage and wishlists.',
    props: { client_id: client },
    required: ['client_id'],
    run: (args, me) => callRoute(me, 'GET', 'dashboard', { query: { client_id: args.client_id } }),
  },
  {
    name: 'get_client_report',
    title: 'Client report data',
    kind: 'read',
    needs: ['analytics', 'view'],
    description: 'The numbers behind a client report for a date range: sales, PR coverage, social and Twitch. These are the same figures the Reports page shows. Give section to get one part only, which is faster.',
    props: { client_id: client, game_id: game, date_from: date('First day'), date_to: date('Last day'), section: str('One part only', { enum: ['summary', 'sales', 'pr_coverage', 'social', 'twitch_analytics'] }) },
    required: ['client_id'],
    run: (args, me) => callRoute(me, 'GET', 'reports', { query: pick(args, ['client_id', 'game_id', 'date_from', 'date_to', 'section']) }).then(readableReport),
  },
  {
    name: 'get_sales_figures',
    title: 'Sales figures',
    kind: 'read',
    needs: ['analytics', 'view'],
    description: 'Units and revenue for a client, grouped by product, platform, country or day. Give game_id for one game. For every game side by side, use get_client_report (games_breakdown). Narrow with product, platform or country. Paged.',
    props: { client_id: client, game_id: game, date_from: date('First day'), date_to: date('Last day'), drill: str('Group rows by', { enum: ['product', 'platform', 'country', 'daily'] }), product: str('Only this product name'), platform: str('Only this platform name'), country: str('Only this country code'), search: str('Text filter on the rows'), sort_by: str('Column to sort by, e.g. net_revenue'), sort_dir: str('asc or desc', { enum: ['asc', 'desc'] }), page: num('Page number, from 1'), page_size: num('Rows per page, up to 500') },
    required: ['client_id'],
    run: (args, me) => callRoute(me, 'GET', 'reports/data-table', { query: pick(args, ['client_id', 'game_id', 'date_from', 'date_to', 'drill', 'product', 'platform', 'country', 'search', 'sort_by', 'sort_dir', 'page', 'page_size']) }),
  },
  {
    name: 'get_wishlists',
    title: 'Steam wishlists',
    kind: 'read',
    needs: ['analytics', 'view'],
    description: 'Daily Steam wishlist additions, deletions and conversions for a game or a whole client. Give a date range to keep the answer small.',
    props: { client_id: client, game_id: game, date_from: date('First day'), date_to: date('Last day') },
    run: (args, me) => callRoute(me, 'GET', 'steam-wishlists', { query: pick(args, ['client_id', 'game_id', 'date_from', 'date_to']) }),
  },
  {
    name: 'get_steam_bundles',
    title: 'Steam bundles',
    kind: 'read',
    needs: ['analytics', 'view'],
    description: 'Steam bundle performance for a game or client.',
    props: { client_id: client, game_id: game, date_from: date('First day'), date_to: date('Last day') },
    run: (args, me) => callRoute(me, 'GET', 'steam-bundles', { query: pick(args, ['client_id', 'game_id', 'date_from', 'date_to']) }),
  },
  {
    name: 'get_launch_forecast',
    title: 'Launch forecast',
    kind: 'read',
    needs: ['analytics', 'view'],
    description: 'Wishlist and launch sales data used to forecast a game\'s launch revenue.',
    props: { client_id: client, game_id: game },
    required: ['client_id'],
    run: (args, me) => callRoute(me, 'GET', 'forecast', { query: pick(args, ['client_id', 'game_id']) }),
  },
  {
    name: 'list_chart_notes',
    title: 'List chart notes',
    kind: 'read',
    needs: ['analytics', 'view'],
    description: 'Notes pinned to dates on a client\'s revenue and wishlist charts (launches, updates, festivals, spikes and what caused them).',
    props: { client_id: client, game_id: game },
    required: ['client_id'],
    run: async (args, me) => {
      need(me, 'analytics', 'view')
      requireClient(me, args.client_id)
      let query = db().from('chart_annotations').select('id, game_id, event_date, annotation_type, title, notes, platform, source_name').eq('client_id', args.client_id).order('event_date')
      if (args.game_id) query = query.eq('game_id', args.game_id)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      return data
    },
  },
  {
    name: 'add_chart_note',
    title: 'Add a chart note',
    kind: 'write',
    needs: ['analytics', 'edit'],
    description: 'Pins a note to a date on a client\'s revenue and wishlist charts.',
    props: { client_id: client, game_id: game, event_date: date('The date'), annotation_type: str('Kind of note', { enum: ANNOTATION_TYPES.map(t => t.value) }), title: str('Short title'), notes: str('Longer explanation'), platform: str('Only about this platform', { enum: [...ANNOTATION_PLATFORMS] }), source_name: str('Where the information comes from') },
    required: ['client_id', 'event_date', 'annotation_type', 'title'],
    run: async (args, me) => {
      need(me, 'analytics', 'edit')
      requireClient(me, args.client_id)
      if (args.game_id && (await gameClient(me, args.game_id)).client_id !== args.client_id) throw new ToolError('That game belongs to a different client.')
      checkDate(args.event_date, 'event_date')
      if (!ANNOTATION_TYPES.some(t => t.value === args.annotation_type)) throw new ToolError(`annotation_type must be one of ${ANNOTATION_TYPES.map(t => t.value).join(', ')}`)
      const { data, error } = await db().from('chart_annotations')
        .insert({ ...pick(args, ['client_id', 'game_id', 'event_date', 'annotation_type', 'title', 'notes', 'platform', 'source_name']), created_by: me.userId })
        .select('id, event_date, title').single()
      if (error) throw new ToolError(error.message)
      return data
    },
  },
  {
    name: 'delete_chart_note',
    title: 'Delete a chart note',
    kind: 'delete',
    needs: ['analytics', 'edit'],
    description: 'Removes a note from the charts. Confirm with the person first.',
    props: { note_id: str('Note id from list_chart_notes') },
    required: ['note_id'],
    run: async (args, me) => {
      need(me, 'analytics', 'edit')
      const { data: row } = await db().from('chart_annotations').select('client_id').eq('id', args.note_id).maybeSingle()
      if (!row) throw new ToolError('No chart note with that id.')
      requireClient(me, row.client_id)
      const { error } = await db().from('chart_annotations').delete().eq('id', args.note_id)
      if (error) throw new ToolError(error.message)
      return { deleted: args.note_id }
    },
  },
]
