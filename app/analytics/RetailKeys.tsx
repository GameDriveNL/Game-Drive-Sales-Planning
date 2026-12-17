'use client'

import { useEffect, useMemo, useState } from 'react'
import { parseRetailProduct } from '@/lib/retail-keys'
import styles from './RetailKeys.module.css'

interface Props {
  clientId: string
  /** Activations per product for the client and dates on screen */
  rows: Array<{ product_name: string; activations: number }>
  canEdit: boolean
}

const fmt = (n: number) => n.toLocaleString('en-US')

export default function RetailKeys({ clientId, rows, canEdit }: Props) {
  const [open, setOpen] = useState(false)
  const [game, setGame] = useState('')
  const [region, setRegion] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const keys = useMemo(
    () => rows.flatMap(r => {
      const p = parseRetailProduct(r.product_name)
      return p && r.activations > 0 ? [{ ...p, count: r.activations }] : []
    }),
    [rows]
  )

  const hasKeys = keys.length > 0
  useEffect(() => {
    setGame('')
    setRegion('')
    setEditing(null)
    setNames({})
    if (!hasKeys || clientId === 'all') return
    let cancelled = false
    fetch(`/api/retail-regions?client_id=${clientId}`)
      .then(res => (res.ok ? res.json() : null))
      .then(json => { if (!cancelled && json?.names) setNames(json.names) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [clientId, hasKeys])

  if (!hasKeys) return null

  const labels = new Map<string, string>()
  for (const k of keys) {
    // Steam sometimes adds the place to only some of a region's products, so keep the fullest name
    const current = labels.get(k.regionKey)
    if (!current || k.regionLabel.length > current.length) labels.set(k.regionKey, k.regionLabel)
  }
  const nameOf = (key: string) => names[key] || labels.get(key) || key

  const games = Array.from(new Set(keys.map(k => k.game))).sort((a, b) => a.localeCompare(b))
  const shown = keys.filter(k => (!game || k.game === game) && (!region || k.regionKey === region))
  const total = shown.reduce((s, k) => s + k.count, 0)

  const group = (by: (k: typeof keys[number]) => string) => {
    const sums = new Map<string, number>()
    for (const k of shown) sums.set(by(k), (sums.get(by(k)) || 0) + k.count)
    return Array.from(sums.entries()).sort((a, b) => b[1] - a[1])
  }

  const save = async (key: string) => {
    setSaving(true)
    setError('')
    const label = draft.trim()
    try {
      const res = await fetch('/api/retail-regions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: clientId, region_key: key, label }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Could not save the name')
      setNames(prev => {
        const next = { ...prev }
        if (label) next[key] = label
        else delete next[key]
        return next
      })
      setEditing(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the name')
    } finally {
      setSaving(false)
    }
  }

  const bar = (count: number) => (
    <div className={styles.track}><div className={styles.bar} style={{ width: `${total ? (count / total) * 100 : 0}%` }} /></div>
  )
  const share = (count: number) => {
    const pct = total ? (count / total) * 100 : 0
    return pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`
  }

  return (
    <div className={styles.card}>
      <button type="button" className={styles.head} onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <span className={styles.icon}>🔑</span>
        <span className={styles.title}>Retail keys activated</span>
        <span className={styles.number}>{fmt(total)}</span>
        <span className={styles.more}>{open ? 'Close' : 'By region'}</span>
      </button>
      {open && (
        <div className={styles.body}>
          <div className={styles.filters}>
            <select value={game} onChange={e => setGame(e.target.value)} aria-label="Game">
              <option value="">All games</option>
              {games.map(g => <option key={g} value={g}>{g}</option>)}
            </select>
            <select value={region} onChange={e => setRegion(e.target.value)} aria-label="Region">
              <option value="">All regions</option>
              {Array.from(labels.keys()).sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map(k => (
                <option key={k} value={k}>{nameOf(k)}</option>
              ))}
            </select>
          </div>
          <div className={styles.columns}>
            <div>
              <h4 className={styles.columnTitle}>By region</h4>
              {group(k => k.regionKey).map(([key, count]) => (
                <div key={key} className={styles.row}>
                  {editing === key ? (
                    <form className={styles.edit} onSubmit={e => { e.preventDefault(); save(key) }}>
                      <input
                        autoFocus
                        value={draft}
                        maxLength={120}
                        placeholder={labels.get(key)}
                        onChange={e => setDraft(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Escape') setEditing(null) }}
                        aria-label={`Name for ${labels.get(key)}`}
                      />
                      <button type="submit" className={styles.save} disabled={saving}>Save</button>
                      <button type="button" className={styles.link} onClick={() => setEditing(null)}>Cancel</button>
                    </form>
                  ) : (
                    <div className={styles.rowTop}>
                      <span className={styles.name}>{nameOf(key)}</span>
                      {canEdit && (
                        <button type="button" className={styles.link} onClick={() => { setEditing(key); setDraft(names[key] || ''); setError('') }}>
                          Rename
                        </button>
                      )}
                      <span className={styles.count}>{fmt(count)}</span>
                      <span className={styles.share}>{share(count)}</span>
                    </div>
                  )}
                  {bar(count)}
                </div>
              ))}
              {error && <p className={styles.error}>{error}</p>}
            </div>
            <div>
              <h4 className={styles.columnTitle}>By game</h4>
              {group(k => k.game).map(([name, count]) => (
                <div key={name} className={styles.row}>
                  <div className={styles.rowTop}>
                    <span className={styles.name}>{name}</span>
                    <span className={styles.count}>{fmt(count)}</span>
                    <span className={styles.share}>{share(count)}</span>
                  </div>
                  {bar(count)}
                </div>
              ))}
            </div>
          </div>
          <p className={styles.note}>Keys that players activated on Steam in the dates selected above. They are not counted as sales or revenue.</p>
        </div>
      )}
    </div>
  )
}
