/**
 * The signed in side of the Claude connector: approving a connection on
 * /mcp/authorize, and listing or ending connections on Settings > Claude.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/api-auth'
import { getServerSupabase } from '@/lib/supabase'
import { CODE_TTL_S, getOauthClient, hash, newSecret } from '@/lib/mcp/auth'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const caller = await requireUser()
  if (caller instanceof NextResponse) return caller
  const db = getServerSupabase()
  const everyone = caller.profile.role === 'superadmin'

  let tokens = db.from('mcp_tokens').select('id, user_id, client_name, created_at, last_used_at').order('created_at', { ascending: false }).limit(100)
  let activity = db.from('mcp_activity').select('id, user_id, tool, detail, ok, created_at').order('created_at', { ascending: false }).limit(50)
  if (!everyone) {
    tokens = tokens.eq('user_id', caller.userId)
    activity = activity.eq('user_id', caller.userId)
  }
  const [t, a] = await Promise.all([tokens, activity])
  if (t.error || a.error) return NextResponse.json({ error: (t.error || a.error)!.message }, { status: 500 })

  const ids = Array.from(new Set([...(t.data || []), ...(a.data || [])].map(r => r.user_id as string)))
  const names: Record<string, string> = {}
  if (ids.length) {
    const { data } = await db.from('user_profiles').select('id, email, display_name').in('id', ids)
    for (const p of data || []) names[p.id] = p.display_name || p.email
  }
  const { data: routine } = await db.from('service_settings').select('value').eq('key', 'claude_routine_last_run').maybeSingle()
  return NextResponse.json({
    routine: (routine?.value as { at?: string; summary?: string } | null) || null,
    connections: (t.data || []).map(r => ({ ...r, person: names[r.user_id] || '' })),
    activity: (a.data || []).map(r => ({ ...r, person: names[r.user_id] || '' })),
  })
}

/** Approves a connection and answers with the address to send the browser back to. */
export async function POST(request: NextRequest) {
  const caller = await requireUser()
  if (caller instanceof NextResponse) return caller
  if (request.headers.get('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  const clientId = String(body?.client_id || '')
  const redirectUri = String(body?.redirect_uri || '')
  const challenge = String(body?.code_challenge || '')

  const client = await getOauthClient(clientId)
  if (!client || !client.redirect_uris.includes(redirectUri)) {
    return NextResponse.json({ error: 'This sign in link is not valid. Start again from Claude.' }, { status: 400 })
  }
  if (body?.code_challenge_method !== 'S256' || !/^[\w-]{43,128}$/.test(challenge)) {
    return NextResponse.json({ error: 'This sign in link is incomplete. Start again from Claude.' }, { status: 400 })
  }

  const code = newSecret('gdcode')
  const db = getServerSupabase()
  await db.from('mcp_oauth_codes').delete().lt('expires_at', new Date().toISOString())
  const { error } = await db.from('mcp_oauth_codes').insert({
    code_hash: hash(code),
    client_id: clientId,
    user_id: caller.userId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    expires_at: new Date(Date.now() + CODE_TTL_S * 1000).toISOString(),
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const back = new URL(redirectUri)
  back.searchParams.set('code', code)
  if (body.state) back.searchParams.set('state', String(body.state))
  // Says which server this answer is from (RFC 9207). Must equal `issuer` in the server metadata.
  back.searchParams.set('iss', request.nextUrl.origin)
  return NextResponse.json({ redirect: back.toString() })
}

export async function DELETE(request: NextRequest) {
  const caller = await requireUser()
  if (caller instanceof NextResponse) return caller
  const id = request.nextUrl.searchParams.get('id') || ''
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  let query = getServerSupabase().from('mcp_tokens').delete().eq('id', id)
  if (caller.profile.role !== 'superadmin') query = query.eq('user_id', caller.userId)
  const { error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
