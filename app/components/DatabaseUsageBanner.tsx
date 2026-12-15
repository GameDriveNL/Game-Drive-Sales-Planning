'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import styles from './DatabaseUsageBanner.module.css'

interface Usage { used_mb: number; limit_mb: number; percent: number; level: 'ok' | 'near' | 'over' }

const DISMISSED = 'gd-db-banner-dismissed'

// Warns when the database is nearly or completely full, so nobody is surprised
// by the tool going read only (see feedback card on the Supabase plan).
export default function DatabaseUsageBanner() {
  const pathname = usePathname()
  const [usage, setUsage] = useState<Usage | null>(null)
  const [dismissed, setDismissed] = useState(false)

  const bannerRef = useRef<HTMLDivElement>(null)
  const onLogin = pathname === '/login' || pathname?.startsWith('/auth')

  useEffect(() => {
    if (onLogin) return
    setDismissed(sessionStorage.getItem(DISMISSED) === 'true')
    fetch('/api/database-usage')
      .then(res => (res.ok ? res.json() : null))
      .then(json => { if (json) setUsage(json) })
      .catch(() => {})
  }, [onLogin])

  const visible = !onLogin && !!usage && usage.level !== 'ok' && !dismissed

  // The sidebar is fixed to the top of the window, so it has to move down by
  // the banner's height or it would cover the banner's left side
  useEffect(() => {
    const el = bannerRef.current
    if (!visible || !el) return
    const root = document.documentElement
    const update = () => root.style.setProperty('--gd-banner-height', `${el.offsetHeight}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => { observer.disconnect(); root.style.removeProperty('--gd-banner-height') }
  }, [visible])

  if (!visible || !usage) return null

  const over = usage.level === 'over'
  return (
    <div ref={bannerRef} className={`${styles.banner} ${over ? styles.over : styles.near}`} role="alert">
      <span>
        <strong>{over ? 'The database is over its limit.' : 'The database is almost full.'}</strong>{' '}
        {usage.used_mb} MB of {usage.limit_mb} MB used ({usage.percent}%).{' '}
        {over
          ? 'Supabase can switch it to read only, and then nothing new can be saved. Please upgrade the plan or free up space.'
          : 'Please upgrade the plan or free up space soon.'}
      </span>
      <button type="button" className={styles.close} aria-label="Hide until the next visit"
        onClick={() => { sessionStorage.setItem(DISMISSED, 'true'); setDismissed(true) }}>×</button>
    </div>
  )
}
