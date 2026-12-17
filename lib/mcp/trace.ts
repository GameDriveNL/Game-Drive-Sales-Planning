import { getServerSupabase } from '@/lib/supabase'

/**
 * TEMPORARY: records each step of a Claude connection while a sign in problem is
 * being tracked down. Never pass codes, tokens or verifiers in here.
 */
export async function trace(step: string, request: Request, detail: Record<string, unknown> = {}) {
  try {
    await getServerSupabase().from('mcp_debug').insert({
      step,
      detail: { ua: request.headers.get('user-agent')?.slice(0, 200), method: request.method, ...detail },
    })
  } catch {
    // never let logging break a connection
  }
}
