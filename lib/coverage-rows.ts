import { gzipSync } from 'zlib'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

type IdPage = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>

const MAX_ROWS = 50_000

/**
 * Every coverage row a query matches. Supabase returns at most 1,000 rows per request
 * whatever limit is asked for, so reports built on one request silently stop there.
 * The ids are found first (idPage must select 'id' and order by a stable key), then the
 * rows are read by id, which keeps wide columns out of the paged query so it doesn't time out.
 */
export async function fetchAllCoverageRows(
  supabase: SupabaseClient,
  idPage: (from: number, to: number) => IdPage,
  select: string,
): Promise<Record<string, unknown>[]> {
  const ids: string[] = []
  for (let start = 0; start < MAX_ROWS; start += 1000) {
    const { data, error } = await idPage(start, start + 999)
    if (error) throw new Error(error.message)
    ids.push(...(data || []).map(row => (row as { id: string }).id))
    if (!data || data.length < 1000) break
  }

  const rowsById = new Map<string, Record<string, unknown>>()
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200))
  for (let i = 0; i < chunks.length; i += 4) {
    const results = await Promise.all(chunks.slice(i, i + 4).map(chunk =>
      supabase.from('coverage_items').select(select).in('id', chunk)))
    for (const { data, error } of results) {
      if (error) throw new Error(error.message)
      for (const row of (data || []) as unknown as Record<string, unknown>[]) rowsById.set(String(row.id), row)
    }
  }
  return ids.map(id => rowsById.get(id)).filter((row): row is Record<string, unknown> => !!row)
}

/** JSON response, gzipped when it is big: Vercel refuses function responses over 4.5 MB */
export function largeJson(request: Request, body: unknown): Response {
  const json = JSON.stringify(body)
  if (json.length > 500_000 && (request.headers.get('accept-encoding') || '').includes('gzip')) {
    return new Response(new Uint8Array(gzipSync(json)), {
      headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' },
    })
  }
  return NextResponse.json(body)
}
