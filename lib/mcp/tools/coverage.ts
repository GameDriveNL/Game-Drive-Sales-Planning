import { applyScoreResult, SENTIMENT_VALUES, STORED_TYPES } from '@/lib/coverage-scoring'
import { markClaudeRoutineRun } from '@/lib/claude-routine'
import { DAILY_ROUTINE } from '@/lib/mcp/guide'
import { matchesGameBlacklist } from '@/lib/coverage-confidence'
import { inferTerritory } from '@/lib/territory'
import { bool, callRoute, checkDate, date, db, gameClient, list, need, num, obj, pick, requireClient, str, ToolError, type Args, type Tool } from '@/lib/mcp/core'

const client = str('Client id from list_clients')
const game = str('Game id from list_games')
const STATUSES = ['pending_review', 'auto_approved', 'manually_approved', 'rejected']
const today = () => new Date().toISOString().slice(0, 10)

/** One coverage row as Claude needs it, without the bulky scanner metadata */
function slim(row: Args) {
  const meta = (row.source_metadata || {}) as Args
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    date: row.publish_date,
    game: row.game?.name,
    client: row.client?.name,
    outlet: row.outlet?.name,
    tier: row.outlet?.tier || undefined,
    outlet_monthly_visitors: row.outlet?.monthly_unique_visitors || undefined,
    views: meta.views || meta.view_count || undefined,
    source: row.source_type,
    type: row.coverage_type,
    status: row.approval_status,
    score: row.relevance_score,
    sentiment: row.sentiment || undefined,
    territory: row.territory || undefined,
    review_score: row.review_score || undefined,
    quotes: row.quotes || undefined,
  }
}

/** How a scanner came across a piece, in words. A stream's title often says nothing without it. */
function foundHow(source: string | null, meta: Args): string | undefined {
  const parts: string[] = []
  if (meta.twitch_streams_poll) parts.push("was live in this game's own category on Twitch")
  if (meta.channel_title || meta.channel_name) parts.push(`channel: ${meta.channel_title || meta.channel_name}`)
  if (meta.handle || meta.author_name) parts.push(`account: ${meta.handle || meta.author_name}`)
  if (meta.matched_keyword) parts.push(`matched "${meta.matched_keyword}"${meta.match_location ? ` in ${meta.match_location}` : ''}`)
  if (meta.search_query) parts.push(`web search for ${String(meta.search_query).slice(0, 120)}`)
  if (Array.isArray(meta.hashtags) && meta.hashtags.length) parts.push(`hashtags: ${meta.hashtags.slice(0, 6).map((h: unknown) => typeof h === 'string' ? h : (h as Args)?.name).filter(Boolean).join(', ')}`)
  if (!parts.length && source) parts.push(source)
  return parts.length ? parts.join('; ') : undefined
}

async function outletFor(url: string, name: string | undefined, territory: string | null) {
  const domain = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  const find = () => db().from('outlets').select('id, is_blacklisted, monthly_unique_visitors').eq('domain', domain).limit(1).maybeSingle()
  const { data, error } = await find()
  if (error) throw new ToolError(error.message)
  if (data) return data
  const { data: created, error: insertError } = await db().from('outlets')
    .insert({ name: name?.trim() || domain, domain, country: territory })
    .select('id, is_blacklisted, monthly_unique_visitors').single()
  if (!insertError) return created
  const { data: raced } = await find()
  if (raced) return raced
  throw new ToolError(insertError.message)
}

export const coverageTools: Tool[] = [
  {
    name: 'search_coverage',
    title: 'Search press coverage',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'Press, YouTube, Twitch and social coverage GameDrive has found. Give a client_id or game_id, and narrow with dates, status, outlet tier, type, source, territory or words from the title. Returns a page of rows and the total number of matches. For totals and reach in a report, prefer get_client_report with section pr_coverage.',
    props: { client_id: client, game_id: game, date_from: date('Published on or after'), date_to: date('Published on or before'), search: str('Words in the title'), approval_status: str('approved means auto or manually approved, which is what clients see', { enum: ['approved', ...STATUSES] }), coverage_type: str('Kind of piece', { enum: STORED_TYPES }), source_type: str('rss, tavily, youtube, twitch, reddit, tiktok, google_news, manual, web_scrape and so on'), sentiment: str('Sentiment', { enum: SENTIMENT_VALUES }), territory: str('Country, e.g. Germany'), tier: str('Outlet tier', { enum: ['A', 'B', 'C', 'D'] }), campaign_id: str('Only this coverage campaign'), sort_by: str('Sort column', { enum: ['publish_date', 'monthly_unique_visitors', 'relevance_score', 'discovered_at'] }), sort_dir: str('asc or desc', { enum: ['asc', 'desc'] }), limit: num('Rows to return, up to 200 (default 50)'), offset: num('Skip this many') },
    run: async (args, me) => {
      const query = pick(args, ['client_id', 'game_id', 'date_from', 'date_to', 'search', 'approval_status', 'coverage_type', 'source_type', 'sentiment', 'territory', 'tier', 'campaign_id', 'sort_by', 'sort_dir', 'offset'])
      query.sort_by = query.sort_by || 'publish_date'
      query.limit = Math.min(200, Math.max(1, Number(args.limit) || 50))
      const res = await callRoute(me, 'GET', 'coverage-items', { query })
      return { total: res.count, items: (res.data || []).map(slim) }
    },
  },
  {
    name: 'add_coverage',
    title: 'Add press coverage',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'Adds pieces of coverage to a game: articles found on the web, or links the person pastes. Skips links the game already has and outlets the team has blocked, and creates the outlet if it is new. If you read the piece and judged it, pass relevance_score and reason: 80 or more is approved, under 30 is rejected, between is left for a person to review. Without a score it waits for scoring. Set approve true only when the person told you these are confirmed coverage. Never add a link you have not opened or been given.',
    props: { game_id: game, items: list('Up to 100 pieces', obj({ url: str('Full https link'), title: str('Headline as published'), outlet_name: str('Publication name'), publish_date: date('Publication date, only if the page shows it'), coverage_type: str('Kind of piece', { enum: STORED_TYPES }), sentiment: str('Sentiment', { enum: SENTIMENT_VALUES }), territory: str('Country, or International'), review_score: num('Score the outlet gave the game, if it is a scored review'), quotes: str('A short quotable line from the piece, verbatim'), relevance_score: num('0 to 100, how much the piece is about this game'), reason: str('One sentence on why it got that score') }, ['url', 'title'])), approve: bool('Save as approved by this person') },
    required: ['game_id', 'items'],
    run: async (args, me) => {
      need(me, 'pr_coverage', 'edit')
      const g = await gameClient(me, args.game_id)
      const items = args.items as Args[]
      if (!Array.isArray(items) || !items.length || items.length > 100) throw new ToolError('Give between 1 and 100 pieces.')
      for (const item of items) {
        if (!/^https?:\/\//i.test(String(item.url || ''))) throw new ToolError(`Not a full web link: ${JSON.stringify(item.url)}`)
        if (!String(item.title || '').trim()) throw new ToolError(`A title is missing for ${item.url}`)
        if (item.publish_date) checkDate(item.publish_date, 'publish_date')
      }
      const urls = items.map(i => String(i.url).trim())
      const { data: existing, error } = await db().from('coverage_items').select('url').eq('game_id', g.id).in('url', urls)
      if (error) throw new ToolError(error.message)
      const seen = new Set((existing || []).map(r => r.url as string))
      const added: Args[] = []
      const skipped: { url: string; why: string }[] = []
      for (const item of items) {
        const url = String(item.url).trim()
        if (seen.has(url)) { skipped.push({ url, why: 'already tracked for this game' }); continue }
        seen.add(url)
        const territory = item.territory || inferTerritory(new URL(url).hostname) || null
        const outlet = await outletFor(url, item.outlet_name, territory)
        if (outlet.is_blacklisted) { skipped.push({ url, why: 'this outlet is blocked in GameDrive' }); continue }
        const score = typeof item.relevance_score === 'number' ? Math.round(Math.max(0, Math.min(100, item.relevance_score))) : null
        let status = args.approve ? 'manually_approved' : score === null ? 'pending_review' : score >= 80 ? 'auto_approved' : score < 30 ? 'rejected' : 'pending_review'
        if (!args.approve && status !== 'rejected' && await matchesGameBlacklist(db(), g.id, `${item.title} ${url}`)) status = 'rejected'
        const approved = status === 'auto_approved' || status === 'manually_approved'
        const { data: row, error: insertError } = await db().from('coverage_items').insert({
          client_id: g.client_id,
          game_id: g.id,
          outlet_id: outlet.id,
          title: String(item.title).trim(),
          url,
          publish_date: item.publish_date || null,
          territory,
          coverage_type: STORED_TYPES.includes(item.coverage_type) ? item.coverage_type : 'news',
          sentiment: SENTIMENT_VALUES.includes(item.sentiment) ? item.sentiment : null,
          review_score: typeof item.review_score === 'number' ? item.review_score : null,
          quotes: item.quotes || null,
          monthly_unique_visitors: outlet.monthly_unique_visitors || null,
          relevance_score: score,
          relevance_reasoning: item.reason || null,
          approval_status: status,
          approved_at: approved ? new Date().toISOString() : null,
          approved_by: status === 'manually_approved' ? me.userId : null,
          source_type: score === null || args.approve ? 'manual' : 'web_scrape',
          source_metadata: { added_via: 'claude' },
        }).select('id').single()
        if (insertError) { skipped.push({ url, why: insertError.message }); continue }
        added.push({ id: row.id, url, status })
      }
      return { game: g.name, added, skipped }
    },
  },
  {
    name: 'update_coverage',
    title: 'Approve, reject or correct coverage',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'To approve or reject several pieces at once, give ids and approval_status (manually_approved, rejected or pending_review). To correct one piece (title, date, type, outlet, game, quotes and so on), give a single id in ids plus the fields.',
    props: { ids: list('Coverage ids from search_coverage'), approval_status: str('New status', { enum: STATUSES }), title: str('Headline'), url: str('Link'), publish_date: date('Publication date'), territory: str('Country'), coverage_type: str('Kind of piece', { enum: STORED_TYPES }), sentiment: str('Sentiment', { enum: SENTIMENT_VALUES }), review_score: num('Score the outlet gave'), quotes: str('Quotable line'), monthly_unique_visitors: num('Audience of the outlet'), campaign_id: str('Coverage campaign id'), game_id: str('Move to this game'), outlet_id: str('Move to this outlet') },
    required: ['ids'],
    run: (args, me) => {
      const ids = args.ids as string[]
      if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw new ToolError('Give between 1 and 500 ids.')
      const fields = pick(args, ['title', 'url', 'publish_date', 'territory', 'coverage_type', 'sentiment', 'review_score', 'quotes', 'monthly_unique_visitors', 'campaign_id', 'game_id', 'outlet_id'])
      if (Object.keys(fields).length) {
        if (ids.length !== 1) throw new ToolError('Fields other than approval_status can be changed on one piece at a time.')
        return callRoute(me, 'PUT', 'coverage-items', { body: { id: ids[0], ...fields, ...pick(args, ['approval_status']) } }).then(slim)
      }
      if (!args.approval_status) throw new ToolError('Nothing to change was given.')
      return callRoute(me, 'PUT', 'coverage-items', { body: { bulk_ids: ids, approval_status: args.approval_status } }).then(r => ({ updated: r.updated }))
    },
  },
  {
    name: 'delete_coverage',
    title: 'Delete coverage',
    kind: 'delete',
    needs: ['pr_coverage', 'edit'],
    description: 'Permanently deletes pieces of coverage. Rejecting with update_coverage is almost always better, because a deleted link can be found again by the scanners. List the pieces to the person and get a yes first.',
    props: { ids: list('Coverage ids (up to 100)') },
    required: ['ids'],
    run: (args, me) => {
      const ids = args.ids as string[]
      if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw new ToolError('Give between 1 and 100 ids.')
      return callRoute(me, 'DELETE', 'coverage-items', { body: { bulk_ids: ids } })
    },
  },
  {
    name: 'get_unscored_coverage',
    title: 'Get coverage waiting to be scored',
    kind: 'read',
    needs: ['pr_coverage', 'edit'],
    description: 'Coverage the scanners found that nobody has judged yet, newest first, with each game\'s keywords and block words. Judge each piece and send the results to save_coverage_scores, then call this again for the next batch. By default it only returns games with PR tracking on, found in the last 14 days.',
    props: { game_id: game, days: num('How far back to look, in days (default 14)'), limit: num('Pieces per batch, up to 150 (default 60)'), include_pr_off_games: bool('Also games with PR tracking off') },
    run: async (args, me) => {
      need(me, 'pr_coverage', 'edit')
      const limit = Math.min(150, Math.max(1, Number(args.limit) || 60))
      const since = new Date(Date.now() - (Number(args.days) || 14) * 86400000).toISOString()
      let query = db().from('coverage_items')
        .select('id, title, url, source_type, publish_date, game_id, source_metadata, outlet:outlets(name), game:games!inner(name, pr_tracking_enabled)')
        .is('relevance_score', null)
        .gte('discovered_at', since)
        .order('discovered_at', { ascending: false })
        .limit(limit)
      if (me.clientIds) query = query.in('client_id', me.clientIds)
      if (args.game_id) query = query.eq('game_id', args.game_id)
      else if (!args.include_pr_off_games) query = query.eq('game.pr_tracking_enabled', true)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      const rows = (data || []) as Args[]
      const gameIds = Array.from(new Set(rows.map(r => r.game_id)))
      const games: Record<string, { name: string; keywords: string[]; block_words: string[] }> = {}
      for (const row of rows) games[row.game_id] = { name: row.game.name, keywords: [], block_words: [] }
      if (gameIds.length) {
        const { data: keywords, error: kwError } = await db().from('coverage_keywords').select('game_id, keyword, keyword_type').in('game_id', gameIds).eq('is_active', true)
        if (kwError) throw new ToolError(kwError.message)
        for (const k of keywords || []) games[k.game_id]?.[k.keyword_type === 'blacklist' ? 'block_words' : 'keywords'].push(k.keyword)
      }
      return {
        how_to_score: 'relevance_score: 90-100 the piece is about this game; 70-89 it covers the game substantially; 50-69 mentioned but not a focus; 20-49 weak keyword match; 0-19 not about this video game (common word, real place or event, a different game with a similar name). Be strict. If the title and snippet are not enough to tell, open the link, or score it 30-79 so a person reviews it.',
        games,
        returned: rows.length,
        items: rows.map(r => {
          const meta = (r.source_metadata || {}) as Args
          const snippet = String(meta.content_snippet || meta.description_snippet || meta.description || '').replace(/\s+/g, ' ').slice(0, 220)
          return { id: r.id, game_id: r.game_id, title: r.title, url: r.url, outlet: r.outlet?.name, source: r.source_type, date: r.publish_date, found: foundHow(r.source_type, meta), snippet: snippet || undefined }
        }),
      }
    },
  },
  {
    name: 'save_coverage_scores',
    title: 'Save coverage scores',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'Saves your judgement of pieces from get_unscored_coverage. GameDrive applies its own rules: 80 or more is approved, under 30 is rejected, between waits for a person, and a game\'s block words reject a piece whatever the score. Pieces a person already approved or rejected keep their status.',
    props: { scores: list('Up to 150 scores', obj({ id: str('Coverage id'), relevance_score: num('0 to 100'), reason: str('One short sentence'), type: str('Kind of piece', { enum: STORED_TYPES }), sentiment: str('Sentiment', { enum: SENTIMENT_VALUES }), territory: str('Country of the outlet, or International'), ai_generated: bool('True only if fairly sure the article is machine written') }, ['id', 'relevance_score', 'reason'])) },
    required: ['scores'],
    run: async (args, me) => {
      need(me, 'pr_coverage', 'edit')
      const scores = args.scores as Args[]
      if (!Array.isArray(scores) || !scores.length || scores.length > 150) throw new ToolError('Give between 1 and 150 scores.')
      // One mistyped id must not fail the whole batch: skip it and say which one it was.
      const isUuid = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v))
      const { data, error } = await db().from('coverage_items')
        .select('id, title, url, territory, coverage_type, review_score, monthly_unique_visitors, client_id, game_id, approval_status, source_metadata, relevance_score, game:games(name), outlet:outlets(id, name, domain, tier, monthly_unique_visitors)')
        .in('id', scores.filter(s => isUuid(s.id)).map(s => String(s.id)))
      if (error) throw new ToolError(error.message)
      const byId = new Map(((data || []) as Args[]).map(r => [r.id as string, r]))
      for (const row of Array.from(byId.values())) requireClient(me, row.client_id)
      const result: Record<string, number> = {}
      const failed: { id: string; why: string }[] = []
      for (const s of scores) {
        const row = byId.get(String(s.id))
        if (!isUuid(s.id)) { failed.push({ id: s.id, why: 'not a coverage id: copy the id exactly as given' }); continue }
        if (!row) { failed.push({ id: s.id, why: 'no coverage with this id' }); continue }
        if (row.relevance_score !== null) { failed.push({ id: s.id, why: 'already scored' }); continue }
        if (typeof s.relevance_score !== 'number') { failed.push({ id: s.id, why: 'relevance_score must be a number' }); continue }
        try {
          const { game: g, outlet, ...item } = row
          const saved = await applyScoreResult(db(), item, {
            relevance_score: Math.round(s.relevance_score),
            relevance_reasoning: s.reason,
            suggested_type: s.type,
            sentiment: s.sentiment,
            is_ai_generated: s.ai_generated === true,
            territory: s.territory,
          }, g?.name || '', String(outlet?.name || outlet?.domain || 'Unknown'), outlet || null)
          result[saved.status] = (result[saved.status] || 0) + 1
        } catch (err) {
          failed.push({ id: s.id, why: err instanceof Error ? err.message : String(err) })
        }
      }
      return { saved_by_status: result, failed: failed.length ? failed : undefined }
    },
  },
  {
    name: 'get_daily_routine',
    title: 'The daily routine instructions',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'The step by step instructions for the scheduled daily routine (score new coverage, look for missed press, check in). The scheduled task calls this first and follows what it says, so the instructions can be changed here without editing the task.',
    run: async (_args, me) => {
      need(me, 'pr_coverage', 'view')
      return { instructions: DAILY_ROUTINE }
    },
  },
  {
    name: 'get_press_search_brief',
    title: 'What to search the web for',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'For each game with PR tracking on: its client, release date, search keywords, block words and the links already found lately. Use it with your own web search to find articles the scanners missed, then save them with add_coverage.',
    props: { client_id: client },
    run: async (args, me) => {
      need(me, 'pr_coverage', 'view')
      let query = db().from('games').select('id, name, release_date, pr_coverage_until, client_id, client:clients(name)').eq('pr_tracking_enabled', true).order('name')
      if (me.clientIds) query = query.in('client_id', me.clientIds)
      if (args.client_id) query = query.eq('client_id', args.client_id)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      const games = ((data || []) as Args[]).filter(g => !g.pr_coverage_until || g.pr_coverage_until >= today())
      return Promise.all(games.map(async g => {
        const [kw, recent] = await Promise.all([
          db().from('coverage_keywords').select('keyword, keyword_type').eq('game_id', g.id).eq('is_active', true),
          db().from('coverage_items').select('url').eq('game_id', g.id).in('source_type', ['rss', 'tavily', 'google_news', 'web_scrape', 'manual']).neq('approval_status', 'rejected').order('discovered_at', { ascending: false }).limit(25),
        ])
        return {
          game_id: g.id,
          game: g.name,
          client: g.client?.name,
          release_date: g.release_date,
          keywords: (kw.data || []).filter(k => k.keyword_type !== 'blacklist').map(k => k.keyword),
          block_words: (kw.data || []).filter(k => k.keyword_type === 'blacklist').map(k => k.keyword),
          recently_found: (recent.data || []).map(r => r.url),
        }
      }))
    },
  },
  {
    name: 'finish_daily_routine',
    title: 'Check in the daily routine',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'Only for the scheduled daily routine, as its last step after it has both scored coverage and searched for press. It tells GameDrive the routine is working, so the paid Gemini scoring and Tavily search stand by for the next 36 hours. Do not call it in an ordinary conversation.',
    props: { summary: str('One line: how many pieces were scored and how many articles were found') },
    required: ['summary'],
    run: async (args, me) => {
      need(me, 'pr_coverage', 'edit')
      if (me.clientIds !== null) throw new ToolError('Only an account that works on all clients can run the daily routine.')
      await markClaudeRoutineRun(String(args.summary).slice(0, 500))
      return { ok: true }
    },
  },
  {
    name: 'get_coverage_timeline',
    title: 'Coverage against sales over time',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'Coverage and sales on one timeline for a client or game, to see what press moved.',
    props: { client_id: client, game_id: game, date_from: date('First day'), date_to: date('Last day') },
    run: (args, me) => callRoute(me, 'GET', 'coverage-timeline', { query: pick(args, ['client_id', 'game_id', 'date_from', 'date_to']) }),
  },
  {
    name: 'get_reception',
    title: 'How a game is being received',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'Sentiment and reception across a client\'s or game\'s coverage.',
    props: { client_id: client, game_id: game, from: date('First day'), to: date('Last day') },
    required: ['client_id'],
    run: (args, me) => callRoute(me, 'GET', 'coverage/reception', { query: pick(args, ['client_id', 'game_id', 'from', 'to']) }),
  },
  {
    name: 'get_pr_insights',
    title: 'Saved PR insights',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'Insights GameDrive has noted about a client\'s or game\'s coverage.',
    props: { client_id: client, game_id: game },
    run: (args, me) => callRoute(me, 'GET', 'pr-insights', { query: pick(args, ['client_id', 'game_id']) }),
  },
  {
    name: 'list_coverage_campaigns',
    title: 'List coverage campaigns',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'Named PR campaigns (with dates) that coverage can be grouped under.',
    props: { client_id: client, game_id: game },
    run: async (args, me) => {
      need(me, 'pr_coverage', 'view')
      let query = db().from('coverage_campaigns').select('id, name, client_id, game_id, start_date, end_date').order('start_date', { ascending: false })
      if (me.clientIds) query = query.in('client_id', me.clientIds)
      if (args.client_id) query = query.eq('client_id', args.client_id)
      if (args.game_id) query = query.eq('game_id', args.game_id)
      const { data, error } = await query
      if (error) throw new ToolError(error.message)
      return data
    },
  },
  {
    name: 'save_coverage_campaign',
    title: 'Add or change a coverage campaign',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'Without campaign_id creates a PR campaign for a game. With campaign_id renames it or changes its dates.',
    props: { campaign_id: str('Campaign id, to change one'), game_id: game, name: str('Campaign name'), start_date: date('First day'), end_date: date('Last day') },
    run: async (args, me) => {
      need(me, 'pr_coverage', 'edit')
      const fields = pick(args, ['name', 'start_date', 'end_date'])
      if (args.campaign_id) {
        const { data: row } = await db().from('coverage_campaigns').select('client_id').eq('id', args.campaign_id).maybeSingle()
        if (!row) throw new ToolError('No campaign with that id.')
        requireClient(me, row.client_id)
        const { data, error } = await db().from('coverage_campaigns').update(fields).eq('id', args.campaign_id).select().single()
        if (error) throw new ToolError(error.message)
        return data
      }
      if (!args.game_id || !args.name) throw new ToolError('A new campaign needs game_id and name.')
      const g = await gameClient(me, args.game_id)
      const { data, error } = await db().from('coverage_campaigns').insert({ ...fields, game_id: g.id, client_id: g.client_id }).select().single()
      if (error) throw new ToolError(error.message)
      return data
    },
  },
  {
    name: 'list_keywords',
    title: 'List search keywords',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'The words the scanners look for, and the block words that reject a piece, for a client or game.',
    props: { client_id: client, game_id: game },
    run: (args, me) => callRoute(me, 'GET', 'coverage-keywords', { query: pick(args, ['client_id', 'game_id']) }),
  },
  {
    name: 'save_keyword',
    title: 'Add or change a keyword',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'Without keyword_id adds a search keyword (whitelist) or a block word (blacklist) to a game. With keyword_id changes it. A block word hides and rejects every piece that contains it, so confirm those with the person.',
    props: { keyword_id: str('Keyword id, to change one'), game_id: game, keyword: str('The word or phrase'), keyword_type: str('whitelist finds coverage, blacklist blocks it', { enum: ['whitelist', 'blacklist'] }) },
    required: ['keyword', 'keyword_type'],
    run: async (args, me) => {
      if (args.keyword_id) return callRoute(me, 'PUT', 'coverage-keywords', { body: { id: args.keyword_id, keyword: args.keyword, keyword_type: args.keyword_type } })
      if (!args.game_id) throw new ToolError('A new keyword needs game_id.')
      const g = await gameClient(me, args.game_id)
      return callRoute(me, 'POST', 'coverage-keywords', { body: { client_id: g.client_id, game_id: g.id, keyword: args.keyword, keyword_type: args.keyword_type } })
    },
  },
  {
    name: 'delete_keyword',
    title: 'Delete a keyword',
    kind: 'delete',
    needs: ['pr_coverage', 'edit'],
    description: 'Removes a search keyword or block word. Confirm with the person first.',
    props: { keyword_id: str('Keyword id from list_keywords') },
    required: ['keyword_id'],
    run: (args, me) => callRoute(me, 'DELETE', 'coverage-keywords', { query: { id: args.keyword_id } }),
  },
  {
    name: 'search_outlets',
    title: 'Search outlets',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'The directory of publications and creators: name, domain, country, tier and monthly audience. Useful for building media lists.',
    props: { search: str('Part of the name or domain'), tier: str('Outlet tier', { enum: ['A', 'B', 'C', 'D'] }), country: str('Country'), limit: num('Rows, up to 500 (default 100)'), offset: num('Skip this many') },
    run: (args, me) => callRoute(me, 'GET', 'outlets', { query: { ...pick(args, ['search', 'tier', 'country', 'offset']), limit: Math.min(500, Number(args.limit) || 100) } }),
  },
  {
    name: 'save_outlet',
    title: 'Add or change an outlet',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'Without outlet_id adds a publication to the directory. With outlet_id changes it (tier, country, audience, RSS feed). The directory is shared by all clients.',
    props: { outlet_id: str('Outlet id, to change one'), name: str('Name'), domain: str('Domain, e.g. ign.com'), country: str('Country'), monthly_unique_visitors: num('Monthly unique visitors'), tier: str('Tier', { enum: ['A', 'B', 'C', 'D'] }), rss_feed_url: str('RSS feed address') },
    run: (args, me) => {
      const fields = pick(args, ['name', 'domain', 'country', 'monthly_unique_visitors', 'tier', 'rss_feed_url'])
      return args.outlet_id
        ? callRoute(me, 'PUT', 'outlets', { body: { id: args.outlet_id, ...fields } })
        : callRoute(me, 'POST', 'outlets', { body: fields })
    },
  },
  {
    name: 'list_coverage_sources',
    title: 'List coverage scanners',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'The scanners set up for a game: what each searches, how often, when it last ran and whether it failed.',
    props: { game_id: game },
    required: ['game_id'],
    run: (args, me) => callRoute(me, 'GET', 'coverage-sources', { query: { game_id: args.game_id } }),
  },
  {
    name: 'update_coverage_source',
    title: 'Pause or resume a scanner',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'Switches one scanner on or off, or changes how often it runs. Confirm with the person first.',
    props: { source_id: str('Source id from list_coverage_sources'), is_active: bool('Run this scanner'), scan_frequency: str('How often', { enum: ['hourly', 'daily', 'weekly'] }) },
    required: ['source_id'],
    run: (args, me) => callRoute(me, 'PUT', 'coverage-sources', { body: { id: args.source_id, ...pick(args, ['is_active', 'scan_frequency']) } }),
  },
  {
    name: 'get_scanner_health',
    title: 'Scanner health',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'Whether coverage scanning is working: what ran, what failed and how much is waiting for review.',
    run: (_args, me) => callRoute(me, 'GET', 'coverage-health/scanner-health'),
  },
  {
    name: 'list_competitor_games',
    title: 'List competitor games',
    kind: 'read',
    needs: ['pr_coverage', 'view'],
    description: 'Games tracked as competitors of a client\'s games.',
    props: { client_id: client },
    run: (args, me) => callRoute(me, 'GET', 'competitor-games', { query: pick(args, ['client_id']) }),
  },
  {
    name: 'save_competitor_game',
    title: 'Add or change a competitor game',
    kind: 'write',
    needs: ['pr_coverage', 'edit'],
    description: 'Without competitor_id adds a competitor to track for a client. With competitor_id changes it.',
    props: { competitor_id: str('Competitor id, to change one'), client_id: client, own_game_id: str('The client\'s game it competes with'), name: str('Competitor game name'), studio: str('Studio'), steam_url: str('Steam page'), notes: str('Notes'), enabled: bool('Track it') },
    run: (args, me) => {
      const fields = pick(args, ['own_game_id', 'name', 'studio', 'steam_url', 'notes', 'enabled'])
      return args.competitor_id
        ? callRoute(me, 'PUT', 'competitor-games', { body: { id: args.competitor_id, ...fields } })
        : callRoute(me, 'POST', 'competitor-games', { body: { client_id: args.client_id, ...fields } })
    },
  },
]
