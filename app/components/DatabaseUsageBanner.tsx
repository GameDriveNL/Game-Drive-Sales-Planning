'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import styles from './DatabaseUsageBanner.module.css'

interface Usage { used_mb: number; limit_mb: number; percent: number; level: 'ok' | 'near' | 'over' }
interface ServiceWarning { service: string; label: string; level: 'near' | 'over'; detail: string; link?: string }

const DISMISSED = 'gd-db-banner-dismissed'

// Warns when the database or an outside service (Apify, Tavily, Gemini, YouTube) is nearly or
// completely out of room or credits, so nobody is surprised by the tool going read only or by
// scans quietly stopping. The database warning is shown to everyone. The service warnings come
// from /api/service-usage, which only people with API settings access can read, so everyone
// else simply never gets them.
export default function DatabaseUsageBanner() {
  const pathname = usePathname()
  const [usage, setUsage] = useState<Usage | null>(null)
  const [services, setServices] = useState<ServiceWarning[]>([])
  const [dismissed, setDismissed] = useState(false)

  const bannerRef = useRef<HTMLDivElement>(null)
  const onLogin = pathname === '/login' || pathname?.startsWith('/auth')

  // The banner appears after the page has loaded. Without this the browser keeps the content
  // where it was by scrolling down by the banner's height, which hides the banner itself.
  useEffect(() => {
    const root = document.documentElement
    root.style.overflowAnchor = 'none'
    return () => { root.style.overflowAnchor = '' }
  }, [])

  useEffect(() => {
    if (onLogin) return
    setDismissed(sessionStorage.getItem(DISMISSED) === 'true')
    fetch('/api/database-usage')
      .then(res => (res.ok ? res.json() : null))
      .then(json => { if (json) setUsage(json) })
      .catch(() => {})
    fetch('/api/service-usage')
      .then(res => (res.ok ? res.json() : null))
      .then(json => { if (json?.warnings) setServices(json.warnings) })
      .catch(() => {})
  }, [onLogin])

  const dbWarning = !!usage && usage.level !== 'ok'
  const visible = !onLogin && !dismissed && (dbWarning || services.length > 0)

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

  if (!visible) return null

  const anyOver = (usage?.level === 'over') || services.some(s => s.level === 'over')
  return (
    <div ref={bannerRef} className={`${styles.banner} ${anyOver ? styles.over : styles.near}`} role="alert">
      <div className={styles.lines}>
        {dbWarning && usage && (
          <span>
            <strong>{usage.level === 'over' ? 'The database is over its limit.' : 'The database is almost full.'}</strong>{' '}
            {usage.used_mb} MB of {usage.limit_mb} MB used ({usage.percent}%).{' '}
            {usage.level === 'over'
              ? 'Supabase can switch it to read only, and then nothing new can be saved. Please upgrade the plan or free up space.'
              : 'Please upgrade the plan or free up space soon.'}
          </span>
        )}
        {services.map(s => (
          <span key={s.service}>
            <strong>{s.label} {s.level === 'over' ? 'is out of credits or quota.' : 'is running low.'}</strong>{' '}
            {s.detail}
            {s.link && (
              <> <a className={styles.link} href={s.link} target="_blank" rel="noopener noreferrer">Open billing</a></>
            )}
          </span>
        ))}
      </div>
      <button type="button" className={styles.close} aria-label="Hide until the next visit"
        onClick={() => { sessionStorage.setItem(DISMISSED, 'true'); setDismissed(true) }}>×</button>
    </div>
  )
}
