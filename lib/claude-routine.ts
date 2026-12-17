/**
 * The team can have Claude do the daily scoring and press search (Settings > Claude).
 * The routine checks in when it finishes, and while it has done so recently the paid
 * Gemini scoring and Tavily search stand by. If it stops, they take over again by themselves.
 */
import { getServerSupabase } from '@/lib/supabase'

const KEY = 'claude_routine_last_run'
const COUNTS_AS_RUNNING_MS = 36 * 60 * 60 * 1000

export async function claudeRoutineLastRun(): Promise<string | null> {
  const { data } = await getServerSupabase().from('service_settings').select('value').eq('key', KEY).maybeSingle()
  const at = (data?.value as { at?: string } | null)?.at
  return typeof at === 'string' ? at : null
}

export async function claudeRoutineIsRunning(): Promise<boolean> {
  try {
    const at = await claudeRoutineLastRun()
    return !!at && Date.now() - Date.parse(at) < COUNTS_AS_RUNNING_MS
  } catch {
    return false
  }
}

export async function markClaudeRoutineRun(summary: string) {
  const now = new Date().toISOString()
  const { error } = await getServerSupabase()
    .from('service_settings')
    .upsert({ key: KEY, value: { at: now, summary }, updated_at: now })
  if (error) throw new Error(error.message)
}
