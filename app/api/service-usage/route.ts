import { NextResponse } from 'next/server'
import { requireFeature } from '@/lib/api-auth'
import { checkAllServices, type ServiceStatus } from '@/lib/service-usage'

export const dynamic = 'force-dynamic'

// Apify and Tavily are asked over the network, so keep the answer for ten minutes
// instead of asking on every page load
let cache: { at: number; checked: ServiceStatus[] } | null = null
const CACHE_MS = 10 * 60 * 1000

// GET /api/service-usage: which outside services are nearly or completely out of credits.
// Only people with API settings access see this (it names services and spend).
export async function GET() {
  const auth = await requireFeature('api_settings', 'view')
  if (auth instanceof NextResponse) return auth

  if (!cache || Date.now() - cache.at > CACHE_MS) {
    cache = { at: Date.now(), checked: await checkAllServices() }
  }
  const warnings = cache.checked.filter(s => s.level === 'near' || s.level === 'over')
  return NextResponse.json({ warnings, checked: cache.checked, checked_at: new Date(cache.at).toISOString() })
}
