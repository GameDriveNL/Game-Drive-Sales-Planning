/**
 * The assistant's database queries are planned by a language model from what
 * the user typed and run with the service role, so nothing in a plan is
 * trusted: only the documented tables, plain columns, and never a secret.
 */

/** The tables described in lib/chatbot-schema.ts */
const TABLES = new Set([
  'clients', 'games', 'products', 'platforms', 'sales', 'platform_events', 'unified_performance_view',
  'coverage_items', 'outlets', 'coverage_keywords', 'coverage_campaigns', 'calendar_versions',
])

const SECRET = /(^|_)(api_key|publisher_key|password|secret|token)$/
const NAME = /^[a-z0-9_]+$/
/** `table(columns)`, optionally `alias:table!inner(columns)` */
const EMBED = /^(?:[a-z0-9_]+:)?([a-z0-9_]+)(?:!inner|!left)?\((.*)\)$/
/** Words PostgREST reads as request parameters, not columns */
const RESERVED = new Set(['select', 'or', 'and', 'not', 'order', 'limit', 'offset', 'columns', 'on_conflict'])

const isColumn = (name: string) => NAME.test(name) && !SECRET.test(name) && !RESERVED.has(name)

/** Splits on commas that are not inside brackets */
function splitList(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const char of list) {
    if (char === '(') depth++
    if (char === ')') depth--
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
    } else {
      current += char
    }
  }
  parts.push(current)
  return parts.map((part) => part.trim()).filter(Boolean)
}

function isAllowedSelect(list: string, depth = 0): boolean {
  if (depth > 3) return false
  const parts = splitList(list)
  if (parts.length === 0) return false
  return parts.every((part) => {
    if (part === '*' || part === 'count') return true
    const embed = EMBED.exec(part.replace(/\s+(?=\()/g, ''))
    if (embed) return TABLES.has(embed[1]) && isAllowedSelect(embed[2], depth + 1)
    return isColumn(part)
  })
}

/** A column, or a column of an embedded table such as `outlets.name` */
function isAllowedReference(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const parts = value.split('.')
  return parts.length <= 2 && parts.every(isColumn)
}

/** Why a planned query may not run, or null when it may. */
export function checkQuerySpec(spec: {
  table?: unknown
  select?: unknown
  filters?: { column?: unknown }[]
  order?: { column?: unknown }
}): string | null {
  if (typeof spec.table !== 'string' || !TABLES.has(spec.table)) return 'That table is not available to the assistant'
  if (typeof spec.select !== 'string' || !isAllowedSelect(spec.select)) return 'Those columns are not available to the assistant'
  if (spec.filters !== undefined && spec.filters !== null) {
    if (!Array.isArray(spec.filters) || !spec.filters.every((f) => isAllowedReference(f?.column))) {
      return 'That filter is not available to the assistant'
    }
  }
  if (spec.order && !isAllowedReference(spec.order.column)) return 'That ordering is not available to the assistant'
  return null
}

/** Removes secret columns, which `*` would otherwise bring along. */
export function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SECRET.test(key))
      .map(([key, inner]) => [key, withoutSecrets(inner)])
  )
}
