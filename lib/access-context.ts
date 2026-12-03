/**
 * Loads what a signed in user may do, and enforces lib/access-policy.ts.
 * Runs in the middleware (Edge runtime), so it only uses fetch.
 *
 * Reads user_profiles, user_permissions and user_clients through the
 * Supabase REST API with the service role key, and caches the answer for a
 * minute per user so requests do not each pay a round trip. Role changes
 * therefore take effect within about 60 seconds.
 */
import { NextRequest, NextResponse } from 'next/server'
import { hasAccess, type UserPermission, type UserProfile } from '@/lib/auth'
import { findPolicy, type PolicyFeature } from '@/lib/access-policy'
import { checkClientRequest } from '@/lib/access-rules'

interface AccessContext {
  profile: Pick<UserProfile, 'role' | 'is_active' | 'all_clients'> | null
  permissions: UserPermission[]
  clientIds: Set<string>
}

const CONTEXT_TTL_MS = 60_000
const contextCache = new Map<string, { at: number; value: AccessContext }>()

async function rest<T>(path: string): Promise<T> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase service role not configured')
  const res = await fetch(`${url}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`Supabase REST ${res.status}`)
  return res.json() as Promise<T>
}

async function loadContext(userId: string): Promise<AccessContext> {
  const hit = contextCache.get(userId)
  if (hit && Date.now() - hit.at < CONTEXT_TTL_MS) return hit.value

  const id = encodeURIComponent(userId)
  const [profiles, permissions, clients] = await Promise.all([
    rest<AccessContext['profile'][]>(`user_profiles?id=eq.${id}&select=role,is_active,all_clients`),
    rest<UserPermission[]>(`user_permissions?user_id=eq.${id}&select=feature,access_level`),
    rest<{ client_id: string }[]>(`user_clients?user_id=eq.${id}&select=client_id`),
  ])

  const value: AccessContext = {
    profile: profiles[0] ?? null,
    permissions,
    clientIds: new Set(clients.map((c) => c.client_id)),
  }
  if (contextCache.size > 500) contextCache.clear()
  contextCache.set(userId, { at: Date.now(), value })
  return value
}

const deny = (status: number, error: string, code: string) =>
  NextResponse.json({ error, code }, { status })

function featureAllowed(
  ctx: AccessContext,
  feature: PolicyFeature,
  level: 'view' | 'edit'
): boolean {
  if (!ctx.profile) return false
  if (feature === 'superadmin') return ctx.profile.role === 'superadmin'
  if (feature === 'any') return true
  return hasAccess(ctx.profile as UserProfile, ctx.permissions, feature, level)
}

/**
 * Returns a response to stop the request, or null to let it through.
 * Call only for signed in, two-factor verified users on /api paths.
 */
export async function enforceApiAccess(
  req: NextRequest,
  userId: string
): Promise<NextResponse | null> {
  const policy = findPolicy(req.nextUrl.pathname)

  let ctx: AccessContext
  try {
    ctx = await loadContext(userId)
  } catch (err) {
    console.error('[access] could not load user access:', err)
    return deny(503, 'Access check unavailable', 'access_unavailable')
  }

  if (!ctx.profile || !ctx.profile.is_active) {
    return deny(403, 'Account is not active', 'inactive')
  }
  // Superadmins manage users and clients, so they are never client restricted
  if (ctx.profile.role === 'superadmin') return null

  // Not listed: superadmin only until someone adds it to access-policy.ts
  if (!policy) {
    return deny(403, 'This route is not in the access policy', 'no_policy')
  }

  const method = req.method.toUpperCase()
  const isRead =
    method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ||
    (policy.readPost === true && method === 'POST')
  const feature = isRead ? policy.read : policy.write
  if (!featureAllowed(ctx, feature, isRead ? 'view' : 'edit')) {
    return deny(403, 'You do not have access to this', 'forbidden')
  }

  // Client restrictions only apply to users without all_clients
  if (ctx.profile.all_clients) return null

  const scope = policy.scope
  if (scope === 'shared') return null
  if (scope === 'unrestricted') {
    return deny(403, 'Not available for client restricted accounts', 'client_restricted')
  }
  if (scope === 'filtered' && (method === 'GET' || method === 'HEAD')) return null

  // scope is `client` (or `filtered` with a write): the rule for this route
  // says what the request must name, and every record it names is traced
  try {
    const verdict = await checkClientRequest(req, req.nextUrl.pathname, ctx.clientIds, rest)
    return verdict.ok ? null : deny(verdict.status, verdict.error, verdict.code)
  } catch (err) {
    console.error('[access] could not check client scope:', err)
    return deny(503, 'Access check unavailable', 'access_unavailable')
  }
}
