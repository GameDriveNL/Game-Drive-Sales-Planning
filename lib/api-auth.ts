/**
 * Server side authorization for API route handlers.
 *
 * The middleware only proves that SOME user is signed in. Roles and feature
 * permissions used to be enforced in the browser only, so any signed in
 * account could call a route directly. These helpers make a route check who
 * is calling, using the same rules as the UI (lib/auth.ts resolveAccess).
 *
 * Usage:
 *   const auth = await requireFeature('api_settings', 'edit')
 *   if (auth instanceof NextResponse) return auth
 *
 * For routes that machines call as well as people (a server to server fetch
 * or a cron), use requireCronOr...(request, ...) which also accepts
 * `Authorization: Bearer <CRON_SECRET>`.
 */
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { AsyncLocalStorage } from 'async_hooks'
import { getServerSupabase } from '@/lib/supabase'
import { getAal, isMfaEnforced } from '@/lib/mfa'
import {
  hasAccess,
  type FeatureKey,
  type UserPermission,
  type UserProfile,
} from '@/lib/auth'

export interface Caller {
  userId: string
  profile: UserProfile
  permissions: UserPermission[]
}

type HeaderSource = { headers: { get: (name: string) => string | null } }

const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
const forbidden = () => NextResponse.json({ error: 'Forbidden' }, { status: 403 })

const actingUser = new AsyncLocalStorage<string>()

/**
 * Runs a route handler in process as this user, for the Claude connector, which
 * has already checked the user's token and has no session cookie.
 */
export function runAsUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return actingUser.run(userId, fn)
}

async function sessionUserId(): Promise<string | null> {
  const supabase = createRouteHandlerClient({ cookies })
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  // A password only session never counts once two-factor is on
  if (isMfaEnforced()) {
    const { data: { session } } = await supabase.auth.getSession()
    if (getAal(session?.access_token) !== 'aal2') return null
  }
  return user.id
}

/** Resolves the signed in, active, two-factor verified user, or null. */
export async function getCaller(): Promise<Caller | null> {
  const userId = actingUser.getStore() ?? (await sessionUserId())
  if (!userId) return null

  const admin = getServerSupabase()
  const [profileRes, permsRes] = await Promise.all([
    admin.from('user_profiles').select('*').eq('id', userId).single(),
    admin.from('user_permissions').select('*').eq('user_id', userId),
  ])
  const profile = profileRes.data as UserProfile | null
  if (!profile || !profile.is_active) return null

  return {
    userId,
    profile,
    permissions: (permsRes.data as UserPermission[]) || [],
  }
}

/** True when the request carries `Authorization: Bearer <CRON_SECRET>`. */
export function hasValidCronSecret(request: HeaderSource): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const header = request.headers.get('authorization') || ''
  const expected = `Bearer ${secret}`
  const a = Buffer.from(header)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Any active, two-factor verified user. */
export async function requireUser(): Promise<Caller | NextResponse> {
  const caller = await getCaller()
  return caller ?? unauthorized()
}

/** Superadmins only. */
export async function requireSuperAdmin(): Promise<Caller | NextResponse> {
  const caller = await getCaller()
  if (!caller) return unauthorized()
  return caller.profile.role === 'superadmin' ? caller : forbidden()
}

/** A user who holds at least `level` on `feature` (same rules as the UI). */
export async function requireFeature(
  feature: FeatureKey,
  level: 'view' | 'edit'
): Promise<Caller | NextResponse> {
  const caller = await getCaller()
  if (!caller) return unauthorized()
  return hasAccess(caller.profile, caller.permissions, feature, level) ? caller : forbidden()
}

/** Cron secret, or any active user. Returns null when the caller is the cron. */
export async function requireCronOrUser(
  request: HeaderSource
): Promise<Caller | NextResponse | null> {
  if (hasValidCronSecret(request)) return null
  return requireUser()
}

/** Cron secret, or a superadmin. Returns null when the caller is the cron. */
export async function requireCronOrSuperAdmin(
  request: HeaderSource
): Promise<Caller | NextResponse | null> {
  if (hasValidCronSecret(request)) return null
  return requireSuperAdmin()
}

/** Cron secret, or a user with the feature. Returns null for the cron. */
export async function requireCronOrFeature(
  request: HeaderSource,
  feature: FeatureKey,
  level: 'view' | 'edit'
): Promise<Caller | NextResponse | null> {
  if (hasValidCronSecret(request)) return null
  return requireFeature(feature, level)
}

/**
 * Client ids this user may see, or null when they may see every client
 * (superadmins and accounts with all_clients). Use it to filter list routes.
 */
export async function getAllowedClientIds(caller: Caller): Promise<string[] | null> {
  if (caller.profile.role === 'superadmin' || caller.profile.all_clients) return null
  const { data } = await getServerSupabase()
    .from('user_clients')
    .select('client_id')
    .eq('user_id', caller.userId)
  return (data || []).map((r: { client_id: string }) => r.client_id)
}

/**
 * For routes the middleware does not cover: refuses a client limited user who
 * names a client that is not theirs. `caller` is null for the cron.
 */
export async function refuseOtherClient(
  caller: Caller | null,
  clientId: unknown
): Promise<NextResponse | null> {
  if (!caller) return null
  const allowed = await getAllowedClientIds(caller)
  if (!allowed || (typeof clientId === 'string' && allowed.includes(clientId))) return null
  return forbidden()
}

/**
 * A client limited user may not put another client's Steam app id on a game:
 * synced Steam data follows that id.
 */
export async function refuseClaimedSteamApp(
  appId: unknown,
  gameId?: string
): Promise<NextResponse | null> {
  if (appId === undefined || appId === null || appId === '') return null
  const caller = await getCaller()
  if (!caller) return unauthorized()
  const allowed = await getAllowedClientIds(caller)
  if (!allowed) return null

  const id = String(appId)
  if (gameId) {
    const { data: game } = await getServerSupabase().from('games').select('steam_app_id').eq('id', gameId).maybeSingle()
    if (game && String(game.steam_app_id) === id) return null // unchanged
  }
  // Only the plain form, so the same app cannot be written two ways
  if (!/^[1-9][0-9]*$/.test(id)) {
    return NextResponse.json({ error: 'The Steam app id must be a number' }, { status: 400 })
  }
  const { data, error } = await getServerSupabase().from('games').select('client_id').eq('steam_app_id', id)
  if (error) return NextResponse.json({ error: 'Could not check the Steam app id' }, { status: 503 })
  if ((data || []).some((g: { client_id: string }) => !allowed.includes(g.client_id))) {
    return NextResponse.json({ error: 'That Steam app id belongs to another client' }, { status: 403 })
  }
  return null
}

/** Headers for server to server calls into routes guarded by the cron secret. */
export function cronAuthHeaders(): Record<string, string> {
  const secret = process.env.CRON_SECRET
  return secret ? { Authorization: `Bearer ${secret}` } : {}
}
