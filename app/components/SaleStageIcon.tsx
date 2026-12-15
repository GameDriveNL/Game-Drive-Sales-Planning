import { Check, Pencil, Play, Send, X } from 'lucide-react'
import styles from './SaleStageIcon.module.css'

export type SaleIconKind = 'drafted' | 'submitted' | 'approved' | 'live' | 'denied'

const ICONS: Record<SaleIconKind, { label: string; color: string; Icon: typeof Check }> = {
  drafted: { label: 'Drafted', color: '#64748b', Icon: Pencil },
  submitted: { label: 'Submitted', color: '#b45309', Icon: Send },
  approved: { label: 'Approved', color: '#15803d', Icon: Check },
  live: { label: 'Live', color: '#16a34a', Icon: Play },
  denied: { label: 'Denied', color: '#991b1b', Icon: X },
}

export function SaleStageIcon({ kind, title }: { kind: SaleIconKind; title?: string }) {
  const { label, color, Icon } = ICONS[kind]
  const text = title || label
  return (
    <span className={styles.icon} style={{ backgroundColor: color }} title={text} role="img" aria-label={text}>
      <Icon size={10} strokeWidth={3} aria-hidden="true" fill={kind === 'live' ? 'currentColor' : 'none'} />
    </span>
  )
}

export function SaleStageLegend() {
  return (
    <div className={styles.legend}>
      {(Object.keys(ICONS) as SaleIconKind[]).map(kind => (
        <span key={kind} className={styles.legendItem}>
          <SaleStageIcon kind={kind} />
          {ICONS[kind].label}
        </span>
      ))}
    </div>
  )
}
