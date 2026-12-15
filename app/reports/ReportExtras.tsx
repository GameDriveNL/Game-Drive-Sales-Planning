'use client'

/**
 * Parts of the client report that sit under the headline numbers: the per game
 * split for an All Games report, the comparison with another period, the list
 * of annotations and the wishlist graph. Each has a matching HTML builder for
 * the PDF export.
 */

export interface GameBreakdownRow {
  name: string
  net_revenue: number
  net_units: number
  coverage: number
  wishlist_additions: number
}

export interface ReportEvent {
  id: string
  event_type: string
  event_date: string
  outlet_or_source: string | null
  notes: string | null
  platform?: string | null
}

export interface ComparableReport {
  sales?: { total_net_revenue: number; total_net_units: number }
  coverage?: { total_pieces: number; total_audience_reach: number }
  social?: { total_posts: number }
  wishlist?: { total_additions: number }
}

export type CompareMode = 'off' | 'previous' | 'last_year' | 'custom'

export interface Comparison {
  from: string
  to: string
  report: ComparableReport
}

const money = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v)
const count = (v: number) => new Intl.NumberFormat('en-US').format(Math.round(v))
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const esc = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

const DAY_MS = 86400000
const shiftDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
const shiftYear = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number)
  const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate()
  return `${y + n}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

/** The dates a report is compared with, or null while there is nothing to compare */
export function compareRange(mode: CompareMode, from: string, to: string, custom: { from: string; to: string }) {
  if (mode === 'custom') return custom.from && custom.to && custom.from <= custom.to ? custom : null
  if (!from || !to || mode === 'off') return null
  if (mode === 'last_year') return { from: shiftYear(from, -1), to: shiftYear(to, -1) }
  const length = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1
  return { from: shiftDays(from, -length), to: shiftDays(from, -1) }
}

export function comparisonRows(current: ComparableReport, before: ComparableReport) {
  const rows: { label: string; now: number; then: number; format: (v: number) => string }[] = [
    { label: 'Net revenue', now: current.sales?.total_net_revenue || 0, then: before.sales?.total_net_revenue || 0, format: money },
    { label: 'Units sold', now: current.sales?.total_net_units || 0, then: before.sales?.total_net_units || 0, format: count },
    { label: 'Coverage pieces', now: current.coverage?.total_pieces || 0, then: before.coverage?.total_pieces || 0, format: count },
    { label: 'Audience reach', now: current.coverage?.total_audience_reach || 0, then: before.coverage?.total_audience_reach || 0, format: count },
    { label: 'Social posts', now: current.social?.total_posts || 0, then: before.social?.total_posts || 0, format: count },
    { label: 'Wishlist additions', now: current.wishlist?.total_additions || 0, then: before.wishlist?.total_additions || 0, format: count },
  ]
  return rows.map(r => {
    const diff = r.now - r.then
    const sign = diff > 0 ? '+' : diff < 0 ? '-' : ''
    return {
      label: r.label,
      now: r.format(r.now),
      then: r.format(r.then),
      change: diff === 0 ? 'No change' : `${sign}${r.format(Math.abs(diff))}`,
      percent: r.then > 0 ? `${sign}${Math.abs((diff / r.then) * 100).toFixed(Math.abs(diff / r.then) < 0.1 ? 1 : 0)}%` : r.now > 0 ? 'New' : '',
      up: diff > 0,
      down: diff < 0,
      empty: r.now === 0 && r.then === 0,
    }
  })
}

const card: React.CSSProperties = { background: '#fff', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '20px', marginBottom: '24px' }
const title: React.CSSProperties = { fontSize: '15px', fontWeight: 600, color: '#334155', marginBottom: '12px' }
const th: React.CSSProperties = { textAlign: 'right', padding: '8px 10px', fontSize: '12px', fontWeight: 600, color: '#64748b', borderBottom: '2px solid #e2e8f0' }
const td: React.CSSProperties = { textAlign: 'right', padding: '8px 10px', fontSize: '13px', color: '#1e293b', borderBottom: '1px solid #f1f5f9' }
const left: React.CSSProperties = { textAlign: 'left' }

export function ComparisonCard({ current, comparison, loading, error }: {
  current: ComparableReport
  comparison: Comparison | null
  loading: boolean
  error: string | null
}) {
  if (loading) return <div style={{ ...card, color: '#64748b', fontSize: '13px' }}>Loading the comparison...</div>
  if (error) return <div style={{ ...card, color: '#b91c1c', fontSize: '13px' }}>{error}</div>
  if (!comparison) return null
  return (
    <div style={card}>
      <div style={title}>Compared with {day(comparison.from)} to {day(comparison.to)}</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={{ ...th, ...left }} />
            <th style={th}>This period</th>
            <th style={th}>Compared period</th>
            <th style={th}>Change</th>
            <th style={th}>%</th>
          </tr>
        </thead>
        <tbody>
          {comparisonRows(current, comparison.report).filter(r => !r.empty).map(r => (
            <tr key={r.label}>
              <td style={{ ...td, ...left, color: '#475569' }}>{r.label}</td>
              <td style={{ ...td, fontWeight: 600 }}>{r.now}</td>
              <td style={td}>{r.then}</td>
              <td style={{ ...td, color: r.up ? '#15803d' : r.down ? '#b91c1c' : '#64748b' }}>{r.change}</td>
              <td style={{ ...td, color: r.up ? '#15803d' : r.down ? '#b91c1c' : '#64748b' }}>{r.percent}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export interface UploadedPlatform {
  platform: string
  first_date: string
  last_date: string
}

const CONSOLES: { label: string; match: RegExp }[] = [
  { label: 'PlayStation', match: /playstation|^ps/i },
  { label: 'Nintendo', match: /nintendo|switch/i },
  { label: 'Xbox', match: /xbox|microsoft/i },
]

/** Says which console sales are in the report, and why one is not. For the team: it is left out of exports. */
export function ConsoleSalesCard({ uploaded, revenue, units }: {
  uploaded?: UploadedPlatform[]
  revenue: { name: string; value: number }[]
  units: { name: string; value: number }[]
}) {
  if (!uploaded) return null
  const sum = (rows: { name: string; value: number }[], match: RegExp) => rows.filter(r => match.test(r.name)).reduce((t, r) => t + (Number(r.value) || 0), 0)
  return (
    <div style={card}>
      <div style={title}>Console sales</div>
      {CONSOLES.map(c => {
        const files = uploaded.filter(u => c.match.test(u.platform))
        const last = files.map(u => u.last_date).sort().pop()
        const inReport = revenue.some(r => c.match.test(r.name))
        return (
          <div key={c.label} style={{ display: 'flex', gap: '12px', padding: '6px 0', fontSize: '13px', borderBottom: '1px solid #f1f5f9' }}>
            <span style={{ width: '96px', flexShrink: 0, fontWeight: 600, color: '#1e293b' }}>{c.label}</span>
            <span style={{ color: inReport ? '#15803d' : '#64748b' }}>
              {inReport
                ? `Included: ${money(sum(revenue, c.match))} and ${count(sum(units, c.match))} units. Uploaded up to ${day(last || '')}.`
                : last
                  ? `Nothing in this report. The newest upload goes up to ${day(last)}.`
                  : 'Nothing uploaded yet for this client.'}
            </span>
          </div>
        )
      })}
      <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '10px' }}>
        To add console sales, upload the file in <a href="/analytics" style={{ color: '#2563eb' }}>Analytics</a> with Import CSV. This box is not included in exports or share links.
      </div>
    </div>
  )
}

export function GameBreakdownCard({ rows }: { rows: GameBreakdownRow[] }) {
  if (rows.length === 0) return null
  return (
    <div style={card}>
      <div style={title}>Per game</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={{ ...th, ...left }}>Game</th>
            <th style={th}>Net revenue</th>
            <th style={th}>Units sold</th>
            <th style={th}>Coverage pieces</th>
            <th style={th}>Wishlist additions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.name}>
              <td style={{ ...td, ...left, color: '#475569' }}>{r.name}</td>
              <td style={{ ...td, fontWeight: 600 }}>{money(r.net_revenue)}</td>
              <td style={td}>{count(r.net_units)}</td>
              <td style={td}>{count(r.coverage)}</td>
              <td style={td}>{count(r.wishlist_additions)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const eventLine = (e: ReportEvent) => [e.event_type, e.outlet_or_source, e.platform].filter(Boolean).join(' · ')
const sortedEvents = (events: ReportEvent[]) => [...events].sort((a, b) => String(a.event_date).localeCompare(String(b.event_date)))

export function AnnotationListCard({ events }: { events: ReportEvent[] }) {
  if (events.length === 0) return null
  return (
    <div style={card}>
      <div style={title}>Annotations in this period{events.length > 12 ? ` (${events.length})` : ''}</div>
      <div style={{ maxHeight: '420px', overflowY: 'auto' }}>
      {sortedEvents(events).map(e => (
        <div key={e.id} style={{ display: 'flex', gap: '14px', padding: '7px 0', borderBottom: '1px solid #f1f5f9', fontSize: '13px' }}>
          <span style={{ width: '92px', flexShrink: 0, color: '#64748b' }}>{day(String(e.event_date))}</span>
          <span style={{ color: '#1e293b' }}>
            <span style={{ fontWeight: 600 }}>{eventLine(e)}</span>
            {e.notes && <span style={{ color: '#475569' }}>: {e.notes}</span>}
          </span>
        </div>
      ))}
      </div>
    </div>
  )
}

export function WishlistGraphCard({ daily, events }: {
  daily: { date: string; additions: number }[]
  events: ReportEvent[]
}) {
  if (daily.length < 2 || !daily.some(d => d.additions > 0)) return null
  const W = 800, H = 200
  const PAD = { top: 12, right: 20, bottom: 32, left: 64 }
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const max = Math.max(...daily.map(d => d.additions), 1)
  const x = (i: number) => PAD.left + (i / (daily.length - 1)) * innerW
  const y = (v: number) => PAD.top + (1 - v / max) * innerH
  const points = daily.map((d, i) => `${x(i)},${y(d.additions)}`).join(' ')
  const every = Math.max(1, Math.ceil(daily.length / 7))

  const marks = new Map<number, ReportEvent[]>()
  for (const e of events) {
    const on = String(e.event_date).slice(0, 10)
    if (on > daily[daily.length - 1].date) continue
    let index = 0
    for (let i = 0; i < daily.length; i++) if (daily[i].date <= on) index = i
    marks.set(index, [...(marks.get(index) || []), e])
  }

  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={title}>Wishlist additions per day</div>
        {marks.size > 0 && (
          <div style={{ fontSize: '12px', color: '#64748b' }}>
            <span style={{ display: 'inline-block', width: '9px', height: '9px', background: '#16a34a', transform: 'rotate(45deg)', marginRight: '6px' }} />Annotations
          </div>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: '180px', display: 'block', overflow: 'visible' }}>
        {[0, 0.5, 1].map(f => (
          <g key={f}>
            <line x1={PAD.left} y1={y(max * f)} x2={W - PAD.right} y2={y(max * f)} stroke="#e2e8f0" strokeWidth="1" />
            <text x={PAD.left - 6} y={y(max * f) + 4} textAnchor="end" fontSize="10" fill="#94a3b8">{count(max * f)}</text>
          </g>
        ))}
        <polygon points={`${PAD.left},${PAD.top + innerH} ${points} ${x(daily.length - 1)},${PAD.top + innerH}`} fill="#2563eb" fillOpacity="0.08" />
        <polyline points={points} fill="none" stroke="#2563eb" strokeWidth="2" strokeLinejoin="round" />
        {Array.from(marks.entries()).map(([index, items]) => (
          <g key={index} style={{ cursor: 'help' }}>
            <title>{items.map(e => `${String(e.event_date).slice(0, 10)} ${eventLine(e)}${e.notes ? `: ${e.notes}` : ''}`).join('\n')}</title>
            <line x1={x(index)} y1={PAD.top} x2={x(index)} y2={PAD.top + innerH} stroke="#16a34a" strokeWidth="1" strokeDasharray="4 3" opacity="0.6" />
            <rect x={x(index) - 4} y={PAD.top - 4} width="8" height="8" fill="#16a34a" transform={`rotate(45 ${x(index)} ${PAD.top})`} />
          </g>
        ))}
        {daily.map((d, i) => i % every === 0 && (
          <text key={d.date} x={x(i)} y={H - 4} textAnchor="middle" fontSize="10" fill="#94a3b8">
            {new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
          </text>
        ))}
      </svg>
    </div>
  )
}

/** The same parts as static HTML, for the PDF export */
export function extrasHtml(options: {
  current: ComparableReport
  comparison: Comparison | null
  games: GameBreakdownRow[]
  events: ReportEvent[]
  hideZero: boolean
}) {
  const parts: string[] = []
  if (options.comparison) {
    const rows = comparisonRows(options.current, options.comparison.report).filter(r => !r.empty)
    if (rows.length > 0) parts.push(`<div class="section"><h2>Compared with ${day(options.comparison.from)} to ${day(options.comparison.to)}</h2><table><thead><tr><th></th><th>This period</th><th>Compared period</th><th>Change</th><th>%</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r.label}</td><td>${r.now}</td><td>${r.then}</td><td>${r.change}</td><td>${r.percent}</td></tr>`).join('')}</tbody></table></div>`)
  }
  const games = options.hideZero
    ? options.games.filter(g => g.net_revenue || g.net_units || g.coverage || g.wishlist_additions)
    : options.games
  if (games.length > 0) parts.push(`<div class="section"><h2>Per game</h2><table><thead><tr><th>Game</th><th>Net revenue</th><th>Units sold</th><th>Coverage pieces</th><th>Wishlist additions</th></tr></thead><tbody>${games.map(g => `<tr><td>${esc(g.name)}</td><td>${money(g.net_revenue)}</td><td>${count(g.net_units)}</td><td>${count(g.coverage)}</td><td>${count(g.wishlist_additions)}</td></tr>`).join('')}</tbody></table></div>`)
  if (options.events.length > 0) parts.push(`<div class="section"><h2>Annotations in this period</h2><table><thead><tr><th>Date</th><th>Annotation</th><th>Notes</th></tr></thead><tbody>${sortedEvents(options.events).map(e => `<tr><td>${day(String(e.event_date))}</td><td>${esc(eventLine(e))}</td><td>${esc(e.notes || '')}</td></tr>`).join('')}</tbody></table></div>`)
  return parts.join('\n')
}

export function eventRows(events: ReportEvent[]) {
  return sortedEvents(events).map(e => [day(String(e.event_date)), eventLine(e), e.notes || ''])
}
