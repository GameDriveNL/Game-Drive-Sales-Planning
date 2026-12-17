import { NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'
import { hash, isAllowedRedirect, isClaudeCallback, newSecret } from '@/lib/mcp/auth'
import { trace } from '@/lib/mcp/trace'

export const dynamic = 'force-dynamic'

/**
 * Dynamic client registration (RFC 7591). Open by design, as Claude registers itself
 * before anyone signs in. A registration grants nothing, and only Claude's own
 * callbacks or a program on the person's computer can be registered.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  const uris: unknown = body?.redirect_uris
  await trace('register', request, { body })
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every(u => typeof u === 'string' && u.length < 500 && isAllowedRedirect(u))) {
    return NextResponse.json({ error: 'invalid_redirect_uri', error_description: 'Only Claude can connect to GameDrive' }, { status: 400 })
  }

  const db = getServerSupabase()
  const redirectUris = Array.from(new Set(uris as string[])).sort()
  let client: { client_id: string; client_name: string; redirect_uris: string[] }

  if (redirectUris.every(isClaudeCallback)) {
    // Everyone who registers claude.ai gets the same client, so strangers cannot fill the table
    client = { client_id: `gdc_claude_${hash(redirectUris.join(' ')).slice(0, 32)}`, client_name: 'Claude', redirect_uris: redirectUris }
    const { error } = await db.from('mcp_oauth_clients').upsert(client, { onConflict: 'client_id', ignoreDuplicates: true })
    if (error) return NextResponse.json({ error: 'server_error' }, { status: 500 })
  } else {
    const local = () => db.from('mcp_oauth_clients').select('client_id').not('client_id', 'like', 'gdc_claude_%').limit(500)
    const { data: existing, error: listError } = await local()
    if (listError) return NextResponse.json({ error: 'server_error' }, { status: 500 })
    if ((existing || []).length >= 500) {
      // Make room by dropping old registrations that nobody ever signed in with
      const [tokens, codes] = await Promise.all([
        db.from('mcp_tokens').select('client_id'),
        db.from('mcp_oauth_codes').select('client_id'),
      ])
      if (tokens.error || codes.error) return NextResponse.json({ error: 'server_error' }, { status: 500 })
      const used = new Set([...(tokens.data || []), ...(codes.data || [])].map(r => r.client_id as string))
      const stale = (existing || []).map(r => r.client_id as string).filter(id => !used.has(id))
      const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString()
      for (let i = 0; i < stale.length; i += 100) {
        const { error } = await db.from('mcp_oauth_clients').delete().in('client_id', stale.slice(i, i + 100)).lt('created_at', cutoff)
        if (error) return NextResponse.json({ error: 'server_error' }, { status: 500 })
      }
      const { data: after } = await local()
      if ((after || []).length >= 500) return NextResponse.json({ error: 'temporarily_unavailable' }, { status: 429 })
    }
    const clientName = String(body.client_name || 'Claude').replace(/[<>&"'`\\]/g, '').slice(0, 80) || 'Claude'
    client = { client_id: newSecret('gdc'), client_name: clientName, redirect_uris: redirectUris }
    const { error } = await db.from('mcp_oauth_clients').insert(client)
    if (error) return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }

  return NextResponse.json(
    { ...client, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] },
    { status: 201 }
  )
}
