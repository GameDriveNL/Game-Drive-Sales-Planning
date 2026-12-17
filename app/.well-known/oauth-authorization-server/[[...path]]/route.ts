import { NextResponse } from 'next/server'
import { trace } from '@/lib/mcp/trace'

export const dynamic = 'force-dynamic'

/** OAuth server description for the Claude connector (RFC 8414). */
export async function GET(request: Request) {
  await trace('server metadata', request, { path: new URL(request.url).pathname })
  const origin = new URL(request.url).origin
  return NextResponse.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/mcp/authorize`,
      token_endpoint: `${origin}/api/mcp/oauth/token`,
      registration_endpoint: `${origin}/api/mcp/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    },
    { headers: { 'Access-Control-Allow-Origin': '*' } }
  )
}
