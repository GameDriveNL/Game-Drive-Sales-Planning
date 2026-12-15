'use client'

/**
 * Creates many platform sales at once from a schedule pasted out of an email or
 * spreadsheet. Nothing is saved until the preview has been checked.
 */
import { useRef, useState } from 'react'
import { Platform, PlatformEvent } from '@/lib/types'
import { isValidPlanningDate } from '@/lib/dateUtils'
import { parseSchedule, suggestYear } from '@/lib/schedule-parser'
import styles from './PlatformSales.module.css'

interface Props {
  platforms: Platform[]
  platformEvents: PlatformEvent[]
  onEventsChanged: () => Promise<void> | void
  /** Called once every ticked line has been created */
  onDone: (platformId: string) => void
}

type Row = {
  key: number
  raw: string
  name: string
  notes: string
  start_date: string
  end_date: string
  warnings: string[]
  include: boolean
}

export default function PasteSchedule({ platforms, platformEvents, onEventsChanged, onDone }: Props) {
  const [platformId, setPlatformId] = useState('')
  const [text, setText] = useState('')
  const [year, setYear] = useState(new Date().getFullYear())
  const [yearTouched, setYearTouched] = useState(false)
  const [requiresCooldown, setRequiresCooldown] = useState(true)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Blocks a second click that arrives before the disabled button has rendered
  const busy = useRef(false)

  function read(value: string, forYear: number) {
    // Lines without usable dates start unticked
    setRows(parseSchedule(value, forYear).map(line => ({
      key: line.line,
      raw: line.raw,
      name: line.name,
      notes: line.notes,
      start_date: line.start_date,
      end_date: line.end_date,
      warnings: line.warnings,
      include: !!line.start_date && !duplicateOf({ name: line.name, start_date: line.start_date, end_date: line.end_date }, platformId)
    })))
    setError(null)
  }

  function duplicateOf(row: Pick<Row, 'name' | 'start_date' | 'end_date'>, platform: string) {
    return platformEvents.find(e => e.platform_id === platform && e.start_date === row.start_date && e.end_date === row.end_date)
  }

  function problemsWith(row: Row, all: Row[]): string[] {
    const problems: string[] = []
    if (!row.name.trim()) problems.push('Give this sale a name.')
    if (!isValidPlanningDate(row.start_date) || !isValidPlanningDate(row.end_date)) problems.push('Fill in both dates.')
    else if (row.end_date <= row.start_date) problems.push('The end date must be after the start date.')
    else {
      const existing = duplicateOf(row, platformId)
      if (existing) problems.push(`Already listed for this platform on these dates as "${existing.name}".`)
      if (all.some(other => other.key < row.key && other.include && other.start_date === row.start_date && other.end_date === row.end_date && other.name.trim().toLowerCase() === row.name.trim().toLowerCase())) problems.push('Same as a line above.')
    }
    return problems
  }

  function edit(key: number, changes: Partial<Row>) {
    setRows(prev => prev && prev.map(row => row.key === key ? { ...row, ...changes } : row))
  }

  const ticked = (rows || []).filter(row => row.include)
  const blocking = ticked.some(row => !row.name.trim() || !isValidPlanningDate(row.start_date) || !isValidPlanningDate(row.end_date) || row.end_date <= row.start_date)

  async function createAll() {
    if (!platformId || !rows || ticked.length === 0 || blocking || busy.current) return
    busy.current = true
    setSaving(true); setError(null)
    const created = new Set<number>()
    let failure = ''
    for (const row of ticked) {
      try {
        const res = await fetch('/api/platform-events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform_id: platformId,
            name: row.name.trim(),
            start_date: row.start_date,
            end_date: row.end_date,
            event_type: 'custom',
            requires_cooldown: requiresCooldown,
            notes: row.notes.trim() || null
          })
        })
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save the platform sale')
        created.add(row.key)
      } catch (err) {
        failure = err instanceof Error ? err.message : 'Could not save the platform sale'
        break
      }
    }
    if (created.size > 0) await onEventsChanged()
    busy.current = false
    setSaving(false)
    if (failure) {
      // Saved lines leave the list, so trying again cannot create them twice
      setRows(prev => prev && prev.filter(row => !created.has(row.key)))
      setError(`${created.size} of ${ticked.length} saved. ${failure}. The rest are still below, you can try again.`)
    } else {
      onDone(platformId)
    }
  }

  return (
    <div className={styles.paste}>
      <div className={styles.pasteTop}>
        <label>Platform
          <select value={platformId} disabled={saving} onChange={e => {
            const next = e.target.value
            setPlatformId(next)
            // Lines that already exist on the newly chosen platform start unticked
            setRows(prev => prev && prev.map(row => duplicateOf(row, next) ? { ...row, include: false } : row))
          }}>
            <option value="">Choose a platform</option>
            {platforms.filter(p => p.is_active !== false).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>Year of the first sale
          <input type="number" min={2020} max={2100} value={year} disabled={saving} onChange={e => {
            const next = Number(e.target.value)
            setYear(next); setYearTouched(true)
            if (rows && next >= 2020 && next <= 2100) read(text, next)
          }} />
        </label>
        <label className={styles.check}><input type="checkbox" checked={requiresCooldown} disabled={saving} onChange={e => setRequiresCooldown(e.target.checked)} /> Normal cooldown rules apply</label>
      </div>

      <label className={styles.pasteText}>Schedule, one sale per line
        <textarea
          value={text}
          rows={6}
          disabled={saving}
          placeholder={'12/31 - 1/7 | The Blank Slate Sale\n1/7 - 1/14 | Neon Nights Sale\n1/14 - 1/21 | Swords & Sorcery Sale'}
          onChange={e => { setText(e.target.value); setRows(null) }}
        />
      </label>
      <p className={styles.hint}>Dates like 1/7 are read as month/day. A list that runs from December into January continues in the next year. Cells copied from a spreadsheet or CSV lines work too.</p>

      {error && <div className={styles.error}>{error}</div>}

      {rows === null ? (
        <div className={styles.pasteFoot}>
          <button className={styles.secondary} disabled={!platformId || !text.trim()} title={!platformId ? 'Choose a platform first' : undefined} onClick={() => {
            const use = yearTouched ? year : suggestYear(text, new Date())
            setYear(use)
            read(text, use)
          }}>Preview sales</button>
        </div>
      ) : (
        <>
          {rows.length === 0 && <p className={styles.empty}>No lines to read.</p>}
          {rows.length > 0 && (
            <div className={styles.tableScroll}>
              <table className={styles.table}>
                <thead><tr><th></th><th>Name</th><th>Start</th><th>End</th><th>Notes</th></tr></thead>
                <tbody>
                  {rows.map(row => {
                    const problems = problemsWith(row, rows)
                    const notices = Array.from(new Set([...(row.start_date ? row.warnings.filter(w => !w.startsWith('No sale name')) : row.warnings), ...problems]))
                    return (
                      <tr key={row.key} className={row.include ? undefined : styles.skipped}>
                        <td><input type="checkbox" aria-label="Create this sale" checked={row.include} disabled={saving} onChange={e => edit(row.key, { include: e.target.checked })} /></td>
                        <td>
                          <input className={styles.cellInput} value={row.name} maxLength={200} disabled={saving} onChange={e => edit(row.key, { name: e.target.value })} />
                          {notices.length > 0 && <span className={styles.rowWarn}>{notices.join(' ')}</span>}
                          {!row.start_date && <span className={styles.rowRaw}>Line: {row.raw}</span>}
                        </td>
                        <td><input className={styles.cellInput} type="date" value={row.start_date} disabled={saving} onChange={e => edit(row.key, { start_date: e.target.value })} /></td>
                        <td><input className={styles.cellInput} type="date" value={row.end_date} disabled={saving} onChange={e => edit(row.key, { end_date: e.target.value })} /></td>
                        <td><input className={styles.cellInput} value={row.notes} maxLength={1000} disabled={saving} onChange={e => edit(row.key, { notes: e.target.value })} /></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className={styles.pasteFoot}>
            {blocking && <span className={styles.warn}>Fix or untick the lines with a missing name or wrong dates.</span>}
            <button className={styles.primary} disabled={saving || !platformId || ticked.length === 0 || blocking} onClick={createAll}>
              {saving ? 'Creating...' : `Create ${ticked.length} platform sale${ticked.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
