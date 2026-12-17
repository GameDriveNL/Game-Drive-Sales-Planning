import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/** Tells Claude where to sign in for /api/mcp (RFC 9728). */
export async function GET(request: Request) {
  const origin = new URL(request.url).origin
  return NextResponse.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      resource_name: 'GameDrive',
    },
    { headers: { 'Access-Control-Allow-Origin': '*' } }
  )
}
