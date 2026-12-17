/**
 * The MCP side of the Claude connector: JSON-RPC over Streamable HTTP, stateless,
 * answering each POST with plain JSON.
 */
import { can, type Account } from '@/lib/mcp/auth'
import { db, ToolError, type Args, type Tool } from '@/lib/mcp/core'
import { DAILY_ROUTINE } from '@/lib/mcp/guide'
import { accountTools } from '@/lib/mcp/tools/accounts'
import { analyticsTools } from '@/lib/mcp/tools/analytics'
import { coverageTools } from '@/lib/mcp/tools/coverage'
import { salesTools } from '@/lib/mcp/tools/sales'
import { teamTools } from '@/lib/mcp/tools/team'

const TOOLS: Tool[] = [...accountTools, ...salesTools, ...analyticsTools, ...coverageTools, ...teamTools]
const byName = new Map(TOOLS.map(t => [t.name, t]))

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
/** Claude cuts off very long tool results, so ask for a narrower question instead */
const MAX_RESULT_CHARS = 140_000

const INSTRUCTIONS = `GameDrive is Game Drive's platform for game sales planning and PR coverage. These tools act as the signed in person, with their permissions, on live data the whole team uses. Start with whoami, and read how_gamedrive_works before changing anything or reporting numbers. Show the person batch changes before saving them and get a yes before deleting.`

const PROMPTS = [
  { name: 'daily_coverage_routine', title: 'Daily coverage routine', description: 'Score new coverage and search the web for press the scanners missed', text: DAILY_ROUTINE },
  { name: 'client_report', title: 'Write a client report', description: 'Sales, coverage and wishlists for a client, written up', text: 'Write a client report from GameDrive. Ask me which client and which dates if I have not said. Pull the numbers with get_client_report (and get_wishlists and list_chart_notes where useful), only count approved coverage, then write it up: headline numbers first, what moved and why, the best pieces of coverage with links, and what we suggest next.' },
  { name: 'plan_sales', title: 'Plan sales for a game', description: 'Draft a sale calendar that respects every cooldown', text: 'Help me plan sales for a game in GameDrive. Ask me which game and which period if I have not said. Look at its products, past sales and how they did, each store\'s cooldown and the big store events, then propose a calendar as a table. Check it with check_sale_dates. Do not save anything until I say yes.' },
  { name: 'review_pending_coverage', title: 'Review coverage waiting for me', description: 'Go through pending coverage together', text: 'Help me clear the coverage waiting for review in GameDrive. Get the pending_review pieces for the client or game I name (ask if I have not), group them into clearly coverage, clearly not, and unsure, with a short reason each and the link. Only approve or reject after I confirm.' },
]

const visible = (tool: Tool, me: Account) => !tool.needs || can(me, tool.needs[0], tool.needs[1])

function describe(tool: Tool) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: { type: 'object', properties: tool.props || {}, required: tool.required || [] },
    annotations: {
      title: tool.title,
      readOnlyHint: tool.kind === 'read',
      destructiveHint: tool.kind === 'delete',
      openWorldHint: false,
    },
  }
}

async function callTool(params: Args, me: Account) {
  const tool = byName.get(String(params?.name))
  const text = (value: string, isError = false) => ({ content: [{ type: 'text', text: value }], isError })
  if (!tool || !visible(tool, me)) return text(`There is no tool called ${params?.name} for this account.`, true)

  const args = (params.arguments || {}) as Args
  const missing = (tool.required || []).filter(k => args[k] === undefined || args[k] === null || args[k] === '')
  if (missing.length) return text(`Missing: ${missing.join(', ')}`, true)

  let result: ReturnType<typeof text>
  try {
    const value = await tool.run(args, me)
    const out = typeof value === 'string' ? value : JSON.stringify(value ?? null)
    result = out.length > MAX_RESULT_CHARS
      ? text(`That answer is too long to return in one go (${Math.round(out.length / 1000)}k characters). Ask for less: a shorter date range, one game, or a smaller limit.`, tool.kind === 'read')
      : text(out)
  } catch (err) {
    if (!(err instanceof ToolError)) console.error(`[mcp] ${tool.name}`, err)
    result = text(err instanceof ToolError ? err.message : 'Something went wrong in GameDrive running this. Try again, and if it keeps happening put it on the Feedback board.', true)
  }

  if (tool.kind !== 'read') {
    const { error } = await db().from('mcp_activity').insert({
      user_id: me.userId,
      tool: tool.title,
      detail: JSON.stringify(args).slice(0, 500),
      ok: !result.isError,
    })
    if (error) console.error('[mcp] could not log activity:', error.message)
  }
  return result
}

type Message = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Args }

/** The answer to one JSON-RPC message, or null for notifications. */
export async function handleMessage(message: Message, me: Account) {
  const { id, method, params } = message
  if (id === undefined || id === null || !method) return null
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result })
  switch (method) {
    case 'initialize': {
      const asked = String(params?.protocolVersion || '')
      return ok({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'gamedrive', title: 'GameDrive', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: TOOLS.filter(t => visible(t, me)).map(describe) })
    case 'tools/call':
      return ok(await callTool(params || {}, me))
    case 'prompts/list':
      return ok({ prompts: PROMPTS.map(({ name, title, description }) => ({ name, title, description })) })
    case 'prompts/get': {
      const prompt = PROMPTS.find(p => p.name === params?.name)
      if (!prompt) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown prompt' } }
      return ok({ description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: prompt.text } }] })
    }
    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
  }
}
