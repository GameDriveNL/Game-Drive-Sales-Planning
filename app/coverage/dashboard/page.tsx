'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useSharedScope } from '@/lib/hooks/useSharedScope'
import DateRangeControl from '../../components/DateRangeControl'
import { Sidebar } from '../../components/Sidebar'
import { useAuth } from '@/lib/auth-context'
import { CoverageNav } from '../components/CoverageNav'
import ScanReviewNotice from '../../components/ScanReviewNotice'
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs'
import ScannerHealthPanel from '../components/ScannerHealthPanel'
import { CoverageImporter } from '../components/CoverageImporter'

// ─── Types ──────────────────────────────────────────────────────────────────

interface CoverageItem {
  id: string
  publish_date: string | null
  territory: string | null
  coverage_type: string | null
  monthly_unique_visitors: number | null
  review_score: number | null
  sentiment: string | null
  approval_status: string
  source_type: string
  outlet?: { id: string; name: string; tier: string | null; monthly_unique_visitors: number | null } | null
  game?: { id: string; name: string } | null
  noise_flags?: string[] | null
  title?: string | null
}

interface ClientOption { id: string; name: string }
interface GameOption { id: string; name: string; client_id: string }

// ─── Constants ──────────────────────────────────────────────────────────────

const TIER_COLORS: Record<string, string> = { A: '#16a34a', B: '#2563eb', C: '#ca8a04', D: '#6b7280' }
const SENTIMENT_COLORS: Record<string, string> = { positive: '#16a34a', neutral: '#6b7280', negative: '#dc2626', mixed: '#ca8a04' }
const COVERAGE_TYPE_COLORS: Record<string, string> = {
  news: '#2563eb', review: '#7c3aed', preview: '#0891b2', interview: '#059669',
  trailer: '#dc2626', stream: '#9333ea', video: '#ea580c', guide: '#65a30d',
  roundup: '#0284c7', mention: '#94a3b8', feature: '#d946ef', trailer_repost: '#f97316'
}
const SOURCE_COLORS: Record<string, string> = {
  rss: '#f97316', tavily: '#2563eb', youtube: '#dc2626', twitch: '#9333ea',
  reddit: '#ea580c', twitter: '#1e293b', tiktok: '#000', instagram: '#e11d48', manual: '#6b7280'
}

function formatNumber(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`
  return n.toLocaleString()
}

function getDateRange(period: string): { from: string; to: string } {
  const now = new Date()
  const to = now.toISOString().split('T')[0]
  let from: Date
  switch (period) {
    case '7d': from = new Date(now.getTime() - 7 * 86400000); break
    case '30d': from = new Date(now.getTime() - 30 * 86400000); break
    case '60d': from = new Date(now.getTime() - 60 * 86400000); break
    case '90d': from = new Date(now.getTime() - 90 * 86400000); break
    case '12m': from = new Date(now.getTime() - 365 * 86400000); break
    case 'ytd': from = new Date(now.getFullYear(), 0, 1); break
    default: from = new Date(now.getTime() - 30 * 86400000)
  }
  return { from: from.toISOString().split('T')[0], to }
}

// ─── Bar Chart Component ────────────────────────────────────────────────────

function BarChart({ data, colorMap, title }: { data: Record<string, number>; colorMap?: Record<string, string>; title: string }) {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1])
  const max = Math.max(...entries.map(e => e[1]), 1)

  return (
    <div style={{ backgroundColor: 'white', borderRadius: '12px', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
      <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#1e293b', marginBottom: '16px' }}>{title}</h3>
      {entries.length === 0 ? (
        <div style={{ color: '#94a3b8', fontSize: '13px', textAlign: 'center', padding: '20px' }}>No data</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {entries.map(([label, count]) => (
            <div key={label} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div style={{ width: '100px', fontSize: '12px', color: '#475569', textAlign: 'right', flexShrink: 0 }}>
                {label}
              </div>
              <div style={{ flex: 1, height: '22px', backgroundColor: '#f1f5f9', borderRadius: '4px', overflow: 'hidden', position: 'relative' }}>
                <div style={{
                  width: `${(count / max) * 100}%`,
                  height: '100%',
                  backgroundColor: colorMap?.[label] || '#2563eb',
                  borderRadius: '4px',
                  transition: 'width 0.3s ease',
                  minWidth: count > 0 ? '2px' : '0'
                }} />
                <span style={{
                  position: 'absolute', right: '6px', top: '50%', transform: 'translateY(-50%)',
                  fontSize: '11px', fontWeight: 500, color: '#475569'
                }}>
                  {count}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Component ──────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const { hasAccess, loading: authLoading } = useAuth()
  const canView = hasAccess('pr_coverage', 'view')
  const supabase = createClientComponentClient()

  const [items, setItems] = useState<CoverageItem[]>([])

  const [prevItems, setPrevItems] = useState<CoverageItem[] | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  // Reference data
  const [clients, setClients] = useState<ClientOption[]>([])
  const [games, setGames] = useState<GameOption[]>([])
  const [showImporter, setShowImporter] = useState(false)

  // Filters. Client and game are shared with the other pages
  const scope = useSharedScope({ clients, games })
  const clientFilter = scope.clientId
  const gameFilter = scope.gameId
  const itemsRequest = useRef(0)
  const [period, setPeriod] = useState('30d')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  // Operator-controlled noise filter. Default ON so client reports only
  // show items free of fan-crossover / sequel-speculation / music-remix
  // / app-store / low-audience / etc. Toggle off to include everything.
  const [excludeNoise, setExcludeNoise] = useState(true)

  // Fetch reference data
  useEffect(() => {
    if (!canView) return
    async function load() {
      const [clientsRes, gamesRes] = await Promise.all([
        supabase.from('clients').select('id, name').eq('pr_tracking_enabled', true).order('name'),
        supabase.from('games').select('id, name, client_id').eq('pr_tracking_enabled', true).order('name')
      ])
      if (clientsRes.data) setClients(clientsRes.data)
      if (gamesRes.data) setGames(gamesRes.data)
    }
    load()
  }, [canView, supabase])

  // The same length of time immediately before the selected dates
  useEffect(() => {
    if (!canView || !scope.ready) return
    setPrevItems(null)
    const range = period === 'custom'
      ? { from: customFrom, to: customTo }
      : getDateRange(period)
    const from = Date.parse(range.from)
    const to = Date.parse(range.to)
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return
    const day = 86400000
    const prevTo = from - day
    const prevFrom = prevTo - (to - from)
    const iso = (ms: number) => new Date(ms).toISOString().split('T')[0]
    const params = new URLSearchParams({ date_from: iso(prevFrom), date_to: iso(prevTo), limit: '5000' })
    if (clientFilter) params.set('client_id', clientFilter)
    if (gameFilter) params.set('game_id', gameFilter)
    let current = true
    fetch(`/api/coverage-items?${params}`)
      .then(res => (res.ok ? res.json() : null))
      .then(json => { if (current && json) setPrevItems(json.data || []) })
      .catch(err => console.error('Failed to fetch previous period:', err))
    return () => { current = false }
  }, [canView, scope.ready, clientFilter, gameFilter, period, customFrom, customTo])

  // Fetch coverage items
  const fetchItems = useCallback(async () => {
    // Only the newest request may fill the page
    const request = ++itemsRequest.current
    setIsLoading(true)
    const params = new URLSearchParams()
    if (clientFilter) params.set('client_id', clientFilter)
    if (gameFilter) params.set('game_id', gameFilter)

    // Date range
    const dateRange = period === 'custom'
      ? { from: customFrom, to: customTo }
      : getDateRange(period)
    if (dateRange.from) params.set('date_from', dateRange.from)
    if (dateRange.to) params.set('date_to', dateRange.to)
    params.set('limit', '5000')
    // Only approved items for dashboard stats
    // (include all for comprehensive view)

    try {
      const res = await fetch(`/api/coverage-items?${params}`)
      if (res.ok) {
        const json = await res.json()
        if (request !== itemsRequest.current) return
        setItems(json.data || [])
      }
    } catch (err) {
      console.error('Failed to fetch coverage items:', err)
    }
    if (request === itemsRequest.current) setIsLoading(false)
  }, [clientFilter, gameFilter, period, customFrom, customTo])

  useEffect(() => {
    if (canView && scope.ready) fetchItems()
  }, [canView, scope.ready, fetchItems])

  const choosePeriod = (next: string) => {
    // Custom opens on the dates already on screen, rather than on no dates at all
    if (next === 'custom' && period !== 'custom') {
      const current = getDateRange(period)
      setCustomFrom(current.from)
      setCustomTo(current.to)
    }
    setPeriod(next)
  }

  // Filter games by client
  const filteredGames = clientFilter ? games.filter(g => g.client_id === clientFilter) : games

  // Only approved items for main metrics. When excludeNoise=true, drop
  // anything whose noise_flags array is non-empty so the dashboard reflects
  // only PR-meaningful items (matches what a client expects in a report).
  const approved = useMemo(() => items.filter(i => {
    const isApproved = i.approval_status === 'auto_approved' || i.approval_status === 'manually_approved'
    if (!isApproved) return false
    if (excludeNoise && Array.isArray(i.noise_flags) && i.noise_flags.length > 0) return false
    return true
  }), [items, excludeNoise])

  // ─── Compute stats ──────────────────────────────────────────────────────

  // A YouTube video reaches its views, as in client reports; everything else its stored audience
  const itemReach = (item: (typeof approved)[number]) => {
    const meta = (item as { source_metadata?: { views?: unknown } | null }).source_metadata
    const views = (item as { source_type?: string | null }).source_type === 'youtube' ? Number(meta?.views) || 0 : 0
    return views || item.monthly_unique_visitors || item.outlet?.monthly_unique_visitors || 0
  }

  const totalCoverage = approved.length
  const totalAudienceReach = useMemo(() =>
    approved.reduce((sum, item) => sum + itemReach(item), 0),
    [approved]
  )
  // Real views where we have them (YouTube), otherwise ~3% of monthly visitors (industry standard)
  const itemViews = (item: (typeof approved)[number]) => {
    const meta = (item as { source_metadata?: { views?: unknown } | null }).source_metadata
    const views = (item as { source_type?: string | null }).source_type === 'youtube' ? Number(meta?.views) || 0 : 0
    return views || itemReach(item) * 0.03
  }
  const estimatedViews = Math.round(approved.reduce((sum, item) => sum + itemViews(item), 0))
  const uniqueOutlets = useMemo(() => {
    const set = new Set<string>()
    approved.forEach(i => { if (i.outlet?.id) set.add(i.outlet.id) })
    return set.size
  }, [approved])

  const averageTier = useMemo(() => {
    const tiers = approved.map(i => i.outlet?.tier).filter(Boolean) as string[]
    if (tiers.length === 0) return '—'
    const scores: Record<string, number> = { A: 4, B: 3, C: 2, D: 1 }
    const avg = tiers.reduce((sum, t) => sum + (scores[t] || 0), 0) / tiers.length
    if (avg >= 3.5) return 'A'
    if (avg >= 2.5) return 'B'
    if (avg >= 1.5) return 'C'
    return 'D'
  }, [approved])

  // Breakdowns
  const byTier = useMemo(() => {
    const map: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 }
    approved.forEach(i => { const t = i.outlet?.tier; if (t && t in map) map[t]++ })
    return map
  }, [approved])

  const byTerritory = useMemo(() => {
    const map: Record<string, number> = {}
    approved.forEach(i => {
      const t = i.territory || 'Unknown'
      map[t] = (map[t] || 0) + 1
    })
    return map
  }, [approved])

  const byType = useMemo(() => {
    const map: Record<string, number> = {}
    approved.forEach(i => {
      const t = i.coverage_type || 'unknown'
      map[t] = (map[t] || 0) + 1
    })
    return map
  }, [approved])

  const bySource = useMemo(() => {
    const map: Record<string, number> = {}
    approved.forEach(i => {
      map[i.source_type] = (map[i.source_type] || 0) + 1
    })
    return map
  }, [approved])

  const bySentiment = useMemo(() => {
    const map: Record<string, number> = {}
    approved.forEach(i => {
      const s = i.sentiment || 'unknown'
      map[s] = (map[s] || 0) + 1
    })
    return map
  }, [approved])

  // Top 10 outlets by monthly unique visitors (mirrors the report widget)
  const topOutlets = useMemo(() => {
    const map = new Map<string, { name: string; umv: number; tier: string; count: number }>()
    approved.forEach(i => {
      const o = i.outlet
      if (!o) return
      const id = o.id || o.name || 'unknown'
      const existing = map.get(id)
      if (existing) existing.count++
      else map.set(id, { name: o.name || '—', umv: o.monthly_unique_visitors || 0, tier: (o.tier as string) || '', count: 1 })
    })
    return Array.from(map.values()).sort((a, b) => b.umv - a.umv).slice(0, 10)
  }, [approved])

  // Timeline (coverage over time by week)
  const byWeek = useMemo(() => {
    const map: Record<string, number> = {}
    approved.forEach(i => {
      if (!i.publish_date) return
      const d = new Date(i.publish_date)
      const weekStart = new Date(d)
      weekStart.setDate(d.getDate() - d.getDay())
      const key = weekStart.toISOString().split('T')[0]
      map[key] = (map[key] || 0) + 1
    })
    return map
  }, [approved])

  // Period comparison, counted the same way as the figures above it
  const previousPeriodItems = useMemo(() => prevItems === null ? null : prevItems.filter(i => {
    if (i.approval_status !== 'auto_approved' && i.approval_status !== 'manually_approved') return false
    if (excludeNoise && Array.isArray(i.noise_flags) && i.noise_flags.length > 0) return false
    return true
  }), [prevItems, excludeNoise])

  // null hides the comparison: still loading, or there is no earlier period
  const prevCoverage = previousPeriodItems?.length ?? null
  const prevReach = previousPeriodItems
    ? previousPeriodItems.reduce((sum, i) => sum + itemReach(i), 0)
    : null
  const delta = (current: number, prev: number) => {
    // Guard every non-positive / non-finite previous value so we never divide by
    // zero and render "+∞". No baseline to compare against → "New" (or "—").
    if (!Number.isFinite(prev) || prev <= 0) return current > 0 ? 'New' : '—'
    const pct = ((current - prev) / prev) * 100
    if (!Number.isFinite(pct)) return current > 0 ? 'New' : '—'
    return `${pct > 0 ? '+' : ''}${pct.toFixed(0)}%`
  }

  // ─── Loading / Auth ─────────────────────────────────────────────────────

  if (authLoading || isLoading) {
    return (
      <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
        <Sidebar />
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <p>Loading...</p>
        </div>
      </div>
    )
  }

  if (!canView) {
    return (
      <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
        <Sidebar />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1rem' }}>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 600, color: '#1f2937' }}>Access Denied</h2>
          <p style={{ color: '#6b7280' }}>You don&apos;t have permission to view PR Coverage.</p>
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
      <Sidebar />

      <div style={{ flex: 1, padding: '32px', overflow: 'auto' }}>
        <div style={{ maxWidth: '1400px', margin: '0 auto' }}>
          {/* Header */}
          <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h1 style={{ fontSize: '28px', fontWeight: 700, color: '#1e293b', margin: 0 }}>Coverage Dashboard</h1>
              <p style={{ fontSize: '14px', color: '#64748b', margin: '4px 0 0 0' }}>
                PR performance summary and analytics
              </p>
            </div>
            <button
              onClick={() => setShowImporter(true)}
              style={{ padding: '8px 18px', backgroundColor: '#22223a', color: '#e0e0e8', border: '1px solid #2a2a3e', borderRadius: '8px', fontSize: '14px', fontWeight: 500, cursor: 'pointer' }}
            >
              Import CSV
            </button>
          </div>

          <CoverageNav />

          <ScanReviewNotice />

          {/* Filters */}
          <div style={{
            display: 'flex', gap: '10px', marginBottom: '24px', flexWrap: 'wrap', alignItems: 'center',
            backgroundColor: 'white', padding: '12px 16px', borderRadius: '10px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
          }}>
            <select value={clientFilter} onChange={e => scope.setClientId(e.target.value)}
              style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
              <option value="">All Clients</option>
              {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select value={gameFilter} onChange={e => scope.setGameId(e.target.value)}
              style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
              <option value="">All Games</option>
              {filteredGames.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
            <div style={{ flex: 1 }} />
            {/* No All Time: the figures are added up in the browser from at most 5,000 items */}
            <DateRangeControl
              value={period}
              onChange={choosePeriod}
              from={customFrom}
              to={customTo}
              onFromChange={setCustomFrom}
              onToChange={setCustomTo}
              omit={['all']}
              extras={[{ value: 'ytd', label: 'YTD' }]}
            />
          </div>

          {/* Noise filter toggle */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: '8px',
            padding: '8px 12px', marginBottom: '16px',
            backgroundColor: excludeNoise ? '#f0fdf4' : '#fef3c7',
            border: `1px solid ${excludeNoise ? '#bbf7d0' : '#fde68a'}`,
            borderRadius: '8px',
          }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px' }}>
              <input
                type="checkbox"
                checked={excludeNoise}
                onChange={e => setExcludeNoise(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <strong style={{ color: excludeNoise ? '#15803d' : '#92400e' }}>
                {excludeNoise ? 'Excluding suspected noise' : 'Including ALL coverage (incl. noise)'}
              </strong>
              <span style={{ color: '#64748b', fontSize: '12px' }}>
                — fan crossover, sequel speculation, music remixes, app-store listings, low-audience long tail
              </span>
            </label>
          </div>

          {/* Summary stat cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '12px', marginBottom: '24px' }}>
            {[
              { label: 'Total Coverage', value: totalCoverage, prev: prevCoverage, icon: '📰' },
              { label: 'Audience Reach', value: totalAudienceReach, prev: prevReach, icon: '👥', format: true },
              { label: 'Est. Views', value: estimatedViews, prev: previousPeriodItems ? Math.round(previousPeriodItems.reduce((sum, i) => sum + itemViews(i), 0)) : null, icon: '👁', format: true },
              { label: 'Unique Outlets', value: uniqueOutlets, prev: null, icon: '🏢' },
              { label: 'Avg Tier', value: averageTier, prev: null, icon: '⭐', isText: true }
            ].map((stat, i) => (
              <div key={i} style={{
                backgroundColor: 'white', borderRadius: '12px', padding: '20px',
                boxShadow: '0 1px 3px rgba(0,0,0,0.06)'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '4px' }}>{stat.label}</div>
                    <div style={{ fontSize: '28px', fontWeight: 700, color: '#1e293b' }}>
                      {stat.isText ? stat.value : (stat.format ? formatNumber(stat.value as number) : (stat.value as number).toLocaleString())}
                    </div>
                  </div>
                  <span style={{ fontSize: '24px' }}>{stat.icon}</span>
                </div>
                {stat.prev !== null && stat.prev !== undefined && (
                  <div style={{
                    marginTop: '8px', fontSize: '12px',
                    color: (stat.value as number) >= stat.prev ? '#16a34a' : '#dc2626'
                  }}>
                    {delta(stat.value as number, stat.prev)} vs previous period
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Charts grid */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '24px' }}>
            <BarChart data={byTier} colorMap={TIER_COLORS} title="Coverage by Tier" />
            <BarChart data={byType} colorMap={COVERAGE_TYPE_COLORS} title="Coverage by Type" />
            <BarChart data={bySentiment} colorMap={SENTIMENT_COLORS} title="Coverage by Sentiment" />
            <BarChart data={bySource} colorMap={SOURCE_COLORS} title="Coverage by Source" />
          </div>

          {/* Territory breakdown (full width) */}
          <div style={{ marginBottom: '24px' }}>
            <BarChart data={byTerritory} title="Coverage by Territory" />
          </div>

          {/* Top 10 outlets by monthly unique visitors */}
          {topOutlets.length > 0 && (
            <div style={{ background: 'white', borderRadius: '12px', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.06)', marginBottom: '24px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#1e293b', marginBottom: '16px' }}>Top 10 Outlets by Monthly Unique Visitors</h3>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '2px solid #e2e8f0', color: '#475569' }}>
                      <th style={{ padding: '8px 12px', fontWeight: 600 }}>#</th>
                      <th style={{ padding: '8px 12px', fontWeight: 600 }}>Outlet</th>
                      <th style={{ padding: '8px 12px', fontWeight: 600 }}>Tier</th>
                      <th style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 600 }}>UMV</th>
                      <th style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 600 }}>Items</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topOutlets.map((o, i) => (
                      <tr key={o.name + i} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px 12px', color: '#94a3b8' }}>{i + 1}</td>
                        <td style={{ padding: '8px 12px', fontWeight: 500, color: '#1e293b' }}>{o.name}</td>
                        <td style={{ padding: '8px 12px' }}>{o.tier || '—'}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', color: '#1e293b' }}>{o.umv ? o.umv.toLocaleString() : '—'}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', color: '#475569' }}>{o.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Scanner Health — collapsible ops panel. Default closed; expands to
              show per-scanner item rate, error rate, and last-fired heuristic. */}
          <ScannerHealthPanel />

          {/* Timeline (coverage over time) */}
          <div style={{ backgroundColor: 'white', borderRadius: '12px', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.06)', marginTop: '24px' }}>
            <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#1e293b', marginBottom: '16px' }}>Coverage Over Time (Weekly)</h3>
            {Object.keys(byWeek).length === 0 ? (
              <div style={{ color: '#94a3b8', fontSize: '13px', textAlign: 'center', padding: '20px' }}>No timeline data</div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: '4px', height: '120px' }}>
                {Object.entries(byWeek).sort((a, b) => a[0].localeCompare(b[0])).map(([week, count]) => {
                  const max = Math.max(...Object.values(byWeek), 1)
                  const height = (count / max) * 100
                  return (
                    <div key={week} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                      <div style={{ fontSize: '10px', color: '#475569', marginBottom: '2px' }}>{count}</div>
                      <div style={{
                        width: '100%', maxWidth: '40px',
                        height: `${height}%`, minHeight: count > 0 ? '4px' : '0',
                        backgroundColor: '#2563eb',
                        borderRadius: '4px 4px 0 0'
                      }} />
                      <div style={{ fontSize: '9px', color: '#94a3b8', marginTop: '4px', whiteSpace: 'nowrap' }}>
                        {new Date(week).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* CSV Import Modal — per Luuk's ask on card 4b0e6367 to have this on the Dashboard too, not just Feed */}
      <CoverageImporter
        isOpen={showImporter}
        onClose={() => setShowImporter(false)}
        clients={clients}
        games={games}
        onImportComplete={fetchItems}
      />
    </div>
  )
}
