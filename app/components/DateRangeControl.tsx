'use client'

/**
 * The date range filter used across the app: the same preset buttons on every
 * page, plus Custom, which shows From and To date fields.
 *
 * The page stays in charge of what a preset means for its query. valueMap
 * translates the standard presets to the values a page already uses.
 */

import { useEffect, useState } from 'react'
import styles from './DateRangeControl.module.css'

type StandardPreset = '7d' | '30d' | '60d' | '90d' | '12m' | 'all' | 'custom'

const STANDARD: { key: StandardPreset; label: string }[] = [
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '60d', label: '60D' },
  { key: '90d', label: '90D' },
  { key: '12m', label: '12M' },
  { key: 'all', label: 'All Time' },
]

interface Props {
  value: string
  onChange: (value: string) => void
  from: string
  to: string
  onFromChange: (date: string) => void
  onToChange: (date: string) => void
  /** Page's own value for a standard preset, where it differs from the key */
  valueMap?: Partial<Record<StandardPreset, string>>
  /** Standard presets this page's data cannot support */
  omit?: StandardPreset[]
  /** Page specific presets. Up to two are buttons, more go in a "More" menu. */
  extras?: { value: string; label: string }[]
}

// While someone types a year the browser reports 0002, 0020, 0202 on the way to 2026
const usable = (date: string) => date === '' || /^(19|20)\d{2}-\d{2}-\d{2}$/.test(date)

function DateField({ label, value, onCommit }: { label: string; value: string; onCommit: (date: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        type="date"
        value={draft}
        onChange={e => {
          setDraft(e.target.value)
          if (usable(e.target.value)) onCommit(e.target.value)
        }}
      />
    </label>
  )
}

export default function DateRangeControl({
  value, onChange, from, to, onFromChange, onToChange, valueMap = {}, omit = [], extras = [],
}: Props) {
  const own = (key: StandardPreset) => valueMap[key] ?? key
  const custom = own('custom')
  const asButtons = extras.length <= 2
  const buttons = [
    ...STANDARD.filter(p => !omit.includes(p.key)).map(p => ({ value: own(p.key), label: p.label })),
    ...(asButtons ? extras : []),
  ]
  const activeExtra = asButtons ? undefined : extras.find(e => e.value === value)

  const button = (option: { value: string; label: string }) => (
    <button
      key={option.value}
      type="button"
      className={`${styles.button} ${value === option.value ? styles.active : ''}`}
      aria-pressed={value === option.value}
      onClick={() => onChange(option.value)}
    >
      {option.label}
    </button>
  )

  return (
    <div className={styles.root}>
      <div className={styles.presets} role="group" aria-label="Date range">
        {buttons.map(button)}
        {!asButtons && (
          <select
            className={`${styles.button} ${styles.more} ${activeExtra ? styles.active : ''}`}
            value={activeExtra?.value ?? ''}
            onChange={e => { if (e.target.value) onChange(e.target.value) }}
            aria-label="More date ranges"
          >
            <option value="">More</option>
            {extras.map(e => <option key={e.value} value={e.value}>{e.label}</option>)}
          </select>
        )}
        {button({ value: custom, label: 'Custom' })}
      </div>
      {value === custom && (
        <div className={styles.custom}>
          <DateField label="From" value={from} onCommit={onFromChange} />
          <DateField label="To" value={to} onCommit={onToChange} />
        </div>
      )}
    </div>
  )
}
