'use client'

import { useMemo, useState } from 'react'
import { format } from 'date-fns'
import { normalizeToLocalDate } from '@/lib/dateUtils'
import { annotationPosition, annotationScope, annotationType, lastSpanDays, type ChartAnnotation } from '@/lib/chart-annotations'
import styles from './DashboardTrendChart.module.css'

export interface DashboardTrend {
  from: string
  to: string
  revenue: { date: string; value: number }[]
  revenue_error: string | null
  wishlists: { has_data: boolean; total: number; total_is_calculated: boolean; series: { date: string; total: number }[] }
  wishlists_error: string | null
}

const RANGES = [
  { days: 30, label: '1 month' },
  { days: 60, label: '2 months' },
  { days: 90, label: '3 months' }
] as const

const W = 900
const H = 300
const PAD = { top: 16, right: 64, bottom: 44, left: 64 }
const plotW = W - PAD.left - PAD.right
const plotH = H - PAD.top - PAD.bottom

const money = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v)
const count = (v: number) => new Intl.NumberFormat('en-US').format(Math.round(v))
const compact = (v: number) => (v >= 1_000_000 ? `${+(v / 1_000_000).toFixed(1)}M` : v >= 1_000 ? `${+(v / 1_000).toFixed(1)}K` : String(Math.round(v)))
const label = (date: string) => format(normalizeToLocalDate(date), 'MMM d')

/** A round upper bound for an axis, so the gridlines fall on tidy numbers */
function niceMax(max: number) {
  if (max <= 0) return 1
  const magnitude = Math.pow(10, Math.floor(Math.log10(max)))
  const step = [1, 2, 2.5, 5, 10].find(s => s * magnitude >= max) || 10
  return step * magnitude
}

function addDays(date: string, n: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
}

export default function DashboardTrendChart({ trend, loading, annotations }: {
  trend: DashboardTrend | null
  loading: boolean
  annotations: ChartAnnotation[]
}) {
  const [days, setDays] = useState<30 | 60 | 90>(30)
  const [hoverDay, setHoverDay] = useState<number | null>(null)
  const [hoverNote, setHoverNote] = useState<string | null>(null)

  const model = useMemo(() => {
    if (!trend) return null
    const dates = Array.from({ length: days }, (_, i) => addDays(trend.to, i - (days - 1)))
    const revenueByDate = new Map(trend.revenue.map(r => [r.date.slice(0, 10), Number(r.value) || 0]))
    const wishlistByDate = new Map(trend.wishlists.series.map(r => [r.date, r.total]))
    const revenue = dates.map(d => revenueByDate.get(d) || 0)
    const wishlists = trend.wishlists.has_data ? dates.map(d => wishlistByDate.get(d) ?? 0) : []
    const hasRevenue = revenue.some(v => v > 0)
    const hasWishlists = wishlists.length > 0
    const revMax = niceMax(Math.max(...revenue))
    const wlMin = hasWishlists ? Math.min(...wishlists) : 0
    const wlMaxRaw = hasWishlists ? Math.max(...wishlists) : 0
    // The wishlist line starts near its own low, so small movements stay visible
    const wlSpan = Math.max(wlMaxRaw - wlMin, 1)
    const wlLow = Math.max(0, Math.floor(wlMin - wlSpan * 0.15))
    const wlHigh = Math.ceil(wlMaxRaw + wlSpan * 0.15) || 1
    const step = days > 1 ? plotW / (days - 1) : plotW
    const x = (i: number) => PAD.left + i * step
    const yRev = (v: number) => PAD.top + plotH - (v / revMax) * plotH
    const yWl = (v: number) => PAD.top + plotH - ((v - wlLow) / Math.max(wlHigh - wlLow, 1)) * plotH

    // Notes dated within the window, grouped by day
    const span = lastSpanDays(dates)
    const notes = new Map<string, { index: number; items: ChartAnnotation[] }>()
    for (const a of annotations) {
      const position = annotationPosition(dates, a.event_date, span)
      if (position === null) continue
      const key = a.event_date.slice(0, 10)
      const found = notes.get(key)
      if (found) found.items.push(a)
      else notes.set(key, { index: Math.min(Math.floor(position), days - 1), items: [a] })
    }

    return { dates, revenue, wishlists, hasRevenue, hasWishlists, revMax, wlLow, wlHigh, step, x, yRev, yWl, notes }
  }, [trend, days, annotations])

  const header = (
    <div className={styles.head}>
      <div>
        <div className={styles.title}>Sales and wishlists</div>
        <div className={styles.sub}>Daily revenue and outstanding wishlists. Dots mark annotations: hover one for the details.</div>
      </div>
      <div className={styles.ranges} role="group" aria-label="Chart period">
        {RANGES.map(r => (
          <button key={r.days} type="button" className={days === r.days ? styles.rangeOn : styles.range}
            onClick={() => { setDays(r.days); setHoverDay(null); setHoverNote(null) }}>{r.label}</button>
        ))}
      </div>
    </div>
  )

  if (loading || !trend || !model) {
    return <div className={styles.card}>{header}<div className={styles.empty}>Loading the chart...</div></div>
  }

  const { dates, revenue, wishlists, hasRevenue, hasWishlists, revMax, wlLow, wlHigh, step, x, yRev, yWl, notes } = model
  const errors = [trend.revenue_error && 'Sales could not be loaded.', trend.wishlists_error && 'Wishlists could not be loaded.'].filter(Boolean)

  if (!hasRevenue && !hasWishlists) {
    return (
      <div className={styles.card}>
        {header}
        {errors.length > 0 && <div className={styles.error}>{errors.join(' ')}</div>}
        <div className={styles.empty}>No sales or wishlist data for this client in the last {days} days.</div>
      </div>
    )
  }

  const revPath = revenue.map((v, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${yRev(v).toFixed(1)}`).join(' ')
  const revArea = `${revPath} L ${x(days - 1).toFixed(1)} ${PAD.top + plotH} L ${x(0).toFixed(1)} ${PAD.top + plotH} Z`
  const wlPath = wishlists.map((v, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${yWl(v).toFixed(1)}`).join(' ')
  const ticks = [0, 0.25, 0.5, 0.75, 1]
  const labelEvery = days <= 30 ? 5 : days <= 60 ? 10 : 15

  const dayAtPointer = (event: React.MouseEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const px = ((event.clientX - box.left) / box.width) * plotW
    return Math.max(0, Math.min(days - 1, Math.round(px / step)))
  }

  const hovered = hoverDay === null ? null : {
    date: dates[hoverDay],
    revenue: revenue[hoverDay],
    wishlists: hasWishlists ? wishlists[hoverDay] : null,
    notes: notes.get(dates[hoverDay])?.items || []
  }
  const openNote = hoverNote ? notes.get(hoverNote) : null
  const tipIndex = hoverNote && openNote ? openNote.index : hoverDay
  const tipLeft = tipIndex === null ? 0 : (x(tipIndex) / W) * 100

  return (
    <div className={styles.card}>
      {header}
      {errors.length > 0 && <div className={styles.error}>{errors.join(' ')}</div>}

      <div className={styles.legend}>
        {hasRevenue && <span><i className={styles.swatchRev} /> Revenue (left axis)</span>}
        {hasWishlists && <span><i className={styles.swatchWl} /> Outstanding wishlists (right axis)</span>}
        {notes.size > 0 && <span><i className={styles.swatchNote} /> Annotation</span>}
      </div>

      <div className={styles.chart}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Revenue and wishlists over the last ${days} days`}>
          {ticks.map(t => {
            const y = PAD.top + plotH - t * plotH
            return (
              <g key={t}>
                <line x1={PAD.left} x2={W - PAD.right} y1={y} y2={y} className={styles.grid} />
                {hasRevenue && <text x={PAD.left - 8} y={y + 4} textAnchor="end" className={styles.axisRev}>{`$${compact(revMax * t)}`}</text>}
                {hasWishlists && <text x={W - PAD.right + 8} y={y + 4} textAnchor="start" className={styles.axisWl}>{compact(wlLow + (wlHigh - wlLow) * t)}</text>}
              </g>
            )
          })}

          {dates.map((d, i) => (i % labelEvery === 0 || i === days - 1) && (
            <text key={d} x={x(i)} y={H - PAD.bottom + 16} textAnchor="middle" className={styles.axisDate}>{label(d)}</text>
          ))}

          {hasRevenue && <path d={revArea} className={styles.areaRev} />}
          {hasRevenue && <path d={revPath} className={styles.lineRev} />}
          {hasWishlists && <path d={wlPath} className={styles.lineWl} />}

          {Array.from(notes.entries()).map(([date, note]) => (
            <line key={`l-${date}`} x1={x(note.index)} x2={x(note.index)} y1={PAD.top} y2={PAD.top + plotH}
              className={hoverNote === date ? styles.noteLineOn : styles.noteLine} />
          ))}

          {hoverDay !== null && !hoverNote && (
            <g>
              <line x1={x(hoverDay)} x2={x(hoverDay)} y1={PAD.top} y2={PAD.top + plotH} className={styles.cross} />
              {hasRevenue && <circle cx={x(hoverDay)} cy={yRev(revenue[hoverDay])} r="4" className={styles.dotRev} />}
              {hasWishlists && <circle cx={x(hoverDay)} cy={yWl(wishlists[hoverDay])} r="4" className={styles.dotWl} />}
            </g>
          )}

          <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} fill="transparent"
            onMouseMove={e => { setHoverDay(dayAtPointer(e)); setHoverNote(null) }}
            onMouseLeave={() => setHoverDay(null)} />

          {Array.from(notes.entries()).map(([date, note]) => {
            const color = annotationType(note.items[0].annotation_type).color
            const text = note.items.map(a => a.title).join(', ')
            return (
              <g key={date} tabIndex={0} role="button" aria-label={`${label(date)}: ${text}`} className={styles.noteDot}
                onMouseEnter={() => { setHoverNote(date); setHoverDay(null) }}
                onMouseLeave={() => setHoverNote(null)}
                onFocus={() => { setHoverNote(date); setHoverDay(null) }}
                onBlur={() => setHoverNote(null)}>
                <circle cx={x(note.index)} cy={PAD.top + plotH + 26} r="12" fill="transparent" />
                <circle cx={x(note.index)} cy={PAD.top + plotH + 26} r={hoverNote === date ? 8 : 6} fill={color} stroke="#fff" strokeWidth="2" />
                {note.items.length > 1 && (
                  <text x={x(note.index)} y={PAD.top + plotH + 29} textAnchor="middle" className={styles.noteCount}>{note.items.length}</text>
                )}
              </g>
            )
          })}
        </svg>

        {hovered && (
          <div className={styles.tip} style={{ left: `${tipLeft}%` }} data-flip={tipLeft > 60 ? 'left' : 'right'}>
            <strong>{format(normalizeToLocalDate(hovered.date), 'EEE, MMM d, yyyy')}</strong>
            {hasRevenue && <div><i className={styles.swatchRev} /> Revenue {money(hovered.revenue)}</div>}
            {hovered.wishlists !== null && <div><i className={styles.swatchWl} /> Wishlists {count(hovered.wishlists)}</div>}
            {hovered.notes.map(a => <div key={a.id} className={styles.tipNote}>{annotationType(a.annotation_type).label}: {a.title}{a.platform ? ` (${a.platform})` : ''}</div>)}
          </div>
        )}

        {hoverNote && openNote && (
          <div className={styles.tip} style={{ left: `${tipLeft}%`, bottom: '36px', top: 'auto' }} data-flip={tipLeft > 60 ? 'left' : 'right'}>
            <strong>{format(normalizeToLocalDate(hoverNote), 'EEE, MMM d, yyyy')}</strong>
            {openNote.items.map(a => {
              const type = annotationType(a.annotation_type)
              return (
                <div key={a.id} className={styles.noteBlock}>
                  <span className={styles.noteType} style={{ backgroundColor: type.color }}>{type.label}</span>
                  <span>{a.title}{annotationScope(a) ? ` (${annotationScope(a)})` : ''}</span>
                  {a.notes && <div className={styles.noteText}>{a.notes}</div>}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {trend.wishlists.has_data && trend.wishlists.total_is_calculated && (
        <div className={styles.foot}>Wishlist totals are worked out from Steam's daily movements where no total was recorded.</div>
      )}
    </div>
  )
}
