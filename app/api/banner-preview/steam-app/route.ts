import { NextRequest, NextResponse } from 'next/server'
import { requireFeature } from '@/lib/api-auth'

// Name and capsule image of one game on Steam, for the Steam store preview.
// Needed server side: newer games keep their capsule under a hashed path that
// cannot be guessed from the App ID, and Steam's store API sends no CORS headers.
export async function GET(request: NextRequest) {
  const caller = await requireFeature('analytics', 'view')
  if (caller instanceof NextResponse) return caller

  const appId = request.nextUrl.searchParams.get('appid') || ''
  if (!/^\d{1,10}$/.test(appId)) {
    return NextResponse.json({ error: 'Invalid App ID' }, { status: 400 })
  }

  try {
    const res = await fetch(
      `https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic`,
      { signal: AbortSignal.timeout(8000), cache: 'no-store' }
    )
    if (!res.ok) return NextResponse.json({ error: 'Steam did not answer' }, { status: 502 })
    const json = await res.json()
    const entry = json?.[appId]
    if (!entry?.success || !entry.data) {
      return NextResponse.json({ found: false })
    }
    return NextResponse.json({
      found: true,
      name: entry.data.name || null,
      image: entry.data.header_image || null,
    })
  } catch {
    return NextResponse.json({ error: 'Steam did not answer' }, { status: 502 })
  }
}
