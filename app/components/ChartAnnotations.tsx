'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs'
import { format } from 'date-fns'
import { useAuth } from '@/lib/auth-context'
import { normalizeToLocalDate } from '@/lib/dateUtils'
import { ANNOTATION_TYPES, ANNOTATION_PLATFORMS, annotationPosition, annotationScope, annotationType, gameForProduct, type ChartAnnotation } from '@/lib/chart-annotations'
import type { CoverageMatch, CoveragePiece, Spike } from '@/lib/annotation-insights'
import styles from './ChartAnnotations.module.css'

type GameOption = { id: string; name: string }

const emptyForm = { event_date: '', annotation_type: 'launch', title: '', game_id: '', platform: '', source_name: '', notes: '' }

function Pieces({ pieces }: { pieces: CoveragePiece[] }) {
  return (
    <ul className={styles.pieces}>
      {pieces.map(p => (
        <li key={p.url}>
          <a href={p.url} target="_blank" rel="noopener noreferrer">{p.outlet || p.title}</a>
          <span>{[p.tier && `Tier ${p.tier}`, p.reach > 0 && `${p.reach.toLocaleString('en-US')} reach`, p.date].filter(Boolean).join(' · ')}</span>
          {p.outlet && <small>{p.title}</small>}
        </li>
      ))}
    </ul>
  )
}

const isClient = (id: string) => !!id && id !== 'all'

/**
 * Annotations for one client. Pass `gameId`, or `product` (a product name), to
 * narrow to that game; notes without a game always show.
 */
export function useChartAnnotations(clientId: string, filter: { gameId?: string; product?: string } = {}) {
  const [supabase] = useState(() => createClientComponentClient())
  const [all, setAll] = useState<ChartAnnotation[]>([])
  const [games, setGames] = useState<GameOption[]>([])
  const [error, setError] = useState<string | null>(null)

  // Only the newest request may set state, so a slow answer for a previous
  // client cannot overwrite the current one
  const latest = useRef(0)
  const currentClient = useRef(clientId)
  currentClient.current = clientId

  const reload = useCallback(async () => {
    // A save or delete that finishes after a client switch holds an old reload
    if (clientId !== currentClient.current) return
    const request = ++latest.current
    if (!isClient(clientId)) { setAll([]); setError(null); return }
    try {
      const res = await fetch(`/api/annotations?client_id=${clientId}`)
      if (!res.ok) throw new Error()
      const json = await res.json()
      if (request === latest.current) { setAll(json.data || []); setError(null) }
    } catch {
      if (request === latest.current) { setAll([]); setError('Annotations could not be loaded.') }
    }
  }, [clientId])

  useEffect(() => { reload() }, [reload])

  useEffect(() => {
    let cancelled = false
    setGames([])
    if (!isClient(clientId)) return
    supabase.from('games').select('id, name').eq('client_id', clientId).order('name')
      .then(({ data }) => { if (!cancelled) setGames(data || []) })
    return () => { cancelled = true }
  }, [supabase, clientId])

  const gameId = filter.gameId || (filter.product && filter.product !== 'all' ? gameForProduct(games, filter.product) : null)
  // A client switch must never show the previous client's notes
  const annotations = all.filter(a => a.client_id === clientId && (!gameId || !a.game_id || a.game_id === gameId))

  return { annotations, games, error, reload, gameId: gameId || '' }
}

export type ChartAnnotationState = ReturnType<typeof useChartAnnotations>

/** The list and add form shown above the charts */
export function AnnotationPanel({ clientId, state }: { clientId: string; state: ChartAnnotationState }) {
  const { hasAccess } = useAuth()
  const canEdit = hasAccess('analytics', 'edit')
  const [adding, setAdding] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [coverage, setCoverage] = useState<{ id: string; data: CoverageMatch | null; loading: boolean } | null>(null)
  const [spikes, setSpikes] = useState<{ data: Spike[]; loading: boolean } | null>(null)

  const shownClient = useRef(clientId)
  shownClient.current = clientId

  useEffect(() => { setAdding(false); setSaving(false); setExpanded(false); setError(null); setCoverage(null) }, [clientId])
  useEffect(() => { setSpikes(null) }, [clientId, state.gameId])

  function openForm(prefill: Partial<typeof emptyForm> = {}) {
    setForm({ ...emptyForm, event_date: format(new Date(), 'yyyy-MM-dd'), game_id: state.gameId, ...prefill })
    setError(null); setAdding(true)
  }

  async function findSpikes() {
    setSpikes({ data: [], loading: true }); setError(null)
    try {
      const res = await fetch(`/api/annotations?client_id=${clientId}&spikes=1${state.gameId ? `&game_id=${state.gameId}` : ''}`)
      if (!res.ok) throw new Error()
      const json = await res.json()
      if (shownClient.current === clientId) setSpikes({ data: json.data || [], loading: false })
    } catch {
      if (shownClient.current === clientId) { setSpikes(null); setError('Could not check for spikes. Please try again.') }
    }
  }

  async function showCoverage(a: ChartAnnotation) {
    if (coverage?.id === a.id) { setCoverage(null); return }
    setCoverage({ id: a.id, data: null, loading: true }); setError(null)
    try {
      const res = await fetch(`/api/annotations?client_id=${a.client_id}&coverage_for=${a.id}`)
      if (!res.ok) throw new Error()
      const json = await res.json()
      setCoverage(current => (current?.id === a.id ? { id: a.id, data: json.data, loading: false } : current))
    } catch {
      setCoverage(null); setError('Could not load the PR coverage. Please try again.')
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setError(null)
    try {
      const res = await fetch('/api/annotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, client_id: clientId, game_id: form.game_id || null, platform: form.platform || null })
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save the annotation')
      if (shownClient.current !== clientId) return
      setAdding(false)
      setSpikes(current => current && { ...current, data: current.data.filter(s => s.date !== form.event_date) })
      await state.reload()
    } catch (err) {
      if (shownClient.current === clientId) setError(err instanceof Error ? err.message : 'Could not save the annotation')
    } finally {
      setSaving(false)
    }
  }

  async function remove(a: ChartAnnotation) {
    if (!confirm(`Delete the annotation "${a.title}"?`)) return
    setError(null)
    const ok = await fetch(`/api/annotations?id=${a.id}&client_id=${a.client_id}`, { method: 'DELETE' })
      .then(res => res.ok, () => false)
    if (shownClient.current !== a.client_id) return
    if (!ok) setError('Could not delete the annotation')
    await state.reload()
  }

  const shown = expanded ? state.annotations : state.annotations.slice(0, 6)
  const open = coverage && state.annotations.find(a => a.id === coverage.id)

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <strong>📌 Annotations</strong>
        <span className={styles.hint}>
          {!isClient(clientId)
            ? 'Choose a client to see and add annotations.'
            : state.annotations.length === 0
              ? 'Mark a launch, pre-order or spike so it shows on the charts.'
              : `${state.annotations.length} saved. Those within a chart's dates show as markers.`}
        </span>
        {isClient(clientId) && (
          <button type="button" className={styles.secondary} disabled={spikes?.loading} onClick={() => spikes ? setSpikes(null) : findSpikes()}>
            {spikes?.loading ? 'Checking...' : spikes ? 'Hide spikes' : 'Find sales spikes'}
          </button>
        )}
        {canEdit && isClient(clientId) && (
          <button type="button" className={styles.add} onClick={() => adding ? setAdding(false) : openForm()}>
            {adding ? 'Cancel' : '+ Add annotation'}
          </button>
        )}
      </div>

      {(error || state.error) && <div className={styles.error}>{error || state.error}</div>}

      {spikes && !spikes.loading && (
        <div className={styles.box}>
          {spikes.data.length === 0 ? (
            <span className={styles.hint}>No unexplained spikes in the last 90 days. A spike is a day with at least 2.5 times the usual revenue and no annotation yet.</span>
          ) : spikes.data.map(s => (
            <div key={s.date} className={styles.spike}>
              <div className={styles.spikeHead}>
                <strong>{format(normalizeToLocalDate(s.date), 'MMM d, yyyy')}</strong>
                <span>${s.revenue.toLocaleString('en-US')}, about {s.times}x a normal day</span>
                {canEdit && (
                  <button type="button" className={styles.secondary} onClick={() => openForm({
                    event_date: s.date, annotation_type: 'spike', title: 'Sales spike',
                    source_name: s.coverage[0]?.outlet || '',
                  })}>Add as annotation</button>
                )}
              </div>
              {s.coverage_total === 0
                ? <span className={styles.hint}>PR check: no approved coverage in the 3 days before.</span>
                : <>
                    <span className={styles.hint}>PR check: {s.coverage_total} {s.coverage_total === 1 ? 'piece' : 'pieces'} of coverage in the 3 days before.</span>
                    <Pieces pieces={s.coverage} />
                  </>}
            </div>
          ))}
        </div>
      )}

      {adding && (
        <form className={styles.form} onSubmit={save}>
          <label>Date<input type="date" required value={form.event_date} onChange={e => setForm(f => ({ ...f, event_date: e.target.value }))} /></label>
          <label>Type
            <select value={form.annotation_type} onChange={e => setForm(f => ({ ...f, annotation_type: e.target.value }))}>
              {ANNOTATION_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          <label>Game
            <select value={form.game_id} onChange={e => setForm(f => ({ ...f, game_id: e.target.value }))}>
              <option value="">All games of this client</option>
              {state.games.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <label>Platform
            <select value={form.platform} onChange={e => setForm(f => ({ ...f, platform: e.target.value }))}>
              <option value="">All platforms</option>
              {ANNOTATION_PLATFORMS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label>Title<input required maxLength={120} placeholder="Trailer released" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} /></label>
          <label>Influencer or outlet<input maxLength={120} placeholder="Optional, e.g. IGN" value={form.source_name} onChange={e => setForm(f => ({ ...f, source_name: e.target.value }))} /></label>
          <label className={styles.wide}>Notes<input maxLength={1000} placeholder="Optional" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></label>
          <button type="submit" className={styles.save} disabled={saving || !form.title.trim()}>{saving ? 'Saving...' : 'Save'}</button>
        </form>
      )}

      {shown.length > 0 && (
        <ul className={expanded ? `${styles.list} ${styles.listAll}` : styles.list}>
          {shown.map(a => {
            const type = annotationType(a.annotation_type)
            return (
              <li key={a.id} title={a.notes || undefined}>
                <span className={styles.type} style={{ backgroundColor: type.color }}>{type.label}</span>
                <span className={styles.date}>{format(normalizeToLocalDate(a.event_date), 'MMM d, yyyy')}</span>
                <span className={styles.text}>{a.title}{annotationScope(a) ? <em> {annotationScope(a)}</em> : null}</span>
                <button type="button" className={styles.pr} onClick={() => showCoverage(a)} aria-expanded={coverage?.id === a.id}>PR</button>
                {canEdit && <button type="button" aria-label={`Delete ${a.title}`} onClick={() => remove(a)}>×</button>}
              </li>
            )
          })}
        </ul>
      )}
      {coverage && open && (
        <div className={styles.box}>
          {coverage.loading || !coverage.data ? <span className={styles.hint}>Loading PR coverage...</span> : (
            <>
              <span className={styles.hint}>
                {coverage.data.total === 0
                  ? `No approved PR coverage${coverage.data.source_name ? ` from "${coverage.data.source_name}"` : ''} in the week before or the two weeks after "${open.title}".`
                  : `${coverage.data.total} ${coverage.data.total === 1 ? 'piece' : 'pieces'} of PR coverage${coverage.data.source_name ? ` matching "${coverage.data.source_name}"` : ''} around "${open.title}" (a week before to two weeks after), ${coverage.data.reach.toLocaleString('en-US')} combined reach.`}
              </span>
              <Pieces pieces={coverage.data.pieces} />
            </>
          )}
        </div>
      )}
      {state.annotations.length > 6 && (
        <button type="button" className={styles.more} onClick={() => setExpanded(v => !v)}>
          {expanded ? 'Show less' : `Show all ${state.annotations.length}`}
        </button>
      )}
    </div>
  )
}

/**
 * Vertical markers inside an SVG chart. `x` turns a date into a horizontal
 * position, or null when the date is outside the chart.
 */
export function AnnotationMarkers({ annotations, x, top, bottom, size = 5 }: {
  annotations: ChartAnnotation[]
  x: (date: string) => number | null
  top: number
  bottom: number
  size?: number
}) {
  // One marker per date, listing everything noted that day
  const byDate = new Map<string, ChartAnnotation[]>()
  for (const a of annotations) byDate.set(a.event_date, [...(byDate.get(a.event_date) || []), a])
  // Over years of history a line per day would cover the chart: keep only the diamonds
  const onChart = Array.from(byDate.keys()).filter(date => x(date) !== null).length

  return (
    <>
      {Array.from(byDate.entries()).map(([date, items]) => {
        const at = x(date)
        if (at === null) return null
        const color = annotationType(items[0].annotation_type).color
        const text = items.map(a => `${annotationType(a.annotation_type).label}: ${a.title}${annotationScope(a) ? ` [${annotationScope(a)}]` : ''}${a.notes ? ` (${a.notes})` : ''}`).join('\n')
        return (
          <g key={date} style={{ cursor: 'help' }}>
            <title>{`${format(normalizeToLocalDate(date), 'MMM d, yyyy')}\n${text}`}</title>
            {onChart <= 25 && <line x1={at} y1={top} x2={at} y2={bottom} stroke={color} strokeWidth="1.5" strokeDasharray="4 3" />}
            <path d={`M ${at} ${top - size} L ${at + size} ${top} L ${at} ${top + size} L ${at - size} ${top} Z`} fill={color} />
          </g>
        )
      })}
    </>
  )
}

/** Marker x position for charts whose points are evenly spaced */
export const evenlySpacedX = (dates: string[], left: number, step: number, lastSpanDays = 1) => (date: string) => {
  const position = annotationPosition(dates, date, lastSpanDays)
  return position === null ? null : left + position * step
}
