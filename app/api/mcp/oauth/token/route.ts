import { NextResponse } from 'next/server'
import { exchangeCode, refreshTokens } from '@/lib/mcp/auth'
import { trace } from '@/lib/mcp/trace'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'no-store' }
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers })

export async function POST(request: Request) {
  let form: URLSearchParams
  try {
    form = new URLSearchParams(await request.text())
  } catch {
    return fail('invalid_request')
  }
  const get = (key: string) => form.get(key) || ''
  await trace('token', request, { grant_type: get('grant_type'), fields: Array.from(form.keys()), client_id: get('client_id'), redirect_uri: get('redirect_uri'), content_type: request.headers.get('content-type') })
  try {
    if (get('grant_type') === 'authorization_code') {
      const tokens = await exchangeCode(get('code'), get('client_id'), get('redirect_uri'), get('code_verifier'))
      return tokens ? NextResponse.json(tokens, { headers }) : fail('invalid_grant')
    }
    if (get('grant_type') === 'refresh_token') {
      const tokens = await refreshTokens(get('refresh_token'), get('client_id'))
      return tokens ? NextResponse.json(tokens, { headers }) : fail('invalid_grant')
    }
  } catch (err) {
    console.error('[mcp token]', err)
    return fail('server_error', 500)
  }
  return fail('unsupported_grant_type')
}
