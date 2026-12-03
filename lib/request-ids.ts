/**
 * Reads every field a request carries, however it is sent, so a client
 * restriction does not depend on the shape of the request.
 *
 * Edge safe: no Node APIs.
 */
import type { NextRequest } from 'next/server'

/** Stays under the body size Next.js buffers for middleware. */
export const MAX_CHECKED_BODY_BYTES = 8_000_000

export type Entries = [string, unknown][]

export type RequestFields =
  /** `items` are the top level objects of the body: one, or each of an array */
  | { query: Entries; items: Entries[] }
  | { problem: 'too_large' | 'unreadable' }

/** Parsed JSON, or undefined when the text is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

export async function readRequestFields(req: NextRequest): Promise<RequestFields> {
  // Every value, because handlers read the first of a repeated parameter
  const query: Entries = []
  req.nextUrl.searchParams.forEach((value, key) => query.push([key, value]))

  const method = req.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || !req.body) {
    return { query, items: [] }
  }
  if (Number(req.headers.get('content-length') || 0) > MAX_CHECKED_BODY_BYTES) {
    return { problem: 'too_large' }
  }

  try {
    const bytes = await req.clone().arrayBuffer()
    if (bytes.byteLength > MAX_CHECKED_BODY_BYTES) return { problem: 'too_large' }
    if (bytes.byteLength === 0) return { query, items: [] }

    // JSON first, whatever the content type says: handlers parse it regardless
    const json = parseJson(new TextDecoder().decode(bytes))
    if (json !== undefined) {
      const list = Array.isArray(json) ? json : [json]
      if (!list.every(isObject)) return { problem: 'unreadable' }
      return { query, items: list.map((item) => Object.entries(item)) }
    }

    const type = req.headers.get('content-type') || ''
    if (!/multipart\/form-data|application\/x-www-form-urlencoded/i.test(type)) {
      return { problem: 'unreadable' }
    }
    const form = await new Response(bytes, { headers: { 'content-type': type } }).formData()
    const entries: Entries = []
    form.forEach((value, key) => {
      // File contents are data for the route, not a way to name a client
      entries.push([key, typeof value === 'string' ? value : '[file]'])
    })
    return { query, items: [entries] }
  } catch {
    return { problem: 'unreadable' }
  }
}
