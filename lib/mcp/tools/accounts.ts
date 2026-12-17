import { resolveAccess, FEATURES } from '@/lib/auth'
import { GUIDE } from '@/lib/mcp/guide'
import { bool, callRoute, date, db, list, need, pick, requireClient, str, ToolError, type Tool } from '@/lib/mcp/core'

export const accountTools: Tool[] = [
  {
    name: 'whoami',
    title: 'Who am I',
    kind: 'read',
    description: 'Start here. Who is signed in, what they may see and change, which clients they work on, and today\'s date.',
    run: async (_args, me) => {
      let query = db().from('clients').select('id, name').order('name')
      if (me.clientIds) query = query.in('id', me.clientIds)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      return {
        name: me.profile.display_name || me.profile.email,
        role: me.profile.role,
        access: Object.fromEntries(FEATURES.map(f => [f.key, resolveAccess(me.profile, me.permissions, f.key)])),
        clients: me.clientIds === null ? { all: true, list: data } : { all: false, list: data },
        today: new Date().toISOString().slice(0, 10),
      }
    },
  },
  {
    name: 'how_gamedrive_works',
    title: 'How GameDrive works',
    kind: 'read',
    description: 'The manual for this platform: what the data means, the sales cooldown rules, how PR coverage is found, scored and counted, and which tool to use for what. Read it before the first task in a conversation that changes anything or reports numbers.',
    run: async () => GUIDE,
  },
  {
    name: 'list_clients',
    title: 'List clients',
    kind: 'read',
    description: 'Game studios and publishers Game Drive works for, with their ids.',
    run: async (_args, me) => {
      let query = db().from('clients').select('id, name, email, contact_person, steam_partner_id, sales_planning_enabled, pr_tracking_enabled').order('name')
      if (me.clientIds) query = query.in('id', me.clientIds)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      return data
    },
  },
  {
    name: 'create_client',
    title: 'Add a client',
    kind: 'write',
    needs: ['client_management', 'edit'],
    description: 'Adds a new client (studio or publisher). Check list_clients first so the client is not added twice.',
    props: { name: str('Client name'), email: str('Contact email'), contact_person: str('Contact person'), steam_partner_id: str('Steamworks partner id'), sales_planning_enabled: bool('Plan sales for this client (default true)'), pr_tracking_enabled: bool('Track PR for this client (default false)') },
    required: ['name'],
    run: (args, me) => callRoute(me, 'POST', 'clients', { body: pick(args, ['name', 'email', 'contact_person', 'steam_partner_id', 'sales_planning_enabled', 'pr_tracking_enabled']) }),
  },
  {
    name: 'update_client',
    title: 'Change a client',
    kind: 'write',
    needs: ['client_management', 'edit'],
    description: 'Changes a client\'s name, contact details or which modules are on for them.',
    props: { client_id: str('Client id'), name: str('Client name'), email: str('Contact email'), contact_person: str('Contact person'), sales_planning_enabled: bool('Plan sales for this client'), pr_tracking_enabled: bool('Track PR for this client') },
    required: ['client_id'],
    run: async (args, me) => {
      need(me, 'client_management', 'edit')
      requireClient(me, args.client_id)
      const updates = pick(args, ['name', 'email', 'contact_person', 'sales_planning_enabled', 'pr_tracking_enabled'])
      if (!Object.keys(updates).length) throw new ToolError('Nothing to change was given.')
      const { data, error } = await db().from('clients').update(updates).eq('id', args.client_id)
        .select('id, name, email, contact_person, sales_planning_enabled, pr_tracking_enabled').single()
      if (error) throw new ToolError(error.message)
      return data
    },
  },
  {
    name: 'list_games',
    title: 'List games',
    kind: 'read',
    description: 'Games with their ids, client, Steam app id, release date and whether PR tracking is on. Filter by client or by part of the name.',
    props: { client_id: str('Only this client\'s games'), search: str('Part of the game name'), pr_tracking_only: bool('Only games with PR tracking on') },
    run: async (args, me) => {
      let query = db().from('games')
        .select('id, name, client_id, steam_app_id, release_date, store_page_live_date, pr_tracking_enabled, pr_coverage_until, sales_planning_enabled, client:clients(name)')
        .order('name')
      if (me.clientIds) query = query.in('client_id', me.clientIds)
      if (args.client_id) query = query.eq('client_id', args.client_id)
      if (args.search) query = query.ilike('name', `%${String(args.search).replace(/[%_\\]/g, '\\$&')}%`)
      if (args.pr_tracking_only) query = query.eq('pr_tracking_enabled', true)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      return data
    },
  },
  {
    name: 'create_game',
    title: 'Add a game',
    kind: 'write',
    needs: ['client_management', 'edit'],
    description: 'Adds a game to a client. With pr_tracking_enabled true, GameDrive also sets up its coverage scanners and searches for about the last 90 days of coverage.',
    props: { client_id: str('Client id'), name: str('Game name'), steam_app_id: str('Steam app id'), pr_tracking_enabled: bool('Start tracking press coverage'), pr_coverage_until: date('Stop tracking coverage after this date') },
    required: ['client_id', 'name'],
    run: (args, me) => callRoute(me, 'POST', 'games', { body: pick(args, ['client_id', 'name', 'steam_app_id', 'pr_tracking_enabled', 'pr_coverage_until']) }),
  },
  {
    name: 'update_game',
    title: 'Change a game',
    kind: 'write',
    needs: ['client_management', 'edit'],
    description: 'Changes a game. Switching pr_tracking_enabled off stops all its coverage scanning; switching it on starts scanning and a 90 day catch up. Confirm with the person before switching either way.',
    props: { game_id: str('Game id'), name: str('Game name'), steam_app_id: str('Steam app id'), release_date: date('Release date'), store_page_live_date: date('Date the Steam page went live'), pr_tracking_enabled: bool('Track press coverage'), pr_coverage_until: date('Stop tracking coverage after this date'), sales_planning_enabled: bool('Show in sales planning') },
    required: ['game_id'],
    run: (args, me) => callRoute(me, 'PUT', 'games', { body: { id: args.game_id, ...pick(args, ['name', 'steam_app_id', 'release_date', 'store_page_live_date', 'pr_tracking_enabled', 'pr_coverage_until', 'sales_planning_enabled']) } }),
  },
  {
    name: 'list_products',
    title: 'List products',
    kind: 'read',
    description: 'The sellable products of one game (base game, editions, DLC, soundtrack, bundles) with their ids. Sales are planned per product.',
    props: { game_id: str('Game id') },
    required: ['game_id'],
    run: (args, me) => callRoute(me, 'GET', 'products', { query: { game_id: args.game_id } }),
  },
  {
    name: 'save_product',
    title: 'Add or change a product',
    kind: 'write',
    needs: ['client_management', 'edit'],
    description: 'Without product_id adds a product to the game in game_id. With product_id changes that product. platform_ids replaces the list of platforms it sells on (ids from list_platforms).',
    props: { product_id: str('Product id, to change an existing product'), game_id: str('Game id, to add a new product'), name: str('Product name'), product_type: str('Kind of product', { enum: ['base', 'edition', 'dlc', 'soundtrack', 'bundle'] }), steam_product_id: str('Steam package or app id'), launch_date: date('Launch date'), product_aliases: list('Other names this product has in sales reports'), platform_ids: list('Platform ids it sells on') },
    run: (args, me) => {
      const fields = pick(args, ['name', 'product_type', 'steam_product_id', 'launch_date', 'product_aliases', 'platform_ids'])
      if (args.product_id) return callRoute(me, 'PUT', 'products', { body: { id: args.product_id, ...fields } })
      if (!args.game_id || !args.name) throw new ToolError('A new product needs game_id and name.')
      return callRoute(me, 'POST', 'products', { body: { game_id: args.game_id, ...fields } })
    },
  },
]
