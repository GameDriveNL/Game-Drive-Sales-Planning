/**
 * Sign in for the Claude connector (/api/mcp).
 *
 * Claude connects with OAuth: the person signs in to GameDrive in their browser,
 * presses Allow, and Claude gets tokens for that one person. Every tool call then
 * runs with that person's role, permissions and clients, read fresh from the
 * database. Only hashes of codes and tokens are stored.
 */
import { createHash, randomBytes } from 'crypto'
import { getServerSupabase } from '@/lib/supabase'
import { hasAccess, type FeatureKey, type UserPermission, type UserProfile } from '@/lib/auth'

export const ACCESS_TTL_S = 24 * 60 * 60
export const CODE_TTL_S = 5 * 60
/** A refresh answer can be lost on the way back, so the previous refresh token works this long */
const REFRESH_GRACE_MS = 10 * 60 * 1000

export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString('base64url')}`

const CLAUDE_CALLBACKS = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
])

export const isClaudeCallback = (uri: string) => CLAUDE_CALLBACKS.has(uri)

/** Only Claude's own callbacks, or a program on the person's own computer (Claude Code). */
export function isAllowedRedirect(uri: string): boolean {
  if (CLAUDE_CALLBACKS.has(uri)) return true
  try {
    const url = new URL(uri)
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !url.username && !url.hash
  } catch {
    return false
  }
}

export function pkceMatches(verifier: string, challenge: string): boolean {
  return createHash('sha256').update(verifier).digest('base64url') === challenge
}

export async function getOauthClient(clientId: string) {
  const { data } = await getServerSupabase()
    .from('mcp_oauth_clients')
    .select('client_id, client_name, redirect_uris')
    .eq('client_id', clientId)
    .maybeSingle()
  return data as { client_id: string; client_name: string; redirect_uris: string[] } | null
}

function issue() {
  const access = newSecret('gda')
  const refresh = newSecret('gdr')
  return {
    access,
    refresh,
    row: {
      access_hash: hash(access),
      access_expires_at: new Date(Date.now() + ACCESS_TTL_S * 1000).toISOString(),
      refresh_hash: hash(refresh),
    },
    body: { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_S, refresh_token: refresh },
  }
}

export async function exchangeCode(code: string, clientId: string, redirectUri: string, verifier: string) {
  const db = getServerSupabase()
  // Deleting while reading makes the code single use
  const { data } = await db.from('mcp_oauth_codes').delete().eq('code_hash', hash(code)).select('*').maybeSingle()
  if (!data || data.client_id !== clientId || data.redirect_uri !== redirectUri) return null
  if (new Date(data.expires_at).getTime() < Date.now()) return null
  if (!verifier || !pkceMatches(verifier, data.code_challenge)) return null

  const client = await getOauthClient(clientId)
  const tokens = issue()
  const { error } = await db.from('mcp_tokens').insert({
    ...tokens.row,
    user_id: data.user_id,
    client_id: clientId,
    client_name: client?.client_name || 'Claude',
  })
  if (error) throw error
  return tokens.body
}

export async function refreshTokens(refresh: string, clientId: string) {
  const db = getServerSupabase()
  const h = hash(refresh)
  let { data: row } = await db.from('mcp_tokens').select('*').eq('refresh_hash', h).maybeSingle()
  let viaPrev = false
  if (!row) {
    const { data: prev } = await db.from('mcp_tokens').select('*').eq('prev_refresh_hash', h).maybeSingle()
    if (prev && prev.rotated_at && Date.now() - new Date(prev.rotated_at).getTime() < REFRESH_GRACE_MS) {
      row = prev
      viaPrev = true
    }
  }
  if (!row || row.client_id !== clientId) return null
  if (!(await loadAccount(row.user_id))) return null

  const tokens = issue()
  // Using the previous token again must not restart its grace period, or it would never expire
  const { data: updated, error } = await db.from('mcp_tokens')
    .update(viaPrev ? tokens.row : { ...tokens.row, prev_refresh_hash: h, rotated_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq(viaPrev ? 'prev_refresh_hash' : 'refresh_hash', h)
    .select('id')
  if (error) throw error
  if (!updated?.length) return null
  return tokens.body
}

export interface Account {
  userId: string
  profile: UserProfile
  permissions: UserPermission[]
  /** null = every client */
  clientIds: string[] | null
}

async function loadAccount(userId: string): Promise<Account | null> {
  const db = getServerSupabase()
  const [profileRes, permsRes, clientsRes] = await Promise.all([
    db.from('user_profiles').select('*').eq('id', userId).maybeSingle(),
    db.from('user_permissions').select('*').eq('user_id', userId),
    db.from('user_clients').select('client_id').eq('user_id', userId),
  ])
  if (profileRes.error || permsRes.error || clientsRes.error) throw new Error('Could not check this account')
  const profile = profileRes.data as UserProfile | null
  if (!profile || !profile.is_active) return null
  const all = profile.role === 'superadmin' || profile.all_clients
  return {
    userId,
    profile,
    permissions: (permsRes.data as UserPermission[]) || [],
    clientIds: all ? null : (clientsRes.data || []).map((r: { client_id: string }) => r.client_id),
  }
}

/** The person behind a request to /api/mcp, or null. */
export async function accountForRequest(request: Request): Promise<Account | null> {
  const match = /^Bearer\s+(gda_[\w-]+)$/i.exec(request.headers.get('authorization') || '')
  if (!match) return null
  const db = getServerSupabase()
  const { data: row } = await db
    .from('mcp_tokens')
    .select('id, user_id, access_expires_at, last_used_at')
    .eq('access_hash', hash(match[1]))
    .maybeSingle()
  if (!row || new Date(row.access_expires_at).getTime() < Date.now()) return null
  if (!row.last_used_at || Date.now() - new Date(row.last_used_at).getTime() > 5 * 60 * 1000) {
    await db.from('mcp_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', row.id)
  }
  return loadAccount(row.user_id)
}

export function can(account: Account, feature: FeatureKey, level: 'view' | 'edit'): boolean {
  return hasAccess(account.profile, account.permissions, feature, level)
}
