/**
 * The Claude connector. Added in Claude as a custom connector with this URL.
 * Every request carries a bearer token for one GameDrive user (lib/mcp/auth.ts).
 */
import { NextResponse } from 'next/server'
import { accountForRequest } from '@/lib/mcp/auth'
import { handleMessage } from '@/lib/mcp/server'
import { trace } from '@/lib/mcp/trace'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

function unauthorized(request: Request) {
  const origin = new URL(request.url).origin
  return NextResponse.json(
    { error: 'invalid_token' },
    { status: 401, headers: { 'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp"` } }
  )
}

export async function POST(request: Request) {
  let me
  try {
    me = await accountForRequest(request)
  } catch (err) {
    console.error('[mcp] auth', err)
    return NextResponse.json({ error: 'temporarily_unavailable' }, { status: 503 })
  }
  await trace('mcp', request, { signed_in: !!me, has_token: !!request.headers.get('authorization') })
  if (!me) return unauthorized(request)

  const body = await request.json().catch(() => undefined)
  if (body === undefined || body === null || typeof body !== 'object') {
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 })
  }

  if (Array.isArray(body)) {
    if (body.length > 20) return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Too many messages at once' } }, { status: 400 })
    const answers = []
    for (const message of body) {
      const answer = await handleMessage(message, me)
      if (answer) answers.push(answer)
    }
    return answers.length ? NextResponse.json(answers) : new Response(null, { status: 202 })
  }

  const answer = await handleMessage(body, me)
  return answer ? NextResponse.json(answer) : new Response(null, { status: 202 })
}

// No server initiated stream and no sessions to end
async function notAllowed(request: Request) {
  await trace('mcp other', request, { has_token: !!request.headers.get('authorization') })
  // Someone probing without a token needs to be told how to sign in
  if (!(await accountForRequest(request).catch(() => null))) return unauthorized(request)
  return new Response(null, { status: 405, headers: { Allow: 'POST' } })
}
export const GET = notAllowed
export const DELETE = notAllowed
