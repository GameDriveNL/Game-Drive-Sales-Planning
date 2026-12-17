import { bool, callRoute, date, db, list, num, pick, str, ToolError, type Args, type Tool } from '@/lib/mcp/core'

const client = str('Client id from list_clients')

export const teamTools: Tool[] = [
  {
    name: 'list_campaign_plan',
    title: 'List the campaign plan',
    kind: 'read',
    needs: ['sales_timeline', 'view'],
    description: 'A client\'s marketing campaigns on the Planning page for one year, with the sales and events linked to each.',
    props: { client_id: client, year: num('Calendar year (default this year)') },
    required: ['client_id'],
    run: (args, me) => callRoute(me, 'GET', 'planning', { query: pick(args, ['client_id', 'year']) }),
  },
  {
    name: 'save_campaign_plan_item',
    title: 'Add or change a planned campaign',
    kind: 'write',
    needs: ['sales_timeline', 'edit'],
    description: 'Without item_id adds a campaign to a client\'s Planning page (needs client_id, title, start_date). With item_id changes it.',
    props: { item_id: str('Item id, to change one'), client_id: client, game_id: str('Game it is for'), title: str('Campaign name'), category: str('Category, e.g. general'), start_date: date('First day'), end_date: date('Last day'), notes: str('Notes') },
    run: (args, me) => {
      const fields = pick(args, ['game_id', 'title', 'category', 'start_date', 'end_date', 'notes'])
      return args.item_id
        ? callRoute(me, 'PUT', 'planning', { body: { id: args.item_id, ...fields } })
        : callRoute(me, 'POST', 'planning', { body: { client_id: args.client_id, ...fields } })
    },
  },
  {
    name: 'delete_campaign_plan_item',
    title: 'Delete a planned campaign',
    kind: 'delete',
    needs: ['sales_timeline', 'edit'],
    description: 'Removes a campaign from the Planning page. The sales themselves stay. Confirm with the person first.',
    props: { item_id: str('Item id from list_campaign_plan') },
    required: ['item_id'],
    run: (args, me) => callRoute(me, 'DELETE', 'planning', { query: { id: args.item_id } }),
  },
  {
    name: 'list_feedback',
    title: 'List the feedback board',
    kind: 'read',
    description: 'Bugs, ideas and questions on the team\'s Feedback board about GameDrive itself. Give number to read one card in full with its comments.',
    props: { number: num('Card number, to read one card with its comments'), search: str('Words in the title'), include_archived: bool('Also archived cards') },
    run: async (args) => {
      if (args.number !== undefined) {
        const { data, error } = await db().from('feedback_items').select('*, comments:feedback_comments(author, body, created_at)').eq('seq', Number(args.number)).maybeSingle()
        if (error) throw new ToolError(error.message)
        if (!data) throw new ToolError(`No feedback card number ${args.number}.`)
        return data
      }
      let query = db().from('feedback_items').select('id, seq, title, item_type, status, priority, reporter, archived, updated_at').order('updated_at', { ascending: false }).limit(300)
      if (!args.include_archived) query = query.eq('archived', false)
      if (args.search) query = query.ilike('title', `%${String(args.search).replace(/[%_\\]/g, '\\$&')}%`)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      return data
    },
  },
  {
    name: 'create_feedback',
    title: 'Add to the feedback board',
    kind: 'write',
    description: 'Puts a bug, idea or question about GameDrive on the Feedback board, where Josh (who maintains the platform) picks it up. Use it whenever the person wants something fixed or added that these tools cannot do.',
    props: { title: str('Short title'), description: str('What happened or what is wanted, with names, dates and links'), item_type: str('Kind of card', { enum: ['bug', 'idea', 'question'] }), priority: str('Priority', { enum: ['low', 'medium', 'high'] }), tags: list('Tags') },
    required: ['title'],
    run: (args, me) => callRoute(me, 'POST', 'feedback', { body: { ...pick(args, ['title', 'description', 'item_type', 'priority', 'tags']), reporter: me.profile.display_name || me.profile.email } }),
  },
  {
    name: 'comment_on_feedback',
    title: 'Comment on a feedback card',
    kind: 'write',
    description: 'Adds a comment to a Feedback board card, signed with this person\'s name.',
    props: { item_id: str('Card id from list_feedback'), comment: str('The comment') },
    required: ['item_id', 'comment'],
    run: (args, me) => callRoute(me, 'POST', 'feedback/comments', { body: { item_id: args.item_id, body: args.comment, author: me.profile.display_name || me.profile.email } }),
  },
  {
    name: 'update_feedback',
    title: 'Change a feedback card',
    kind: 'write',
    description: 'Changes a Feedback board card: title, description, priority, status, or archives it.',
    props: { item_id: str('Card id from list_feedback'), title: str('Title'), description: str('Description'), priority: str('Priority', { enum: ['low', 'medium', 'high'] }), status: str('Board column, using a status value seen in list_feedback'), archived: bool('Archive the card') },
    required: ['item_id'],
    run: (args: Args, me) => callRoute(me, 'PATCH', 'feedback', { body: { id: args.item_id, ...pick(args, ['title', 'description', 'priority', 'status', 'archived']) } }),
  },
]
