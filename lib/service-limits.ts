/**
 * Records when an outside service says we are out of quota or rate limited, so the warning
 * banner (see app/api/service-usage) can tell people. Gemini and the YouTube Data API give no
 * way to read how much quota is left, so the only signal is the error they send back.
 *
 * Best effort: this must never throw, and it writes at most one row per service every 10
 * minutes per server instance, so a long failing run cannot flood the table.
 */
import { getServerSupabase } from '@/lib/supabase'

export type LimitedService = 'gemini' | 'youtube' | 'tavily' | 'twitch'

const lastRecorded = new Map<string, number>()
const THROTTLE_MS = 10 * 60 * 1000

/** True when an HTTP status or error text means "quota used up" or "slow down". */
export function looksLikeLimit(status: number | null | undefined, text: string | null | undefined): boolean {
  if (status === 429) return true
  const t = (text || '').toLowerCase()
  return status === 402 || /quota|rate.?limit|resource_exhausted|too many requests|usage limit|exceeded your|credits are depleted/.test(t)
}

export async function recordServiceLimit(service: LimitedService, status: number | null, text: string): Promise<void> {
  try {
    const now = Date.now()
    if (now - (lastRecorded.get(service) || 0) < THROTTLE_MS) return
    lastRecorded.set(service, now)
    await getServerSupabase().from('scanner_errors').insert({
      scanner: `${service}-api`,
      target: null,
      category: 'rate_limit',
      http_status: status,
      message: text.substring(0, 200),
      context: {},
      created_at: new Date().toISOString(),
    })
  } catch { /* never throw from here */ }
}
