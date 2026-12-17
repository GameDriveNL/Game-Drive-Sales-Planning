/**
 * Building blocks for the Claude connector's tools.
 *
 * Most tools call the same API route handler the app's own pages call, through
 * `callRoute`, which first runs the same access check the middleware runs for a
 * signed in person. Tools that touch the database directly check the feature
 * and the client themselves with `need` and `requireClient`.
 */
import { NextRequest } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { runAsUser } from '@/lib/api-auth'
import { enforceApiAccess } from '@/lib/access-context'
import { withoutSecrets } from '@/lib/chatbot-guard'
import type { FeatureKey } from '@/lib/auth'
import { can, type Account } from '@/lib/mcp/auth'

export type Args = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Tool {
  name: string
  title: string
  description: string
  /** Feature and level a person needs to see this tool at all. Omit for everyone. */
  needs?: [FeatureKey, 'view' | 'edit']
  /** read changes nothing, write adds or edits, delete removes */
  kind: 'read' | 'write' | 'delete'
  props?: Record<string, object>
  required?: string[]
  run: (args: Args, me: Account) => Promise<unknown>
}

/** An error whose message is written for Claude to act on or pass to the person */
export class ToolError extends Error {}

export const db = () => getServerSupabase()

export const str = (description: string, extra: object = {}) => ({ type: 'string', description, ...extra })
export const num = (description: string) => ({ type: 'number', description })
export const bool = (description: string) => ({ type: 'boolean', description })
export const date = (description: string) => ({ type: 'string', description: `${description} (YYYY-MM-DD)` })
export const list = (description: string, items: object = { type: 'string' }) => ({ type: 'array', description, items })
export const obj = (properties: Record<string, object>, required: string[] = []) => ({ type: 'object', properties, required })

export function need(me: Account, feature: FeatureKey, level: 'view' | 'edit') {
  if (!can(me, feature, level)) throw new ToolError(`This person's GameDrive account does not have ${level} access to ${feature}. A GameDrive admin can change that in Settings > Users.`)
}

export function requireClient(me: Account, clientId: string | null | undefined) {
  if (me.clientIds === null) return
  if (!clientId || !me.clientIds.includes(clientId)) throw new ToolError('This person does not have access to that client.')
}

export async function gameClient(me: Account, gameId: string) {
  const { data, error } = await db().from('games').select('id, name, client_id').eq('id', gameId).maybeSingle()
  if (error) throw new ToolError(error.message)
  if (!data) throw new ToolError(`No game with id ${gameId}. Use list_games to find the id.`)
  requireClient(me, data.client_id)
  return data as { id: string; name: string; client_id: string }
}

export function checkDate(value: unknown, field: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(Date.parse(value))) {
    throw new ToolError(`${field} must be a date written as YYYY-MM-DD, got ${JSON.stringify(value)}`)
  }
  return value
}

/** Only the named keys that were actually given */
export function pick(args: Args, keys: string[]) {
  return Object.fromEntries(keys.filter(k => args[k] !== undefined).map(k => [k, args[k]]))
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type Handler = (request: NextRequest) => Promise<Response>

/* eslint-disable @typescript-eslint/no-explicit-any */
const ROUTES: Record<string, () => Promise<any>> = {
  'clients': () => import('@/app/api/clients/route'),
  'games': () => import('@/app/api/games/route'),
  'products': () => import('@/app/api/products/route'),
  'platforms': () => import('@/app/api/platforms/route'),
  'platform-events': () => import('@/app/api/platform-events/route'),
  'planning': () => import('@/app/api/planning/route'),
  'dashboard': () => import('@/app/api/dashboard/route'),
  'forecast': () => import('@/app/api/forecast/route'),
  'reports': () => import('@/app/api/reports/route'),
  'reports/data-table': () => import('@/app/api/reports/data-table/route'),
  'sales/predict': () => import('@/app/api/sales/predict/route'),
  'steam-wishlists': () => import('@/app/api/steam-wishlists/route'),
  'steam-bundles': () => import('@/app/api/steam-bundles/route'),
  'coverage-items': () => import('@/app/api/coverage-items/route'),
  'coverage-keywords': () => import('@/app/api/coverage-keywords/route'),
  'coverage-sources': () => import('@/app/api/coverage-sources/route'),
  'coverage-timeline': () => import('@/app/api/coverage-timeline/route'),
  'coverage/reception': () => import('@/app/api/coverage/reception/route'),
  'coverage-health/scanner-health': () => import('@/app/api/coverage-health/scanner-health/route'),
  'competitor-games': () => import('@/app/api/competitor-games/route'),
  'outlets': () => import('@/app/api/outlets/route'),
  'pr-insights': () => import('@/app/api/pr-insights/route'),
  'feedback': () => import('@/app/api/feedback/route'),
  'feedback/comments': () => import('@/app/api/feedback/comments/route'),
}

/** Calls one of the app's own API routes as this person. */
export async function callRoute(
  me: Account,
  method: Method,
  route: keyof typeof ROUTES & string,
  opts: { query?: Args; body?: unknown } = {}
): Promise<any> {
  const url = new URL(`https://platform.game-drive.nl/api/${route}`)
  for (const [key, value] of Object.entries(opts.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const init = opts.body === undefined
    ? { method }
    : { method, body: JSON.stringify(opts.body), headers: { 'content-type': 'application/json' } }

  const blocked = await enforceApiAccess(new NextRequest(url, init), me.userId)
  if (blocked) {
    const why = await blocked.json().catch(() => null)
    throw new ToolError(`GameDrive refused this: ${why?.error || blocked.status}`)
  }

  const handler = (await ROUTES[route]())[method] as Handler | undefined
  if (!handler) throw new ToolError(`${method} is not available for ${route}`)
  const response = await runAsUser(me.userId, () => handler(new NextRequest(url, init)))
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ToolError(data?.error || `GameDrive answered ${response.status}`)
  return withoutSecrets(data)
}
/* eslint-enable @typescript-eslint/no-explicit-any */
