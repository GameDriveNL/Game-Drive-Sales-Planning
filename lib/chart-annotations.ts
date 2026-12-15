/**
 * Chart annotations: notes on a date (launch, pre-order, a spike) shown on the
 * revenue and wishlist charts. Deliberately separate from PR annotations
 * (pr_annotations), at the client's request on feedback card de5900a8.
 */
export const ANNOTATION_TYPES = [
  { value: 'launch', label: 'Launch', color: '#7c3aed' },
  { value: 'pre_order', label: 'Pre-order', color: '#0891b2' },
  { value: 'sale', label: 'Sale', color: '#16a34a' },
  { value: 'update', label: 'Update or DLC', color: '#2563eb' },
  { value: 'event', label: 'Event or festival', color: '#db2777' },
  { value: 'spike', label: 'Spike', color: '#ea580c' },
  { value: 'other', label: 'Other', color: '#475569' }
] as const

export type AnnotationType = typeof ANNOTATION_TYPES[number]['value']

/** An annotation without a platform is about all of them */
export const ANNOTATION_PLATFORMS = ['Steam', 'PlayStation', 'Xbox', 'Nintendo', 'Epic', 'Other'] as const

export interface ChartAnnotation {
  id: string
  client_id: string
  game_id: string | null
  event_date: string
  annotation_type: AnnotationType
  title: string
  notes: string | null
  platform?: string | null
  source_name?: string | null
  game?: { name: string } | null
}

/** "Gallipoli, Steam": what an annotation is narrowed to, or an empty string */
export const annotationScope = (a: Pick<ChartAnnotation, 'game' | 'platform'>) =>
  [a.game?.name, a.platform].filter(Boolean).join(', ')

export const annotationType = (value: string) =>
  ANNOTATION_TYPES.find(t => t.value === value) || ANNOTATION_TYPES[ANNOTATION_TYPES.length - 1]

const toMs = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)

/**
 * Where a date sits on a chart whose points are `dates` (ascending, evenly
 * spaced on screen): a fractional point index, or null when outside the chart.
 * `lastSpanDays` is how long the final point covers (31 for monthly buckets).
 */
export function annotationPosition(dates: string[], date: string, lastSpanDays = 1): number | null {
  if (dates.length === 0) return null
  const at = toMs(date)
  const last = dates.length - 1
  if (at < toMs(dates[0]) || at >= toMs(dates[last]) + lastSpanDays * 86400000) return null
  for (let i = last; i >= 0; i--) {
    const start = toMs(dates[i])
    if (at >= start) {
      if (i === last) return last
      const span = toMs(dates[i + 1]) - start
      return span > 0 ? i + (at - start) / span : i
    }
  }
  return null
}

/** Annotations grouped by the chart point (bar) whose period they fall in */
export function bucketAnnotations(dates: string[], annotations: ChartAnnotation[], lastSpanDays = 1) {
  const buckets = new Map<number, ChartAnnotation[]>()
  for (const a of annotations) {
    const position = annotationPosition(dates, a.event_date, lastSpanDays)
    if (position === null) continue
    const index = Math.floor(position)
    buckets.set(index, [...(buckets.get(index) || []), a])
  }
  return buckets
}

/**
 * How many days the last point of a chart covers: monthly totals or single days.
 * Sales data trails by a day or two, so a note dated after a recent last day
 * (such as today's) still shows on that last point.
 */
export function lastSpanDays(dates: string[], now = new Date()) {
  if (dates.length === 0) return 1
  if (dates.length < 2 || !dates.every(d => d.slice(0, 10).endsWith('-01'))) {
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
    const trailing = Math.round((today - toMs(dates[dates.length - 1])) / 86400000)
    return trailing >= 1 && trailing <= 3 ? trailing + 1 : 1
  }
  const [year, month] = dates[dates.length - 1].split('-').map(Number)
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/**
 * The game a product belongs to, matched on name: the longest game name the
 * product name starts with. Null when no game matches.
 */
export function gameForProduct(games: { id: string; name: string }[], product: string): string | null {
  const name = product.toLowerCase()
  const match = games
    // Whole words only: the game "Go" is not part of "Golf Club"
    .filter(g => {
      const prefix = g.name.toLowerCase()
      const next = name.charAt(prefix.length)
      return name.startsWith(prefix) && next === next.toUpperCase() && next === next.toLowerCase() && !/\d/.test(next)
    })
    .sort((a, b) => b.name.length - a.name.length)[0]
  return match ? match.id : null
}
