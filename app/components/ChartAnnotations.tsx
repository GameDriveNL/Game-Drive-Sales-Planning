'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs'
import { format } from 'date-fns'
import { useAuth } from '@/lib/auth-context'
import { normalizeToLocalDate } from '@/lib/dateUtils'
import { ANNOTATION_TYPES, annotationPosition, annotationType, gameForProduct, type ChartAnnotation } from '@/lib/chart-annotations'
import styles from './ChartAnnotations.module.css'

type GameOption = { id: string; name: string }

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
  const [form, setForm] = useState({ event_date: '', annotation_type: 'launch', title: '', game_id: '', notes: '' })

  const shownClient = useRef(clientId)
  shownClient.current = clientId

  useEffect(() => { setAdding(false); setSaving(false); setExpanded(false); setError(null) }, [clientId])

  function openForm() {
    setForm({ event_date: format(new Date(), 'yyyy-MM-dd'), annotation_type: 'launch', title: '', game_id: state.gameId, notes: '' })
    setError(null); setAdding(true)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setError(null)
    try {
      const res = await fetch('/api/annotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, client_id: clientId, game_id: form.game_id || null })
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save the annotation')
      if (shownClient.current !== clientId) return
      setAdding(false)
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
        {canEdit && isClient(clientId) && (
          <button type="button" className={styles.add} onClick={() => adding ? setAdding(false) : openForm()}>
            {adding ? 'Cancel' : '+ Add annotation'}
          </button>
        )}
      </div>

      {(error || state.error) && <div className={styles.error}>{error || state.error}</div>}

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
          <label>Title<input required maxLength={120} placeholder="Trailer released" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} /></label>
          <label className={styles.wide}>Notes<input maxLength={1000} placeholder="Optional" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></label>
          <button type="submit" className={styles.save} disabled={saving || !form.title.trim()}>{saving ? 'Saving...' : 'Save'}</button>
        </form>
      )}

      {shown.length > 0 && (
        <ul className={styles.list}>
          {shown.map(a => {
            const type = annotationType(a.annotation_type)
            return (
              <li key={a.id} title={a.notes || undefined}>
                <span className={styles.type} style={{ backgroundColor: type.color }}>{type.label}</span>
                <span className={styles.date}>{format(normalizeToLocalDate(a.event_date), 'MMM d, yyyy')}</span>
                <span className={styles.text}>{a.title}{a.game?.name ? <em> {a.game.name}</em> : null}</span>
                {canEdit && <button type="button" aria-label={`Delete ${a.title}`} onClick={() => remove(a)}>×</button>}
              </li>
            )
          })}
        </ul>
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

  return (
    <>
      {Array.from(byDate.entries()).map(([date, items]) => {
        const at = x(date)
        if (at === null) return null
        const color = annotationType(items[0].annotation_type).color
        const text = items.map(a => `${annotationType(a.annotation_type).label}: ${a.title}${a.notes ? ` (${a.notes})` : ''}`).join('\n')
        return (
          <g key={date} style={{ cursor: 'help' }}>
            <title>{`${format(normalizeToLocalDate(date), 'MMM d, yyyy')}\n${text}`}</title>
            <line x1={at} y1={top} x2={at} y2={bottom} stroke={color} strokeWidth="1.5" strokeDasharray="4 3" />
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
