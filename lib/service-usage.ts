/**
 * Works out which outside services are running out of credits or quota, for the warning banner.
 *
 *   Apify   the account reports money used against the monthly cap, so this is exact.
 *   Tavily  has a usage endpoint (credits used against the plan), so this is exact.
 *   Gemini and YouTube give no way to read what is left. The only signal is an error saying
 *           the quota is gone, which lib/service-limits.ts records, so this one says
 *           "hit its limit in the last 24 hours" and is not a percentage.
 *
 * A check that cannot run reports level 'unknown' and is never shown as a warning, so a
 * provider outage does not turn into a false alarm.
 */
import { getServerSupabase } from '@/lib/supabase'
import { checkApifyCredits } from '@/lib/apify-utils'
import { claudeRoutineIsRunning } from '@/lib/claude-routine'

export type UsageLevel = 'ok' | 'near' | 'over' | 'unknown'

export interface ServiceStatus {
  service: string
  label: string
  level: UsageLevel
  detail: string
  link?: string
}

const NEAR_PERCENT = 80

function levelFor(used: number, limit: number): UsageLevel {
  if (!(limit > 0)) return 'unknown'
  const percent = (used / limit) * 100
  if (percent >= 100) return 'over'
  if (percent >= NEAR_PERCENT) return 'near'
  return 'ok'
}

async function readKey(serviceName: string): Promise<string | null> {
  const { data } = await getServerSupabase()
    .from('service_api_keys').select('api_key').eq('service_name', serviceName).eq('is_active', true).maybeSingle()
  return (data?.api_key as string | undefined) || null
}

async function checkApify(): Promise<ServiceStatus> {
  const base = { service: 'apify', label: 'Apify', link: 'https://console.apify.com/billing' }
  try {
    const supabase = getServerSupabase()
    const key = await readKey('apify')
    if (!key) return { ...base, level: 'unknown', detail: 'No Apify key set' }
    const info = await checkApifyCredits(key, 0)
    if (info.remainingUsd === null || !info.limitUsd) {
      return { ...base, level: 'unknown', detail: info.error || 'Could not read Apify usage' }
    }

    const { data: floorRow } = await supabase.from('service_settings').select('value').eq('key', 'apify_monthly_usd_safety_floor').maybeSingle()
    const floor = Number(floorRow?.value ?? 0)
    const spent = info.spentUsd ?? 0
    const left = info.remainingUsd
    const summary = `$${spent.toFixed(2)} of $${info.limitUsd.toFixed(2)} used this month, $${left.toFixed(2)} left`

    // Below the safety floor the scanners already refuse to run (see checkApifyDailyBudget)
    if (left <= 0) return { ...base, level: 'over', detail: `${summary}. Apify scans are stopped.` }
    if (floor > 0 && left < floor) {
      return { ...base, level: 'over', detail: `${summary}. Apify scans are paused below the $${floor.toFixed(2)} safety floor.` }
    }
    return { ...base, level: levelFor(spent, info.limitUsd), detail: summary }
  } catch (e) {
    return { ...base, level: 'unknown', detail: e instanceof Error ? e.message : 'Check failed' }
  }
}

async function checkTavily(): Promise<ServiceStatus> {
  const base = { service: 'tavily', label: 'Tavily', link: 'https://app.tavily.com/account/billing' }
  try {
    const key = await readKey('tavily')
    if (!key) return { ...base, level: 'unknown', detail: 'No Tavily key set' }
    const res = await fetch('https://api.tavily.com/usage', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) return { ...base, level: 'unknown', detail: `Tavily usage check returned ${res.status}` }
    const json = await res.json() as {
      key?: { usage?: number; limit?: number | null }
      account?: { plan_usage?: number; plan_limit?: number | null }
    }
    // Prefer the plan wide figure, fall back to this key's own limit
    const planLimit = Number(json.account?.plan_limit ?? 0)
    const used = planLimit > 0 ? Number(json.account?.plan_usage ?? 0) : Number(json.key?.usage ?? 0)
    const limit = planLimit > 0 ? planLimit : Number(json.key?.limit ?? 0)
    if (!(limit > 0)) return { ...base, level: 'unknown', detail: 'Tavily reports no usage limit' }
    return {
      ...base,
      level: levelFor(used, limit),
      detail: `${used.toLocaleString('en-US')} of ${limit.toLocaleString('en-US')} credits used this period`,
    }
  } catch (e) {
    return { ...base, level: 'unknown', detail: e instanceof Error ? e.message : 'Check failed' }
  }
}

// Services whose remaining quota cannot be read: look for "quota used up" errors from the last day
async function checkRecentLimits(): Promise<ServiceStatus[]> {
  const labels: Record<string, { label: string; link: string }> = {
    'gemini-api': { label: 'Gemini AI', link: 'https://aistudio.google.com/app/usage' },
    'youtube-api': { label: 'YouTube Data API', link: 'https://console.cloud.google.com/apis/dashboard' },
  }
  try {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
    const { data } = await getServerSupabase()
      .from('scanner_errors').select('scanner, created_at, message')
      .eq('category', 'rate_limit').gte('created_at', since).limit(500)
    const seen = new Map<string, { n: number; last: string; message: string }>()
    for (const row of data || []) {
      const key = String(row.scanner)
      const at = String(row.created_at)
      const cur = seen.get(key) || { n: 0, last: '', message: '' }
      const newest = at > cur.last
      seen.set(key, { n: cur.n + 1, last: newest ? at : cur.last, message: newest ? String(row.message || '') : cur.message })
    }
    return Array.from(seen.entries()).map(([scanner, v]) => {
      const meta = labels[scanner] || { label: scanner.split('-').join(' '), link: '' }
      const status: ServiceStatus = {
        service: scanner,
        label: meta.label,
        level: 'over',
        detail: `Said its quota or rate limit was reached ${v.n} time${v.n === 1 ? '' : 's'} in the last 24 hours. The remaining amount cannot be read from here.`,
        link: meta.link || undefined,
      }
      if (scanner === 'gemini-api' && /credits are depleted|"code":\s*402/.test(v.message)) {
        status.detail = 'The prepaid AI credit is used up, so new coverage is not being scored. Add credit in Google AI Studio (this is not Google storage or Google One). Scoring starts again by itself within 15 minutes.'
        status.link = 'https://aistudio.google.com/projects'
      } else if (scanner === 'youtube-api') {
        status.detail = 'YouTube said the free daily search limit was reached. It resets every day and more cannot be bought.'
      }
      return status
    })
  } catch {
    return []
  }
}

export async function checkAllServices(): Promise<ServiceStatus[]> {
  const [apify, tavily, limits, claude] = await Promise.all([checkApify(), checkTavily(), checkRecentLimits(), claudeRoutineIsRunning()])
  const all = [apify, tavily, ...limits]
  if (!claude) return all
  // While Claude does the scoring and press search, running out of these two is nothing to act on
  return all.map(s => s.service === 'tavily' || s.service === 'gemini-api'
    ? { ...s, level: 'ok' as const, detail: 'Not needed at the moment: the daily Claude routine does this work.' }
    : s)
}
