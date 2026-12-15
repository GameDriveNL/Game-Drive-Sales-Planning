import { NextResponse } from 'next/server'
import { getServerSupabase } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

// Free Supabase plan allows 500 MB. After moving to Pro (8 GB), set
// DATABASE_LIMIT_MB=8192 in the environment so the banner follows the new limit.
const DEFAULT_LIMIT_MB = 500

// GET /api/database-usage: how full the database is, for the warning banner
export async function GET() {
  const { data, error } = await getServerSupabase().rpc('get_database_size_bytes')
  if (error) return NextResponse.json({ error: 'Could not read the database size' }, { status: 500 })

  const limitMb = Number(process.env.DATABASE_LIMIT_MB) > 0 ? Number(process.env.DATABASE_LIMIT_MB) : DEFAULT_LIMIT_MB
  const usedMb = Math.round(Number(data) / 1024 / 1024)
  const percent = Math.round((usedMb / limitMb) * 100)
  const level = percent >= 100 ? 'over' : percent >= 80 ? 'near' : 'ok'

  return NextResponse.json(
    { used_mb: usedMb, limit_mb: limitMb, percent, level },
    { headers: { 'Cache-Control': 'private, max-age=300' } }
  )
}
