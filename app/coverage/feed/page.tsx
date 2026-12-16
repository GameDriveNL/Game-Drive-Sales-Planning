'use client'

import { isSteamPage, youtubeReach } from '@/lib/coverage-metrics'
import { useState, useEffect, useCallback, useRef } from 'react'
import { Sidebar } from '../../components/Sidebar'
import { useAuth } from '@/lib/auth-context'
import { CoverageNav } from '../components/CoverageNav'
import { CoverageImporter } from '../components/CoverageImporter'
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs'
import AnnotationSidebar, { CorrelationCandidate } from '@/app/components/AnnotationSidebar'
import CoverageHealth from '../components/CoverageHealth'
import { decodeEntities } from '@/lib/decode-entities'
import { useSharedScope } from '@/lib/hooks/useSharedScope'
import DateRangeControl from '@/app/components/DateRangeControl'

function getOutletDisplayName(item: CoverageItem): string {
  if (item.outlet?.name && item.outlet.name !== 'Unknown') return item.outlet.name
  // Fallback: extract from source_metadata (e.g. YouTube channel_name)
  const meta = item.source_metadata as Record<string, unknown> | null
  if (meta?.channel_name) return String(meta.channel_name)
  if (meta?.user_name) return String(meta.user_name)
  if (meta?.author_name) return String(meta.author_name)
  // Fallback: extract readable name from URL domain
  if (item.url) {
    try {
      const domain = new URL(item.url).hostname.replace(/^www\./, '')
      // Strip TLD and capitalize
      const name = domain.replace(/\.(com|net|org|co\.uk|io|gg|tv|info|me|cc|dev|app|news|games)$/i, '')
        .replace(/\./g, ' ')
        .split(/[\s\-_]+/)
        .filter(Boolean)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')
      if (name) return name
    } catch { /* ignore */ }
  }
  return '—'
}

function ensureDate(d: string | null): string {
  if (d) return d
  return '—'
}

// ─── Types ──────────────────────────────────────────────────────────────────

interface CoverageItem {
  id: string
  client_id: string | null
  game_id: string | null
  outlet_id: string | null
  campaign_id: string | null
  title: string
  url: string
  publish_date: string | null
  territory: string | null
  coverage_type: string | null
  monthly_unique_visitors: number | null
  review_score: number | null
  quotes: string | null
  sentiment: string | null
  relevance_score: number | null
  relevance_reasoning: string | null
  is_ai_generated: boolean | null
  approval_status: string
  source_type: string
  source_metadata?: Record<string, unknown> | null
  campaign_section: string | null
  duplicate_group_id: string | null
  is_original: boolean
  syndication_count: number
  discovered_at: string
  created_at: string
  outlet?: { id: string; name: string; domain: string | null; tier: string | null; monthly_unique_visitors: number | null } | null
  game?: { id: string; name: string } | null
  client?: { id: string; name: string } | null
  campaign?: { id: string; name: string } | null
}

interface GameOption { id: string; name: string; client_id: string }
interface ClientOption { id: string; name: string }
interface CampaignOption { id: string; name: string; client_id: string | null; game_id: string | null }

// ─── Constants ──────────────────────────────────────────────────────────────

const COVERAGE_TYPES = ['news', 'review', 'preview', 'interview', 'trailer', 'trailer_repost', 'stream', 'video', 'guide', 'roundup', 'mention', 'feature', 'informational']
const SENTIMENTS = ['positive', 'neutral', 'negative', 'mixed']
const APPROVAL_STATUSES = ['auto_approved', 'pending_review', 'rejected', 'manually_approved']
const SOURCE_TYPES = ['rss', 'tavily', 'youtube', 'twitch', 'reddit', 'twitter', 'tiktok', 'instagram', 'manual']

const APPROVAL_COLORS: Record<string, { bg: string; text: string }> = {
  auto_approved: { bg: '#dcfce7', text: '#166534' },
  manually_approved: { bg: '#dcfce7', text: '#166534' },
  pending_review: { bg: '#fef9c3', text: '#854d0e' },
  rejected: { bg: '#fee2e2', text: '#dc2626' }
}

const SENTIMENT_COLORS: Record<string, { bg: string; text: string }> = {
  positive: { bg: '#dcfce7', text: '#166534' },
  neutral: { bg: '#f3f4f6', text: '#374151' },
  negative: { bg: '#fee2e2', text: '#dc2626' },
  mixed: { bg: '#fef9c3', text: '#854d0e' }
}

const TIER_COLORS: Record<string, { bg: string; text: string }> = {
  A: { bg: '#dcfce7', text: '#166534' },
  B: { bg: '#dbeafe', text: '#1e40af' },
  C: { bg: '#fef9c3', text: '#854d0e' },
  D: { bg: '#f3f4f6', text: '#374151' }
}

function formatNumber(n: number | null | undefined): string {
  if (n == null) return '—'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`
  return n.toLocaleString()
}

function formatDate(d: string | null): string {
  if (!d) return '—'
  // Parse the date part as a local date (avoids the UTC-midnight → previous-day
  // shift) and render one consistent EU-style format app-wide (e.g. "9 Apr 2026").
  const [y, m, day] = d.split('T')[0].split('-').map(Number)
  if (!y || !m || !day) return '—'
  return new Date(y, m - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

// ─── Component ──────────────────────────────────────────────────────────────

export default function CoverageFeedPage() {
  const { hasAccess, loading: authLoading } = useAuth()
  const canView = hasAccess('pr_coverage', 'view')
  const canEdit = hasAccess('pr_coverage', 'edit')
  const supabase = createClientComponentClient()

  // Data
  const [items, setItems] = useState<CoverageItem[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isLoadingMore, setIsLoadingMore] = useState(false)

  // Reference data
  const [clients, setClients] = useState<ClientOption[]>([])
  const [games, setGames] = useState<GameOption[]>([])
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([])

  // Filters. Client and game are shared with the other pages
  const scope = useSharedScope({ clients, games })
  const clientFilter = scope.clientId
  const gameFilter = scope.gameId
  const itemsRequest = useRef(0)
  const [datePreset, setDatePreset] = useState('all')
  const [typeFilter, setTypeFilter] = useState('')
  const [sentimentFilter, setSentimentFilter] = useState('')
  const [approvalFilter, setApprovalFilter] = useState('')
  const [sourceFilter, setSourceFilter] = useState('')
  const [tierFilter, setTierFilter] = useState('')
  const [territoryFilter, setTerritoryFilter] = useState('')
  const [campaignFilter, setCampaignFilter] = useState('')
  const [aiFilter, setAiFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [debouncedDateFrom, setDebouncedDateFrom] = useState('')
  const [debouncedDateTo, setDebouncedDateTo] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const searchTimeout = useRef<NodeJS.Timeout | null>(null)
  const dateTimeout = useRef<NodeJS.Timeout | null>(null)

  // Sort
  const [sortBy, setSortBy] = useState('monthly_unique_visitors')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  // View mode
  const [viewMode, setViewMode] = useState<'all' | 'pending' | 'correlations'>('all')
  const [hideDuplicates, setHideDuplicates] = useState(false)

  // Correlations
  const [correlationCandidates, setCorrelationCandidates] = useState<CorrelationCandidate[]>([])
  const [correlationCount, setCorrelationCount] = useState(0)
  const [selectedCandidate, setSelectedCandidate] = useState<CorrelationCandidate | null>(null)
  const [showAnnotationSidebar, setShowAnnotationSidebar] = useState(false)

  // Selection
  const [selected, setSelected] = useState<Set<string>>(new Set())

  // Import modal
  const [showImporter, setShowImporter] = useState(false)

  // Manual add modal
  const [showAddModal, setShowAddModal] = useState(false)
  const [addUrl, setAddUrl] = useState('')
  const [addTitle, setAddTitle] = useState('')
  const [addOutlet, setAddOutlet] = useState('')
  const [addDate, setAddDate] = useState('')
  const [addTerritory, setAddTerritory] = useState('')
  const [addType, setAddType] = useState('')
  const [addVisitors, setAddVisitors] = useState('')
  const [addClientId, setAddClientId] = useState('')
  const [addGameId, setAddGameId] = useState('')
  const [addCampaignId, setAddCampaignId] = useState('')
  const [addReviewScore, setAddReviewScore] = useState('')
  const [addSentiment, setAddSentiment] = useState('')
  const [addQuotes, setAddQuotes] = useState('')
  const [addingItem, setAddingItem] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)
  const [showMoreOptions, setShowMoreOptions] = useState(false)

  // Debounced search (800ms so user can finish typing)
  useEffect(() => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current)
    searchTimeout.current = setTimeout(() => setDebouncedSearch(search), 800)
    return () => { if (searchTimeout.current) clearTimeout(searchTimeout.current) }
  }, [search])

  // Debounced date filters (1200ms so user can finish typing the full year)
  useEffect(() => {
    if (dateTimeout.current) clearTimeout(dateTimeout.current)
    dateTimeout.current = setTimeout(() => {
      setDebouncedDateFrom(dateFrom)
      setDebouncedDateTo(dateTo)
    }, 1200)
    return () => { if (dateTimeout.current) clearTimeout(dateTimeout.current) }
  }, [dateFrom, dateTo])

  // Fetch reference data
  useEffect(() => {
    if (!canView) return
    async function load() {
      const [clientsRes, gamesRes, campaignsRes] = await Promise.all([
        supabase.from('clients').select('id, name').order('name'),
        supabase.from('games').select('id, name, client_id').order('name'),
        supabase.from('coverage_campaigns').select('id, name, client_id, game_id').order('name')
      ])
      if (clientsRes.data) setClients(clientsRes.data)
      if (gamesRes.data) setGames(gamesRes.data)
      if (campaignsRes.data) setCampaigns(campaignsRes.data)
    }
    load()
  }, [canView, supabase])

  // Build the query string for the current filters
  const buildParams = useCallback(() => {
    const params = new URLSearchParams()
    if (clientFilter) params.set('client_id', clientFilter)
    if (gameFilter) params.set('game_id', gameFilter)
    if (typeFilter) params.set('coverage_type', typeFilter)
    if (sentimentFilter) params.set('sentiment', sentimentFilter)
    if (viewMode === 'pending') params.set('approval_status', 'pending_review')
    else if (approvalFilter) params.set('approval_status', approvalFilter)
    if (sourceFilter) params.set('source_type', sourceFilter)
    if (tierFilter) params.set('tier', tierFilter)
    if (territoryFilter) params.set('territory', territoryFilter)
    if (campaignFilter) params.set('campaign_id', campaignFilter)
    if (debouncedDateFrom) params.set('date_from', debouncedDateFrom)
    if (debouncedDateTo) params.set('date_to', debouncedDateTo)
    if (debouncedSearch) params.set('search', debouncedSearch)
    if (hideDuplicates) params.set('hide_duplicates', 'true')
    if (aiFilter) params.set('is_ai_generated', aiFilter)
    params.set('sort_by', sortBy)
    params.set('sort_dir', sortDir)
    params.set('limit', '200')
    return params
  }, [clientFilter, gameFilter, typeFilter, sentimentFilter, approvalFilter, sourceFilter, tierFilter, territoryFilter, campaignFilter, aiFilter, debouncedDateFrom, debouncedDateTo, debouncedSearch, sortBy, sortDir, viewMode, hideDuplicates])

  // Fetch coverage items. Shows an error (with Retry) when the request fails,
  // instead of an empty list that looks like "no coverage".
  const fetchItems = useCallback(async () => {
    // Only the newest request may fill the list; a slow one for the previous filters is dropped
    const request = ++itemsRequest.current
    setIsLoading(true)
    setLoadError(null)
    try {
      const res = await fetch(`/api/coverage-items?${buildParams()}`)
      if (res.ok) {
        const json = await res.json()
        if (request !== itemsRequest.current) return
        setItems(json.data || [])
        setTotalCount(json.count || 0)
      } else {
        const body = await res.json().catch(() => ({}))
        if (request !== itemsRequest.current) return
        setItems([])
        setTotalCount(0)
        setLoadError(body?.error || `Could not load coverage (error ${res.status})`)
      }
    } catch (err) {
      console.error('Failed to fetch coverage items:', err)
      if (request !== itemsRequest.current) return
      setItems([])
      setTotalCount(0)
      setLoadError('Could not reach the server. Check your connection and retry.')
    }
    setIsLoading(false)
  }, [buildParams])

  // Append the next page of 200 to the list
  const loadMore = useCallback(async () => {
    const request = itemsRequest.current
    setIsLoadingMore(true)
    try {
      const params = buildParams()
      params.set('offset', String(items.length))
      const res = await fetch(`/api/coverage-items?${params}`)
      if (res.ok) {
        const json = await res.json()
        if (request !== itemsRequest.current) { setIsLoadingMore(false); return }
        const seen = new Set(items.map(i => i.id))
        const fresh = (json.data || []).filter((i: CoverageItem) => !seen.has(i.id))
        setItems(prev => [...prev, ...fresh])
        setTotalCount(json.count || 0)
      } else {
        const body = await res.json().catch(() => ({}))
        setLoadError(body?.error || `Could not load more (error ${res.status})`)
      }
    } catch (err) {
      console.error('Failed to load more coverage items:', err)
      setLoadError('Could not load more. Retry.')
    }
    setIsLoadingMore(false)
  }, [buildParams, items])

  useEffect(() => {
    if (canView && scope.ready) fetchItems()
  }, [canView, scope.ready, fetchItems])

  // Fetch correlation candidates
  const fetchCorrelations = useCallback(async () => {
    try {
      const res = await fetch('/api/correlation-candidates?status=pending')
      if (res.ok) {
        const json = await res.json()
        const data = json.data || json || []
        setCorrelationCandidates(Array.isArray(data) ? data : [])
        setCorrelationCount(Array.isArray(data) ? data.length : 0)
      }
    } catch (err) {
      console.error('Failed to fetch correlation candidates:', err)
    }
  }, [])

  useEffect(() => {
    if (canView) fetchCorrelations()
  }, [canView, fetchCorrelations])

  useEffect(() => {
    if (viewMode === 'correlations') fetchCorrelations()
  }, [viewMode, fetchCorrelations])

  // Correlation actions
  const handleCorrelationAction = async (id: string, status: 'rejected' | 'inconclusive') => {
    try {
      await fetch('/api/correlation-candidates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status })
      })
      fetchCorrelations()
    } catch (err) {
      console.error('Failed to update correlation candidate:', err)
    }
  }

  const handleCorrelationApprove = (candidate: CorrelationCandidate) => {
    setSelectedCandidate(candidate)
    setShowAnnotationSidebar(true)
  }

  const getConfidenceLabel = (score: number): { label: string; bg: string; color: string } => {
    if (score >= 0.7) return { label: 'high', bg: '#dcfce7', color: '#166534' }
    if (score >= 0.4) return { label: 'medium', bg: '#fef9c3', color: '#854d0e' }
    return { label: 'low', bg: '#fee2e2', color: '#dc2626' }
  }

  // Actions
  const handleApprove = async (id: string) => {
    await fetch('/api/coverage-items', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, approval_status: 'manually_approved' })
    })
    fetchItems()
  }

  const handleReject = async (id: string) => {
    await fetch('/api/coverage-items', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, approval_status: 'rejected' })
    })
    fetchItems()
  }

  const handleBulkAction = async (status: string) => {
    if (selected.size === 0) return
    await fetch('/api/coverage-items', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bulk_ids: Array.from(selected), approval_status: status })
    })
    setSelected(new Set())
    fetchItems()
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this coverage item? This cannot be undone.')) return
    await fetch(`/api/coverage-items?id=${id}`, { method: 'DELETE' })
    fetchItems()
  }

  const handleBulkDelete = async () => {
    if (selected.size === 0) return
    if (!confirm(`Delete ${selected.size} coverage item${selected.size > 1 ? 's' : ''}? This cannot be undone.`)) return
    await fetch('/api/coverage-items', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bulk_ids: Array.from(selected) })
    })
    setSelected(new Set())
    fetchItems()
  }

  // Manual add item
  const resetAddForm = () => {
    setAddUrl(''); setAddTitle(''); setAddOutlet(''); setAddDate('')
    setAddTerritory(''); setAddType(''); setAddVisitors('')
    setAddClientId(''); setAddGameId(''); setAddCampaignId('')
    setAddReviewScore(''); setAddSentiment(''); setAddQuotes('')
    setAddError(null); setShowMoreOptions(false)
  }

  const handleAddItem = async () => {
    if (!addUrl.trim() || !addTitle.trim()) {
      setAddError('URL and Title are required.')
      return
    }
    setAddingItem(true)
    setAddError(null)
    try {
      const body: Record<string, unknown> = {
        url: addUrl.trim(),
        title: addTitle.trim(),
        source_type: 'manual',
        approval_status: 'manually_approved'
      }
      if (addOutlet.trim()) body.outlet_name = addOutlet.trim()
      if (addDate) body.publish_date = addDate
      if (addTerritory.trim()) body.territory = addTerritory.trim()
      if (addType) body.coverage_type = addType
      if (addVisitors) body.monthly_unique_visitors = Number(addVisitors)
      if (addClientId) body.client_id = addClientId
      if (addGameId) body.game_id = addGameId
      if (addCampaignId) body.campaign_id = addCampaignId
      if (addReviewScore) body.review_score = Number(addReviewScore)
      if (addSentiment) body.sentiment = addSentiment
      if (addQuotes.trim()) body.quotes = addQuotes.trim()

      const res = await fetch('/api/coverage-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'Failed to add item')
      }
      setShowAddModal(false)
      resetAddForm()
      fetchItems()
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Failed to add item')
    }
    setAddingItem(false)
  }

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    } else {
      setSortBy(col)
      setSortDir(col === 'title' ? 'asc' : 'desc')
    }
  }

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (selected.size === items.length) {
      setSelected(new Set())
    } else {
      setSelected(new Set(items.map(i => i.id)))
    }
  }

  const sortIcon = (col: string) => {
    if (sortBy !== col) return ' ↕'
    return sortDir === 'asc' ? ' ↑' : ' ↓'
  }

  const applyDatePreset = (preset: string) => {
    setDatePreset(preset)
    // Custom keeps the dates already set, so they can be adjusted
    if (preset === 'custom') return
    let from = '', to = ''
    if (preset !== 'all') {
      const now = new Date()
      const days: Record<string, number> = { '7d': 7, '30d': 30, '60d': 60, '90d': 90, '12m': 365 }
      const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      from = fmt(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days[preset]))
      to = fmt(now)
    }
    // A preset is a finished choice, so it skips the wait that typed dates get
    setDateFrom(from); setDateTo(to)
    setDebouncedDateFrom(from); setDebouncedDateTo(to)
  }

  // Filter games by selected client
  const filteredGames = clientFilter ? games.filter(g => g.client_id === clientFilter) : games
  const filteredCampaigns = clientFilter
    ? campaigns.filter(c => c.client_id === clientFilter)
    : campaigns

  // Stats
  const pendingCount = items.filter(i => i.approval_status === 'pending_review').length
  const approvedCount = items.filter(i => i.approval_status === 'manually_approved' || i.approval_status === 'auto_approved').length
  const rejectedCount = items.filter(i => i.approval_status === 'rejected').length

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
        <div style={{ margin: '0 auto' }}>
          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
            <div>
              <h1 style={{ fontSize: '28px', fontWeight: 700, color: '#1e293b', margin: 0 }}>Coverage Feed</h1>
              <p style={{ fontSize: '14px', color: '#64748b', margin: '4px 0 0 0' }}>
                Review, approve, and manage incoming media coverage
              </p>
            </div>
            {canEdit && (
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  onClick={() => setShowImporter(true)}
                  style={{ padding: '8px 18px', backgroundColor: '#22223a', color: '#e0e0e8', border: '1px solid #2a2a3e', borderRadius: '8px', fontSize: '14px', fontWeight: 500, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  Import CSV
                </button>
                <button
                  onClick={() => { resetAddForm(); setShowAddModal(true) }}
                  style={{ padding: '8px 18px', backgroundColor: '#b8232f', color: 'white', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 500, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  + Add Item
                </button>
                <button
                  onClick={() => { setSelectedCandidate(null); setShowAnnotationSidebar(true) }}
                  title="Mark a date-tied event (sale start, trailer release, etc.) so it shows on the Sales Timeline's annotation lane and this report's charts"
                  style={{ padding: '8px 18px', backgroundColor: '#fff', color: '#b8232f', border: '1px solid #b8232f', borderRadius: '8px', fontSize: '14px', fontWeight: 500, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                >
                  + Add Annotation
                </button>
              </div>
            )}
          </div>

          <CoverageNav />

          {/* Coverage Health Dashboard */}
          <CoverageHealth />

          {/* View mode toggle + stats */}
          <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', alignItems: 'center' }}>
            <button
              onClick={() => setViewMode('all')}
              style={{
                padding: '8px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: 500, cursor: 'pointer',
                backgroundColor: viewMode === 'all' ? '#b8232f' : 'white',
                color: viewMode === 'all' ? 'white' : '#475569',
                border: viewMode === 'all' ? '1px solid #b8232f' : '1px solid #e2e8f0'
              }}
            >
              All Coverage ({totalCount})
            </button>
            <button
              onClick={() => setViewMode('pending')}
              style={{
                padding: '8px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: 500, cursor: 'pointer',
                backgroundColor: viewMode === 'pending' ? '#f59e0b' : 'white',
                color: viewMode === 'pending' ? 'white' : '#475569',
                border: viewMode === 'pending' ? '1px solid #f59e0b' : '1px solid #e2e8f0'
              }}
            >
              Review Queue ({pendingCount})
            </button>
            <button
              onClick={() => setViewMode('correlations')}
              style={{
                padding: '8px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: 500, cursor: 'pointer',
                backgroundColor: viewMode === 'correlations' ? '#7c3aed' : 'white',
                color: viewMode === 'correlations' ? 'white' : '#475569',
                border: viewMode === 'correlations' ? '1px solid #7c3aed' : '1px solid #e2e8f0'
              }}
            >
              Correlations ({correlationCount})
            </button>
            <button
              onClick={() => setHideDuplicates(!hideDuplicates)}
              style={{
                padding: '8px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: 500, cursor: 'pointer',
                backgroundColor: hideDuplicates ? '#7c3aed' : 'white',
                color: hideDuplicates ? 'white' : '#475569',
                border: hideDuplicates ? '1px solid #7c3aed' : '1px solid #e2e8f0'
              }}
            >
              {hideDuplicates ? 'Showing Unique' : 'Collapse Duplicates'}
            </button>
            <div style={{ flex: 1 }} />
            <div style={{ display: 'flex', gap: '8px', fontSize: '13px' }}>
              <span style={{ padding: '4px 10px', borderRadius: '6px', backgroundColor: '#dcfce7', color: '#166534' }}>
                {approvedCount} approved
              </span>
              <span style={{ padding: '4px 10px', borderRadius: '6px', backgroundColor: '#fef9c3', color: '#854d0e' }}>
                {pendingCount} pending
              </span>
              <span style={{ padding: '4px 10px', borderRadius: '6px', backgroundColor: '#fee2e2', color: '#dc2626' }}>
                {rejectedCount} rejected
              </span>
            </div>
          </div>

          {/* Correlations View */}
          {viewMode === 'correlations' && (
            <div style={{ backgroundColor: 'white', borderRadius: '10px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: '900px', borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
                      <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>Game</th>
                      <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>Event</th>
                      <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>Outlet / Source</th>
                      <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>Suspected Effect</th>
                      <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>Confidence</th>
                      <th style={{ textAlign: 'right', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {correlationCandidates.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ padding: '60px 16px', textAlign: 'center', color: '#94a3b8' }}>
                          No pending correlation candidates.
                          <div style={{ marginTop: '8px', fontSize: '13px' }}>
                            Candidates will appear here when the system detects potential coverage-to-sales correlations.
                          </div>
                        </td>
                      </tr>
                    ) : (
                      correlationCandidates.map((c, i) => {
                        const conf = getConfidenceLabel(c.detection_confidence)
                        return (
                          <tr key={c.id} style={{ borderBottom: '1px solid #f1f5f9', backgroundColor: i % 2 === 0 ? 'white' : '#fafbfc' }}>
                            <td style={{ padding: '8px 12px', fontWeight: 500, color: '#1e293b' }}>
                              {c.game?.name || '—'}
                              {c.coverage_item?.title && (
                                <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
                                  {c.coverage_item.url ? (
                                    <a href={c.coverage_item.url} target="_blank" rel="noopener noreferrer" style={{ color: '#64748b', textDecoration: 'none' }}>
                                      {decodeEntities(c.coverage_item.title).length > 50 ? decodeEntities(c.coverage_item.title).substring(0, 50) + '...' : decodeEntities(c.coverage_item.title)}
                                    </a>
                                  ) : c.coverage_item.title.length > 50 ? c.coverage_item.title.substring(0, 50) + '...' : c.coverage_item.title}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '8px 12px' }}>
                              <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#f1f5f9', color: '#475569' }}>
                                {c.event_type.replace(/_/g, ' ')}
                              </span>
                              <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
                                {formatDate(c.event_date)}
                              </div>
                            </td>
                            <td style={{ padding: '8px 12px', color: '#64748b', fontSize: '13px' }}>
                              {c.outlet_or_source || '—'}
                            </td>
                            <td style={{ padding: '8px 12px' }}>
                              <span style={{ fontWeight: 500, color: '#1e293b' }}>{c.suspected_effect.replace(/_/g, ' ')}</span>
                              <span style={{
                                marginLeft: '6px', fontSize: '11px', padding: '1px 6px', borderRadius: '4px',
                                backgroundColor: c.direction === 'positive' ? '#dcfce7' : c.direction === 'negative' ? '#fee2e2' : '#f3f4f6',
                                color: c.direction === 'positive' ? '#166534' : c.direction === 'negative' ? '#dc2626' : '#374151'
                              }}>
                                {c.direction}
                              </span>
                            </td>
                            <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                              <span style={{
                                fontSize: '11px', padding: '2px 8px', borderRadius: '9999px', fontWeight: 600,
                                backgroundColor: conf.bg, color: conf.color
                              }}>
                                {conf.label}
                              </span>
                            </td>
                            <td style={{ padding: '8px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'flex', gap: '4px', justifyContent: 'flex-end' }}>
                                <button
                                  onClick={() => handleCorrelationApprove(c)}
                                  style={{ padding: '3px 8px', backgroundColor: '#dcfce7', color: '#166534', border: '1px solid #86efac', borderRadius: '4px', fontSize: '11px', cursor: 'pointer', fontWeight: 500 }}
                                >
                                  Approve
                                </button>
                                <button
                                  onClick={() => handleCorrelationAction(c.id, 'rejected')}
                                  style={{ padding: '3px 8px', backgroundColor: '#fee2e2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '4px', fontSize: '11px', cursor: 'pointer', fontWeight: 500 }}
                                >
                                  Reject
                                </button>
                                <button
                                  onClick={() => handleCorrelationAction(c.id, 'inconclusive')}
                                  style={{ padding: '3px 8px', backgroundColor: '#f3f4f6', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '4px', fontSize: '11px', cursor: 'pointer', fontWeight: 500 }}
                                >
                                  Inconclusive
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <div style={{ padding: '12px 16px', borderTop: '1px solid #f1f5f9', fontSize: '13px', color: '#64748b' }}>
                {correlationCandidates.length} pending correlation{correlationCandidates.length !== 1 ? 's' : ''}
              </div>
            </div>
          )}

          {/* Filters */}
          {viewMode !== 'correlations' && <div style={{
            backgroundColor: 'white', padding: '16px', borderRadius: '10px',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05)', marginBottom: '16px'
          }}>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <input
                type="text"
                placeholder="Search titles..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                style={{ flex: '1 1 180px', padding: '7px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px' }}
              />
              <select value={clientFilter} onChange={e => { scope.setClientId(e.target.value); setCampaignFilter('') }}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
                <option value="">All Clients</option>
                {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select value={gameFilter} onChange={e => scope.setGameId(e.target.value)}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
                <option value="">All Games</option>
                {filteredGames.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
              <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
                <option value="">All Types</option>
                {COVERAGE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
              <select value={tierFilter} onChange={e => setTierFilter(e.target.value)}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
                <option value="">All Tiers</option>
                {['A', 'B', 'C', 'D'].map(t => <option key={t} value={t}>Tier {t}</option>)}
              </select>
              <select value={sentimentFilter} onChange={e => setSentimentFilter(e.target.value)}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
                <option value="">All Sentiments</option>
                {SENTIMENTS.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              {viewMode !== 'pending' && (
                <select value={approvalFilter} onChange={e => setApprovalFilter(e.target.value)}
                  style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
                  <option value="">All Statuses</option>
                  {APPROVAL_STATUSES.map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                </select>
              )}
              <select value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
                <option value="">All Sources</option>
                {SOURCE_TYPES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={aiFilter} onChange={e => setAiFilter(e.target.value)}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: aiFilter === 'true' ? '#fef2f2' : 'white' }}>
                <option value="">AI Filter</option>
                <option value="true">AI-Generated Only</option>
                <option value="false">Human-Written Only</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: '10px', marginTop: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{ fontSize: '12px', color: '#64748b' }}>Date:</label>
              <DateRangeControl
                value={datePreset}
                onChange={applyDatePreset}
                from={dateFrom}
                to={dateTo}
                onFromChange={setDateFrom}
                onToChange={setDateTo}
              />
              <select value={campaignFilter} onChange={e => setCampaignFilter(e.target.value)}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', backgroundColor: 'white' }}>
                <option value="">All Campaigns</option>
                {filteredCampaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {(clientFilter || gameFilter || typeFilter || sentimentFilter || approvalFilter || sourceFilter || tierFilter || dateFrom || dateTo || search || campaignFilter || aiFilter) && (
                <button
                  onClick={() => {
                    scope.clearScope(); setDatePreset('all'); setTypeFilter(''); setSentimentFilter('')
                    setApprovalFilter(''); setSourceFilter(''); setTierFilter(''); setTerritoryFilter('')
                    setDateFrom(''); setDateTo(''); setSearch(''); setCampaignFilter(''); setAiFilter('')
                  }}
                  style={{ padding: '6px 12px', fontSize: '12px', color: '#ef4444', backgroundColor: 'white', border: '1px solid #fecaca', borderRadius: '6px', cursor: 'pointer' }}
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>}

          {/* Bulk actions */}
          {viewMode !== 'correlations' && canEdit && selected.size > 0 && (
            <div style={{
              backgroundColor: '#eff6ff', padding: '10px 16px', borderRadius: '8px',
              marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '12px',
              border: '1px solid #bfdbfe'
            }}>
              <span style={{ fontSize: '13px', fontWeight: 500, color: '#1e40af' }}>
                {selected.size} selected
              </span>
              <button
                onClick={() => handleBulkAction('manually_approved')}
                style={{ padding: '5px 12px', backgroundColor: '#16a34a', color: 'white', border: 'none', borderRadius: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 500 }}
              >
                Approve All
              </button>
              <button
                onClick={() => handleBulkAction('rejected')}
                style={{ padding: '5px 12px', backgroundColor: '#dc2626', color: 'white', border: 'none', borderRadius: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 500 }}
              >
                Reject All
              </button>
              <div style={{ width: '1px', height: '20px', backgroundColor: '#cbd5e1' }} />
              <button
                onClick={handleBulkDelete}
                style={{ padding: '5px 12px', backgroundColor: '#7f1d1d', color: 'white', border: 'none', borderRadius: '6px', fontSize: '12px', cursor: 'pointer', fontWeight: 500 }}
              >
                Delete All
              </button>
              <button
                onClick={() => setSelected(new Set())}
                style={{ padding: '5px 12px', backgroundColor: 'white', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}
              >
                Deselect
              </button>
            </div>
          )}

          {/* Table */}
          {viewMode !== 'correlations' && <div style={{ backgroundColor: 'white', borderRadius: '10px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: '1200px', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
                    {canEdit && (
                      <th style={{ padding: '10px 12px', width: '40px' }}>
                        <input type="checkbox" checked={selected.size === items.length && items.length > 0}
                          onChange={toggleSelectAll} style={{ width: '16px', height: '16px' }} />
                      </th>
                    )}
                    <th onClick={() => handleSort('publish_date')}
                      style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: '#475569', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}>
                      Date{sortIcon('publish_date')}
                    </th>
                    <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: '#475569', whiteSpace: 'nowrap' }}>
                      Outlet
                    </th>
                    <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: '#475569', whiteSpace: 'nowrap' }}>
                      Type
                    </th>
                    <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>
                      Title
                    </th>
                    <th onClick={() => handleSort('monthly_unique_visitors')}
                      style={{ textAlign: 'right', padding: '10px 12px', fontWeight: 600, color: '#475569', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}>
                      Traffic{sortIcon('monthly_unique_visitors')}
                    </th>
                    <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>
                      Tier
                    </th>
                    <th onClick={() => handleSort('relevance_score')}
                      style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 600, color: '#475569', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}>
                      Score{sortIcon('relevance_score')}
                    </th>
                    <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>
                      Sentiment
                    </th>
                    <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>
                      Status
                    </th>
                    <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 600, color: '#475569' }}>
                      Source
                    </th>
                    {canEdit && (
                      <th style={{ textAlign: 'right', padding: '10px 12px', fontWeight: 600, color: '#475569', whiteSpace: 'nowrap' }}>
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 && loadError ? (
                    <tr>
                      <td colSpan={canEdit ? 12 : 10} style={{ padding: '60px 16px', textAlign: 'center', color: '#b91c1c' }}>
                        <div style={{ fontWeight: 600 }}>Coverage could not be loaded</div>
                        <div style={{ marginTop: '6px', fontSize: '13px', color: '#64748b' }}>{loadError}</div>
                        <button
                          onClick={() => fetchItems()}
                          style={{ marginTop: '12px', padding: '6px 14px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontSize: '13px' }}
                        >
                          Retry
                        </button>
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 12 : 10} style={{ padding: '60px 16px', textAlign: 'center', color: '#94a3b8' }}>
                        {viewMode === 'pending' ? 'No items pending review.' : 'No coverage items found.'}
                        {!debouncedSearch && !clientFilter && !gameFilter && viewMode === 'all' && (
                          <div style={{ marginTop: '8px', fontSize: '13px' }}>
                            Coverage items will appear here as scrapers discover them, or you can add items manually.
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : (
                    items.map((item, i) => {
                      const tier = item.outlet?.tier
                      const tierColor = tier ? TIER_COLORS[tier] : null
                      const approvalColor = APPROVAL_COLORS[item.approval_status] || APPROVAL_COLORS.pending_review
                      const sentimentColor = item.sentiment ? SENTIMENT_COLORS[item.sentiment] : null

                      return (
                        <tr
                          key={item.id}
                          style={{
                            borderBottom: '1px solid #f1f5f9',
                            backgroundColor: selected.has(item.id) ? '#eff6ff' : i % 2 === 0 ? 'white' : '#fafbfc'
                          }}
                        >
                          {canEdit && (
                            <td style={{ padding: '8px 12px' }}>
                              <input type="checkbox" checked={selected.has(item.id)}
                                onChange={() => toggleSelect(item.id)} style={{ width: '16px', height: '16px' }} />
                            </td>
                          )}
                          <td style={{ padding: '8px 12px', color: '#64748b', whiteSpace: 'nowrap', fontSize: '12px' }} title={item.publish_date ? 'Published date' : 'Discovered date (publish date unknown)'}>
                            {formatDate(item.publish_date) !== '—'
                              ? formatDate(item.publish_date)
                              : (item.discovered_at ? `~${formatDate(new Date(item.discovered_at).toISOString().split('T')[0])}` : '—')}
                          </td>
                          <td style={{ padding: '8px 12px' }}>
                            <div style={{ fontWeight: 500, color: '#1e293b', fontSize: '13px' }}>
                              {getOutletDisplayName(item)}
                            </div>
                            {item.territory && (
                              <div style={{ fontSize: '11px', color: '#94a3b8' }}>{item.territory}</div>
                            )}
                          </td>
                          <td style={{ padding: '8px 12px' }}>
                            {item.coverage_type ? (
                              <span style={{
                                fontSize: '11px',
                                padding: '2px 8px',
                                borderRadius: '9999px',
                                backgroundColor: item.coverage_type === 'informational' ? '#f3f4f6' : '#f1f5f9',
                                color: item.coverage_type === 'informational' ? '#9ca3af' : '#475569',
                                fontStyle: item.coverage_type === 'informational' ? 'italic' : 'normal',
                              }}>
                                {item.coverage_type}
                              </span>
                            ) : <span style={{ color: '#d1d5db' }}>—</span>}
                          </td>
                          <td style={{ padding: '8px 12px', maxWidth: '350px' }}>
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ color: '#b8232f', textDecoration: 'none', fontSize: '13px', lineHeight: '1.3', fontWeight: 500 }}
                              title={item.url}
                            >
                              {decodeEntities(item.title)}
                            </a>
                            {item.is_ai_generated && (
                              <span style={{
                                display: 'inline-block',
                                marginLeft: '6px',
                                padding: '1px 6px',
                                backgroundColor: '#fef3c7',
                                color: '#92400e',
                                border: '1px solid #fde68a',
                                borderRadius: '4px',
                                fontSize: '10px',
                                fontWeight: 600,
                                verticalAlign: 'middle'
                              }} title="Detected as AI-generated content">
                                AI
                              </span>
                            )}
                            {item.url && (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  display: 'block',
                                  fontSize: '11px',
                                  color: '#94a3b8',
                                  textDecoration: 'none',
                                  marginTop: '1px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  maxWidth: '320px',
                                }}
                                title={item.url}
                              >
                                {item.url.replace(/^https?:\/\/(www\.)?/, '').substring(0, 60)}{item.url.replace(/^https?:\/\/(www\.)?/, '').length > 60 ? '...' : ''}
                              </a>
                            )}
                            <div style={{ display: 'flex', gap: '4px', marginTop: '2px', alignItems: 'center' }}>
                              {item.game && (
                                <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                                  {item.game.name}
                                </span>
                              )}
                              {item.syndication_count > 1 && (
                                <span style={{ fontSize: '10px', fontWeight: 600, padding: '1px 6px', borderRadius: '10px', background: '#ede9fe', color: '#7c3aed' }} title={`${item.syndication_count} syndicated versions`}>
                                  {item.syndication_count} syndications
                                </span>
                              )}
                              {item.is_original === false && (
                                <span style={{ fontSize: '10px', fontWeight: 600, padding: '1px 6px', borderRadius: '10px', background: '#f3f4f6', color: '#6b7280' }}>
                                  syndicated
                                </span>
                              )}
                            </div>
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#1e293b' }}>
                            {isSteamPage(item.url)
                              ? <span style={{ fontSize: '11px', color: '#94a3b8' }} title="Steam's own pages are not press, so they do not count towards audience reach">Not counted</span>
                              : formatNumber(youtubeReach(item) || item.monthly_unique_visitors || item.outlet?.monthly_unique_visitors)}
                            {item.source_metadata?.sullygnome_hours_watched != null && (
                              <div style={{ fontSize: '10px', color: '#7c3aed', marginTop: '1px' }}>
                                {Number(item.source_metadata.sullygnome_hours_watched).toLocaleString()} hrs watched
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                            {tier && tierColor ? (
                              <span style={{
                                display: 'inline-block', padding: '2px 8px', borderRadius: '9999px',
                                fontSize: '11px', fontWeight: 600, backgroundColor: tierColor.bg, color: tierColor.text
                              }}>
                                {tier}
                              </span>
                            ) : <span style={{ color: '#d1d5db' }}>—</span>}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                            {(() => {
                              const score = item.review_score ?? item.relevance_score
                              if (score == null) return <span style={{ color: '#d1d5db' }}>—</span>
                              const color = score >= 80 ? '#16a34a' : score >= 60 ? '#ca8a04' : '#dc2626'
                              return (
                                <span style={{ fontWeight: 600, color }}>
                                  {score}
                                  {item.review_score != null && <span style={{ fontSize: '9px', color: '#94a3b8', marginLeft: '2px' }}>rev</span>}
                                </span>
                              )
                            })()}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                            {item.sentiment && sentimentColor ? (
                              <span style={{
                                fontSize: '11px', padding: '2px 8px', borderRadius: '9999px',
                                backgroundColor: sentimentColor.bg, color: sentimentColor.text
                              }}>
                                {item.sentiment}
                              </span>
                            ) : <span style={{ color: '#d1d5db' }}>—</span>}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                            <span style={{
                              fontSize: '11px', padding: '2px 8px', borderRadius: '9999px',
                              backgroundColor: approvalColor.bg, color: approvalColor.text
                            }}>
                              {item.approval_status.replace('_', ' ')}
                            </span>
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                            <span style={{ fontSize: '11px', color: '#64748b' }}>
                              {item.source_type}
                            </span>
                            {item.source_type === 'twitch' && !!item.source_metadata?.sullygnome_enriched && (
                              <span style={{
                                display: 'inline-block', marginLeft: '4px', padding: '1px 5px',
                                backgroundColor: '#ede9fe', color: '#6d28d9', borderRadius: '4px',
                                fontSize: '9px', fontWeight: 600, verticalAlign: 'middle'
                              }}>
                                SG
                              </span>
                            )}
                            {item.source_type === 'twitch' && item.source_metadata?.sullygnome_avg_viewers != null && (
                              <div style={{ fontSize: '10px', color: '#7c3aed', marginTop: '2px', lineHeight: '1.4' }}>
                                Avg: {Number(item.source_metadata.sullygnome_avg_viewers).toLocaleString()}
                                {item.source_metadata.sullygnome_peak_viewers != null && (
                                  <> · Peak: {Number(item.source_metadata.sullygnome_peak_viewers).toLocaleString()}</>
                                )}
                              </div>
                            )}
                          </td>
                          {canEdit && (
                            <td style={{ padding: '8px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'flex', gap: '4px', justifyContent: 'flex-end' }}>
                                {item.approval_status === 'pending_review' ? (
                                  <>
                                    <button
                                      onClick={() => handleApprove(item.id)}
                                      style={{ padding: '3px 8px', backgroundColor: '#dcfce7', color: '#166534', border: '1px solid #86efac', borderRadius: '4px', fontSize: '11px', cursor: 'pointer', fontWeight: 500 }}
                                    >
                                      Approve
                                    </button>
                                    <button
                                      onClick={() => handleReject(item.id)}
                                      style={{ padding: '3px 8px', backgroundColor: '#fee2e2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '4px', fontSize: '11px', cursor: 'pointer', fontWeight: 500 }}
                                    >
                                      Reject
                                    </button>
                                  </>
                                ) : item.approval_status === 'rejected' ? (
                                  <button
                                    onClick={() => handleApprove(item.id)}
                                    style={{ padding: '3px 8px', backgroundColor: 'white', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '4px', fontSize: '11px', cursor: 'pointer' }}
                                  >
                                    Restore
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => handleReject(item.id)}
                                    style={{ padding: '3px 8px', backgroundColor: 'white', color: '#94a3b8', border: '1px solid #e2e8f0', borderRadius: '4px', fontSize: '11px', cursor: 'pointer' }}
                                  >
                                    Reject
                                  </button>
                                )}
                                <button
                                  onClick={async () => {
                                    const keyword = prompt('Enter keyword to blacklist (items matching this will be hidden):', '')
                                    if (!keyword?.trim()) return
                                    const clientId = item.client_id || clientFilter
                                    const gameId = item.game_id || gameFilter
                                    if (!clientId) { alert('Cannot determine client — please select a client filter first.'); return }
                                    try {
                                      await fetch('/api/coverage-keywords', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({
                                          client_id: clientId,
                                          game_id: gameId || null,
                                          keyword: keyword.trim(),
                                          keyword_type: 'blacklist'
                                        })
                                      })
                                      // Also reject this item
                                      await fetch('/api/coverage-items', {
                                        method: 'PUT',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ id: item.id, approval_status: 'rejected' })
                                      })
                                      fetchItems()
                                    } catch (err) { console.error('Blacklist error:', err) }
                                  }}
                                  title="Blacklist a keyword — future items matching it will be hidden"
                                  style={{ padding: '3px 8px', backgroundColor: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '4px', fontSize: '11px', cursor: 'pointer', fontWeight: 500 }}
                                >
                                  &#x26D4; Blacklist
                                </button>
                                <button
                                  onClick={() => handleDelete(item.id)}
                                  title="Delete permanently"
                                  style={{ padding: '3px 6px', backgroundColor: 'white', color: '#94a3b8', border: '1px solid #e2e8f0', borderRadius: '4px', fontSize: '11px', cursor: 'pointer', lineHeight: 1 }}
                                >
                                  ×
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '12px 16px', borderTop: '1px solid #f1f5f9', fontSize: '13px', color: '#64748b' }}>
              Showing {items.length} of {totalCount} items
              {items.length > 0 && items.length < totalCount && (
                <button
                  onClick={loadMore}
                  disabled={isLoadingMore}
                  style={{ marginLeft: '12px', padding: '4px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', cursor: isLoadingMore ? 'wait' : 'pointer', fontSize: '13px' }}
                >
                  {isLoadingMore ? 'Loading...' : 'Load more'}
                </button>
              )}
              {loadError && items.length > 0 && (
                <span style={{ marginLeft: '12px', color: '#b91c1c' }}>{loadError}</span>
              )}
            </div>
          </div>}
        </div>
      </div>

      {/* Annotation Sidebar for correlation approval */}
      <AnnotationSidebar
        isOpen={showAnnotationSidebar}
        onClose={() => { setShowAnnotationSidebar(false); setSelectedCandidate(null) }}
        onSaved={() => { setShowAnnotationSidebar(false); setSelectedCandidate(null); fetchCorrelations() }}
        candidate={selectedCandidate}
        prefill={selectedCandidate ? {
          game_id: selectedCandidate.game_id,
          client_id: selectedCandidate.client_id,
          event_date: selectedCandidate.event_date,
          event_type: selectedCandidate.event_type,
          outlet_or_source: selectedCandidate.outlet_or_source,
          observed_effect: selectedCandidate.suspected_effect,
          direction: selectedCandidate.direction,
          confidence: selectedCandidate.detection_confidence >= 0.7 ? 'high' : selectedCandidate.detection_confidence >= 0.4 ? 'medium' : 'low',
        } : undefined}
      />

      {/* CSV Import Modal */}
      <CoverageImporter
        isOpen={showImporter}
        onClose={() => setShowImporter(false)}
        clients={clients}
        games={games}
        onImportComplete={fetchItems}
      />

      {/* Manual Add Item Modal */}
      {showAddModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}>
          <div style={{ backgroundColor: 'white', borderRadius: '16px', padding: '32px', width: '560px', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 25px 50px rgba(0,0,0,0.25)' }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
              <h2 style={{ fontSize: '20px', fontWeight: 700, color: '#1e293b', margin: 0 }}>Add Coverage Item</h2>
              <button onClick={() => setShowAddModal(false)} style={{ background: 'none', border: 'none', fontSize: '24px', color: '#94a3b8', cursor: 'pointer' }}>×</button>
            </div>

            {addError && (
              <div style={{ padding: '10px 14px', backgroundColor: '#fee2e2', color: '#dc2626', borderRadius: '6px', marginBottom: '16px', fontSize: '13px' }}>{addError}</div>
            )}

            <div style={{ display: 'grid', gap: '16px' }}>
              {/* URL — required */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>URL *</label>
                <input
                  type="url"
                  value={addUrl}
                  onChange={e => setAddUrl(e.target.value)}
                  placeholder="https://www.ign.com/articles/..."
                  style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                />
              </div>

              {/* Title — required */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Title *</label>
                <input
                  type="text"
                  value={addTitle}
                  onChange={e => setAddTitle(e.target.value)}
                  placeholder="Article title"
                  style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                />
              </div>

              {/* Outlet + Type row */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Outlet Name</label>
                  <input
                    type="text"
                    value={addOutlet}
                    onChange={e => setAddOutlet(e.target.value)}
                    placeholder="e.g. IGN"
                    style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Type of Media</label>
                  <select
                    value={addType}
                    onChange={e => setAddType(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box', backgroundColor: 'white' }}
                  >
                    <option value="">Select type...</option>
                    {COVERAGE_TYPES.map(t => (
                      <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1).replace('_', ' ')}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Date + Territory row */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Publish Date</label>
                  <input
                    type="date"
                    value={addDate}
                    onChange={e => setAddDate(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Territory</label>
                  <input
                    type="text"
                    value={addTerritory}
                    onChange={e => setAddTerritory(e.target.value)}
                    placeholder="e.g. United States"
                    style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              {/* Monthly Visitors */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Monthly Unique Visitors</label>
                <input
                  type="number"
                  value={addVisitors}
                  onChange={e => setAddVisitors(e.target.value)}
                  placeholder="e.g. 65402710"
                  style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                />
              </div>

              {/* More Options toggle */}
              <button
                type="button"
                onClick={() => setShowMoreOptions(!showMoreOptions)}
                style={{ background: 'none', border: 'none', fontSize: '13px', color: '#b8232f', cursor: 'pointer', textAlign: 'left', padding: 0, fontWeight: 500 }}
              >
                {showMoreOptions ? '▾ Less options' : '▸ More options (client, game, review score...)'}
              </button>

              {showMoreOptions && (
                <>
                  {/* Client + Game row */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Client</label>
                      <select
                        value={addClientId}
                        onChange={e => { setAddClientId(e.target.value); setAddGameId(''); setAddCampaignId('') }}
                        style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box', backgroundColor: 'white' }}
                      >
                        <option value="">Select client...</option>
                        {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Game</label>
                      <select
                        value={addGameId}
                        onChange={e => setAddGameId(e.target.value)}
                        style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box', backgroundColor: 'white' }}
                      >
                        <option value="">Select game...</option>
                        {games.filter(g => !addClientId || g.client_id === addClientId).map(g => (
                          <option key={g.id} value={g.id}>{g.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Campaign */}
                  <div>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Campaign</label>
                    <select
                      value={addCampaignId}
                      onChange={e => setAddCampaignId(e.target.value)}
                      style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box', backgroundColor: 'white' }}
                    >
                      <option value="">Select campaign...</option>
                      {campaigns
                        .filter(c => (!addClientId || c.client_id === addClientId) && (!addGameId || c.game_id === addGameId))
                        .map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>

                  {/* Review Score + Sentiment row */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Review Score</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={addReviewScore}
                        onChange={e => setAddReviewScore(e.target.value)}
                        placeholder="0-100"
                        style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Sentiment</label>
                      <select
                        value={addSentiment}
                        onChange={e => setAddSentiment(e.target.value)}
                        style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box', backgroundColor: 'white' }}
                      >
                        <option value="">Select...</option>
                        {SENTIMENTS.map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
                      </select>
                    </div>
                  </div>

                  {/* Quotes/Notes */}
                  <div>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Quotes / Notes</label>
                    <textarea
                      value={addQuotes}
                      onChange={e => setAddQuotes(e.target.value)}
                      placeholder="Key quotes or notes..."
                      rows={3}
                      style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box', resize: 'vertical' }}
                    />
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '24px', paddingTop: '16px', borderTop: '1px solid #f1f5f9' }}>
              <button
                onClick={() => setShowAddModal(false)}
                style={{ padding: '8px 20px', backgroundColor: 'white', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                onClick={handleAddItem}
                disabled={addingItem || !addUrl.trim() || !addTitle.trim()}
                style={{ padding: '8px 24px', backgroundColor: '#b8232f', color: 'white', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: 500, cursor: addingItem ? 'not-allowed' : 'pointer', opacity: (addingItem || !addUrl.trim() || !addTitle.trim()) ? 0.6 : 1 }}
              >
                {addingItem ? 'Adding...' : 'Add Item'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
