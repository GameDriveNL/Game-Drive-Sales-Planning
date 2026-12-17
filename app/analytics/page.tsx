'use client'

// Cache invalidation: 2026-02-11T12:00:00Z - Replaced AnalyticsSidebar with global Sidebar

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import Link from 'next/link'
import { useSharedScope } from '@/lib/hooks/useSharedScope'
import DateRangeControl from '../components/DateRangeControl'
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs'
import styles from './page.module.css'
import * as XLSX from 'xlsx'
import { Sidebar } from '../components/Sidebar'
import ImportPerformanceModal from '../components/ImportPerformanceModal'
import AddWidgetModal from '../components/AddWidgetModal'
import RetailKeys from './RetailKeys'
import { parseRetailProduct } from '@/lib/retail-keys'
import EditWidgetModal from '../components/EditWidgetModal'
import { useAuth } from '@/lib/auth-context'

// Types & utils extracted to separate files
import type {
  PerformanceData,
  SummaryStats,
  DateRange,
  DailyData,
  RegionData,
  CountryData,
  GrowthData,
  PeriodData,
  CurrentPeriodState,
  CommittedSaleSnapshot,
  CommittedVersion,
  DashboardWidget,
} from './types'
import { toNumber, safeDivide, isSalePrice, calculateDiscountPct, DEFAULT_WIDGETS } from './utils'
import { useChartAnnotations, AnnotationPanel, AnnotationMarkers, evenlySpacedX } from '../components/ChartAnnotations'
import { bucketAnnotations, lastSpanDays } from '@/lib/chart-annotations'

// Chart hover tooltips sit above their point, or below it when the point is near the top of the
// chart, so a peak's tooltip is never cut off by the chart's edge.
function chartTooltipPlacement(xPercent: number, yPercent: number): { left: string; top: string; transform: string } {
  const left = Math.min(Math.max(xPercent, 10), 90)
  const below = yPercent < 35
  return {
    left: `${left}%`,
    top: `${below ? yPercent + 4 : yPercent - 4}%`,
    transform: below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
  }
}

// Where layouts were kept before they were saved per account
const LEGACY_LAYOUT_KEY = 'gamedrive-dashboard-layout-v2'

export default function AnalyticsPage() {
  const supabase = createClientComponentClient()
  const { hasAccess, loading: authLoading, profile } = useAuth()
  const canView = hasAccess('analytics', 'view')
  const canEdit = hasAccess('analytics', 'edit')

  // State
  const [isLoading, setIsLoading] = useState(true)
  const [performanceData, setPerformanceData] = useState<PerformanceData[]>([])
  const [summaryStats, setSummaryStats] = useState<SummaryStats | null>(null)
  // Starts on 60D, so no load ever goes out unbounded before the preset is applied
  const [dateRange, setDateRange] = useState<DateRange>(() => {
    const end = new Date()
    const start = new Date(end)
    start.setDate(start.getDate() - 60)
    return { start, end }
  })
  const [selectedDatePreset, setSelectedDatePreset] = useState<string>('60d')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [selectedProduct, setSelectedProduct] = useState<string>('all')
  const [clients, setClients] = useState<{id: string, name: string}[]>([])
  // The client is shared with the other pages. This page needs one, so it shows the first when none is remembered.
  // 'all' here means no client yet.
  const scope = useSharedScope({ clients, fallbackClient: 'first' })
  const selectedClient = (scope.ready && scope.clientId) || 'all'
  // Games with wishlist rows for the current filters, including ones with no sales yet
  const [wishlistGames, setWishlistGames] = useState<string[]>([])
  // Games that sold something in the chosen dates, matched by Steam app id. null until known, so
  // no game is called "no sales" before we have checked.
  const [gamesWithSales, setGamesWithSales] = useState<string[] | null>(null)
  const [selectedRegion, setSelectedRegion] = useState<string>('all')
  const chartNotes = useChartAnnotations(selectedClient, { product: selectedProduct })
  const [selectedPlatform, setSelectedPlatform] = useState<string>('all')
  const [hoveredPieSlice, setHoveredPieSlice] = useState<{ widgetId: string; name: string } | null>(null)
  // Products switched off in each pie widget, by widget id
  const [pieHidden, setPieHidden] = useState<Record<string, Set<string>>>({})
  useEffect(() => {
    setPieHidden({})
  }, [selectedClient])
  const [hoveredLinePoint, setHoveredLinePoint] = useState<{ index: number; x: number; y: number } | null>(null)
  const [editingWidget, setEditingWidget] = useState<DashboardWidget | null>(null)
  const [products, setProducts] = useState<string[]>([])
  // Set of product names whose product_type is 'demo' (for the current client) — used to
  // render a "Demo" badge in the product filter dropdown and on table rows.
  const [demoProductNames, setDemoProductNames] = useState<Set<string>>(new Set())
  const [clientPlatformMap, setClientPlatformMap] = useState<Record<string, string[]>>({})
  const [regions, setRegions] = useState<string[]>([])
  const [platforms, setPlatforms] = useState<string[]>([])
  const [showImportModal, setShowImportModal] = useState(false)
  const [dataAvailable, setDataAvailable] = useState(false)
  // Set when loading the performance data fails (e.g. a very large range timing out), so the page says so
  const [loadError, setLoadError] = useState<string | null>(null)
  // Very large ranges come back from the database as monthly summaries instead of daily rows
  // (see get_analytics_performance_rows_v2). 'raw' = the normal daily rows with country detail.
  const [dataGrain, setDataGrain] = useState<'raw' | 'monthly_region'>('raw')
  const [rawRowCount, setRawRowCount] = useState(0)
  const [serverTotalDays, setServerTotalDays] = useState(0)
  const [countryTotals, setCountryTotals] = useState<{ country_code: string | null; country: string | null; net_steam_sales_usd: number | string; net_units_sold: number | string }[]>([])
  const isSummarised = dataGrain !== 'raw'
  // Product breakdown table: set when its (heavy) request fails, so the page says so instead of showing stale rows
  const [propositionError, setPropositionError] = useState(false)
  const lastPropositionKey = useRef<string>('')
  const [propositionRetry, setPropositionRetry] = useState(0)
  const [showBundleImportModal, setShowBundleImportModal] = useState(false)
  const [bundleImportGames, setBundleImportGames] = useState<{id: string; name: string; client_id: string}[]>([])
  const [bundleImportGameId, setBundleImportGameId] = useState('')
  const [bundleImportFile, setBundleImportFile] = useState<File | null>(null)
  const [bundleImporting, setBundleImporting] = useState(false)
  const [bundleImportError, setBundleImportError] = useState<string | null>(null)
  
  // Editable dashboard state
  const [isEditMode, setIsEditMode] = useState(false)
  // Dashboard Builder layout, stored per account. savedLayoutRef is what Cancel returns to.
  const savedLayoutRef = useRef<DashboardWidget[]>(DEFAULT_WIDGETS)
  const [layoutLoaded, setLayoutLoaded] = useState(false)
  const [isSavingLayout, setIsSavingLayout] = useState(false)
  const [layoutError, setLayoutError] = useState('')
  const [widgets, setWidgets] = useState<DashboardWidget[]>(DEFAULT_WIDGETS)
  const [draggedWidget, setDraggedWidget] = useState<string | null>(null)
  const [showAddWidgetModal, setShowAddWidgetModal] = useState(false)
  const [committedVersion, setCommittedVersion] = useState<CommittedVersion | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)

  // Wishlist widget state
  const [wishlistData, setWishlistData] = useState<{game: string; gameId: string; date: string; additions: number; deletions: number; purchases: number; gifts: number}[]>([])
  const [bundleData, setBundleData] = useState<{bundleName: string; gameId: string; game: string; date: string; netUnits: number; netRevenue: number}[]>([])
  const [propositionRows, setPropositionRows] = useState<Array<{
    product_name: string
    product_type: string | null
    net_units: number
    net_revenue: number
    gross_revenue: number
    avg_price: number
    refund_rate: number
    row_count: number
    full_price_revenue: number
    margin_pct: number | null
    activations: number
  }>>([])
  const [propositionSortKey, setPropositionSortKey] = useState<string>('net_revenue')
  // Retail keys have their own card, so they stay out of the product table unless asked for
  const [showRetailProducts, setShowRetailProducts] = useState(false)
  const retailProductCount = useMemo(() => propositionRows.filter(r => parseRetailProduct(r.product_name)).length, [propositionRows])
  const tableRows = useMemo(
    () => showRetailProducts ? propositionRows : propositionRows.filter(r => !parseRetailProduct(r.product_name)),
    [propositionRows, showRetailProducts]
  )
  const [propositionSortDir, setPropositionSortDir] = useState<'asc' | 'desc'>('desc')
  // Products Steam reports only as activations (free DLC, demos, key redemptions): no sales, so the main
  // performance query never returns them. They are listed in the product filter from the breakdown instead.
  const noSalesProducts = useMemo(
    () => propositionRows.filter(r => r.net_units === 0 && r.net_revenue === 0 && r.activations > 0),
    [propositionRows]
  )

  // Sale comparison picker state — set of period startDates for selected sale periods (up to 5)
  const [selectedComparisonPeriods, setSelectedComparisonPeriods] = useState<Set<string>>(new Set())

  // AI Insights state
  const [insightsExpanded, setInsightsExpanded] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('gd-insights-expanded') === 'true'
    }
    return false
  })
  const [insights, setInsights] = useState<{id: string; insight_type: string; insight_text: string; supporting_annotation_ids: string[]; generated_at: string}[]>([])
  const [insightsLoading, setInsightsLoading] = useState(false)
  const [refreshingInsights, setRefreshingInsights] = useState(false)

  // Persist insights expanded state
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('gd-insights-expanded', String(insightsExpanded))
    }
  }, [insightsExpanded])

  // Fetch AI insights
  useEffect(() => {
    let cancelled = false
    setInsights([])
    if (selectedClient === 'all') return
    const fetchInsights = async () => {
      const params = new URLSearchParams()
      if (selectedClient && selectedClient !== 'all') params.set('client_id', selectedClient)
      try {
        const res = await fetch(`/api/pr-insights?${params}`)
        if (res.ok) {
          const data = await res.json()
          if (!cancelled) setInsights(data.insights || [])
        }
      } catch { /* ignore */ }
    }
    fetchInsights()
    return () => { cancelled = true }
  }, [selectedClient])

  const handleRefreshInsights = async () => {
    setRefreshingInsights(true)
    try {
      const body: Record<string, string> = {}
      if (selectedClient && selectedClient !== 'all') body.client_id = selectedClient
      await fetch('/api/pr-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      // Re-fetch
      const params = new URLSearchParams()
      if (selectedClient && selectedClient !== 'all') params.set('client_id', selectedClient)
      const res = await fetch(`/api/pr-insights?${params}`)
      if (res.ok) {
        const data = await res.json()
        setInsights(data.insights || [])
      }
    } catch (err) {
      console.error('Refresh insights failed:', err)
    } finally {
      setRefreshingInsights(false)
    }
  }

  const handleDismissInsight = async (id: string) => {
    setInsights(prev => prev.filter(i => i.id !== id))
    await fetch('/api/pr-insights', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, is_dismissed: true }),
    })
  }

  // Fetch wishlist & bundle data — respects all analytics filters
  useEffect(() => {
    // A slow answer for an earlier client or filter is ignored
    let cancelled = false
    if (selectedClient === 'all') return
    const fetchWishlistData = async () => {
      try {
        // Build wishlist query with filters
        let wlQuery = supabase.from('steam_wishlists')
          .select('game_id, date, additions, deletions, purchases_and_activations, gifts, game:games(name, client_id)')
          // Newest first so the row limit drops old days, not recent ones
          .order('date', { ascending: false })
          .limit(1000)

        if (dateRange.start) wlQuery = wlQuery.gte('date', dateRange.start.toISOString().split('T')[0])
        if (dateRange.end) wlQuery = wlQuery.lte('date', dateRange.end.toISOString().split('T')[0])
        if (selectedClient && selectedClient !== 'all') wlQuery = wlQuery.eq('client_id', selectedClient)

        // Build bundle query with filters
        let blQuery = supabase.from('steam_bundles')
          .select('bundle_name, game_id, date, net_units, net_revenue_usd, game:games(name, client_id)')
          .order('date', { ascending: true })
          .limit(1000)

        if (dateRange.start) blQuery = blQuery.gte('date', dateRange.start.toISOString().split('T')[0])
        if (dateRange.end) blQuery = blQuery.lte('date', dateRange.end.toISOString().split('T')[0])
        if (selectedClient && selectedClient !== 'all') blQuery = blQuery.eq('client_id', selectedClient)

        const [wlRes, blRes] = await Promise.all([wlQuery, blQuery])
        if (cancelled) return

        if (wlRes.data) {
          let rows = [...wlRes.data].reverse().map(r => {
            const gameObj = (r as Record<string, unknown>).game as { name: string; client_id: string } | null
            return {
              game: gameObj?.name || 'Unknown',
              gameId: r.game_id as string,
              date: r.date as string,
              additions: (r.additions as number) || 0,
              deletions: (r.deletions as number) || 0,
              purchases: (r.purchases_and_activations as number) || 0,
              gifts: (r.gifts as number) || 0,
            }
          })
          setWishlistGames(Array.from(new Set(rows.map(r => r.game))))
          // Filter by selected product (game name)
          if (selectedProduct && selectedProduct !== 'all') {
            rows = rows.filter(r => r.game === selectedProduct)
          }
          setWishlistData(rows)
        } else {
          setWishlistData([])
        }

        if (blRes.data) {
          let bRows = blRes.data.map(r => {
            const gameObj = (r as Record<string, unknown>).game as { name: string; client_id: string } | null
            return {
              bundleName: r.bundle_name as string,
              gameId: r.game_id as string,
              game: gameObj?.name || 'Unknown',
              date: r.date as string,
              netUnits: Number(r.net_units) || 0,
              netRevenue: Number(r.net_revenue_usd) || 0,
            }
          })
          if (selectedProduct && selectedProduct !== 'all') {
            bRows = bRows.filter(r => r.game === selectedProduct)
          }
          setBundleData(bRows)
        } else {
          setBundleData([])
        }
      } catch (err) {
        console.error('Failed to load wishlist data:', err)
      }
    }
    fetchWishlistData()
    return () => { cancelled = true }
  }, [supabase, selectedClient, selectedProduct, dateRange])

  useEffect(() => {
    setGamesWithSales(null)
    if (!selectedClient || selectedClient === 'all') return
    let current = true
    supabase
      .rpc('get_game_names_with_sales', {
        p_client_id: selectedClient,
        p_date_from: dateRange.start ? dateRange.start.toISOString().split('T')[0] : null,
        p_date_to: dateRange.end ? dateRange.end.toISOString().split('T')[0] : null,
      })
      .then(({ data, error }) => {
        if (!current) return
        if (error) console.error('Failed to check which games have sales:', error)
        else setGamesWithSales((data as string[] | null) || [])
      })
    return () => { current = false }
  }, [supabase, selectedClient, dateRange])

  // Fetch proposition breakdown for Proposition Comparison section.
  // Runs after the main data has finished loading (not alongside it): both scan the same big table, and
  // doing them at once doubles the load on the database for large clients.
  useEffect(() => {
    if (selectedClient === 'all') {
      lastPropositionKey.current = ''
      setPropositionRows([])
      setPropositionError(false)
      return
    }
    const propKey = `${selectedClient}|${dateRange.start?.toISOString() || ''}|${dateRange.end?.toISOString() || ''}|${propositionRetry}`
    if (lastPropositionKey.current === propKey) return
    // Never leave another client's or range's rows on screen while the new ones load
    lastPropositionKey.current = ''
    setPropositionRows([])
    setPropositionError(false)
    if (isLoading) return
    lastPropositionKey.current = propKey
    const fetchPropositions = async () => {
      const params = new URLSearchParams({
        client_id: selectedClient,
        drill: 'game',
        page_size: '200',
        sort_by: 'net_revenue',
        sort_dir: 'desc',
      })
      if (dateRange.start) params.set('date_from', dateRange.start.toISOString().split('T')[0])
      if (dateRange.end) params.set('date_to', dateRange.end.toISOString().split('T')[0])
      try {
        const res = await fetch(`/api/reports/data-table?${params}`)
        const json = res.ok ? await res.json() : null
        // A slow answer for an earlier client or range is ignored
        if (lastPropositionKey.current !== propKey) return
        if (json) {
          setPropositionRows(json.rows || [])
          setPropositionError(false)
        } else {
          setPropositionRows([])
          setPropositionError(true)
        }
      } catch {
        if (lastPropositionKey.current !== propKey) return
        setPropositionRows([])
        setPropositionError(true)
      }
    }
    fetchPropositions()
  }, [selectedClient, dateRange, isLoading, propositionRetry])

  // Load demo product names for the current client so we can decorate the product dropdown
  // and badge rows in the table. Demos live in the products table with product_type='demo'.
  useEffect(() => {
    let cancelled = false
    const loadDemos = async () => {
      if (selectedClient === 'all') {
        const { data } = await supabase
          .from('products')
          .select('name, game:games(client_id)')
          .eq('product_type', 'demo')
        if (cancelled) return
        const names = new Set<string>((data || []).map((p: { name: string }) => p.name))
        setDemoProductNames(names)
        return
      }
      const { data } = await supabase
        .from('products')
        .select('name, game:games!inner(client_id)')
        .eq('product_type', 'demo')
        .eq('game.client_id', selectedClient)
      if (cancelled) return
      const names = new Set<string>((data || []).map((p: { name: string }) => p.name))
      setDemoProductNames(names)
    }
    loadDemos()
    return () => { cancelled = true }
  }, [supabase, selectedClient])

  // Fetch all clients and build platform connectivity map
  useEffect(() => {
    const fetchClients = async () => {
      // Fetch all clients (not just those with API keys - CSV imports add platforms too)
      const { data: allClients } = await supabase
        .from('clients')
        .select('id, name')
        .order('name')

      // Also build platform connectivity map from API key tables
      const [steamResult, psResult] = await Promise.all([
        supabase
          .from('steam_api_keys')
          .select('client_id')
          .eq('is_active', true),
        supabase
          .from('playstation_api_keys')
          .select('client_id')
          .eq('is_active', true)
      ])

      const platformMap: Record<string, string[]> = {}
      for (const row of (steamResult.data || [])) {
        const cid = (row as { client_id: string }).client_id
        if (!platformMap[cid]) platformMap[cid] = []
        if (!platformMap[cid].includes('Steam')) platformMap[cid].push('Steam')
      }
      for (const row of (psResult.data || [])) {
        const cid = (row as { client_id: string }).client_id
        if (!platformMap[cid]) platformMap[cid] = []
        if (!platformMap[cid].includes('PlayStation')) platformMap[cid].push('PlayStation')
      }
      setClientPlatformMap(platformMap)

      if (allClients && allClients.length > 0) {
        setClients(allClients)
      }
    }
    fetchClients()
  }, [supabase])

  // Fetch committed version for the selected client
  useEffect(() => {
    let cancelled = false
    setCommittedVersion(null)
    const fetchCommittedVersion = async () => {
      if (selectedClient === 'all') {
        setCommittedVersion(null)
        return
      }

      try {
        // Strategy 1: Direct client_id match
        let { data, error } = await supabase
          .from('calendar_versions')
          .select('id, name, sales_snapshot, committed_at')
          .eq('client_id', selectedClient)
          .eq('is_committed', true)
          .order('committed_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        if (error && error.code !== 'PGRST116') {
          console.error('Error fetching committed version:', error)
        }

        // Strategy 2: Fallback — find via product_id chain (for product-scoped versions)
        if (!data) {
          const { data: clientProducts } = await supabase
            .from('products')
            .select('id, games!inner(client_id)')
            .eq('games.client_id', selectedClient)

          if (clientProducts && clientProducts.length > 0) {
            const productIds = clientProducts.map((p: { id: string }) => p.id)
            const { data: productVersion } = await supabase
              .from('calendar_versions')
              .select('id, name, sales_snapshot, committed_at')
              .in('product_id', productIds)
              .eq('is_committed', true)
              .order('committed_at', { ascending: false })
              .limit(1)
              .maybeSingle()

            if (productVersion) {
              data = productVersion
            }
          }
        }

        // Strategy 3: Fallback — find committed version with no scope (legacy data)
        if (!data) {
          const { data: unscopedVersion } = await supabase
            .from('calendar_versions')
            .select('id, name, sales_snapshot, committed_at')
            .is('client_id', null)
            .is('product_id', null)
            .eq('is_committed', true)
            .order('committed_at', { ascending: false })
            .limit(1)
            .maybeSingle()

          if (unscopedVersion) {
            data = unscopedVersion
          }
        }

        if (!cancelled) setCommittedVersion(data || null)
      } catch (err) {
        console.error('Error fetching committed version:', err)
        if (!cancelled) setCommittedVersion(null)
      }
    }

    fetchCommittedVersion()
    return () => { cancelled = true }
  }, [supabase, selectedClient])

  // Fetch performance data
  // Only the newest load may put its answer on screen
  const performanceRequest = useRef(0)
  const fetchPerformanceData = useCallback(async () => {
    // Wait until a specific client is selected
    if (selectedClient === 'all') return
    const request = ++performanceRequest.current

    setIsLoading(true)
    setLoadError(null)
    try {
      // Used to paginate unified_performance_view via sequential OFFSET in
      // the browser (1000 rows/request) and concatenate every batch — for a
      // large client (e.g. tobspr Games, 138k+ rows) "All Time" never
      // finished, since OFFSET cost grows with the offset. Confirmed live:
      // the stat cards stayed on loading skeletons indefinitely. The zero-
      // activity-row filter below was already here as a partial mitigation
      // (see its comment) but didn't fix the underlying issue.
      // get_analytics_performance_rows (add_analytics_performance_rows_rpc.sql)
      // returns every matching row as one jsonb array in a single query
      // instead — no pagination needed, since PostgREST's row-count cap only
      // applies to table/view REST requests, not a single RPC call.
      const rpcArgs = {
        p_client_id: selectedClient,
        p_date_from: dateRange.start ? dateRange.start.toISOString().split('T')[0] : null,
        p_date_to: dateRange.end ? dateRange.end.toISOString().split('T')[0] : null,
        p_product_name: selectedProduct !== 'all' ? selectedProduct : null,
        p_region: selectedRegion !== 'all' ? selectedRegion : null,
        p_platform: selectedPlatform !== 'all' ? selectedPlatform : null,
      }

      // Never returns more than ~40k rows: big ranges come back as monthly summaries. There is
      // deliberately no fallback to the old unbounded function: if this one is missing, show the error.
      const { data, error } = await supabase.rpc('get_analytics_performance_rows_v2', rpcArgs)

      if (request !== performanceRequest.current) return
      if (error) throw error

      // { grain, raw_row_count, total_days, rows, country_totals }
      const payload = (Array.isArray(data) ? { grain: 'raw', rows: data } : (data || {})) as {
        grain?: 'raw' | 'monthly_region'
        raw_row_count?: number
        total_days?: number
        rows?: PerformanceData[]
        country_totals?: typeof countryTotals
      }
      const allData = (payload.rows || []) as PerformanceData[]
      const grain = payload.grain === 'monthly_region' ? 'monthly_region' : 'raw'

      setDataGrain(grain)
      setRawRowCount(payload.raw_row_count ?? allData.length)
      setServerTotalDays(grain === 'raw' ? 0 : (payload.total_days ?? 0))
      setCountryTotals(grain === 'raw' ? [] : (payload.country_totals || []))
      setPerformanceData(allData)
      setDataAvailable(allData.length > 0)

      if (allData.length > 0) {
        const totalRevenue = allData.reduce((sum, row) => sum + toNumber(row.net_steam_sales_usd), 0)
        const totalUnits = allData.reduce((sum, row) => sum + toNumber(row.net_units_sold), 0)
        const totalGrossUnits = allData.reduce((sum, row) => sum + toNumber(row.gross_units_sold), 0)
        const totalChargebacks = allData.reduce((sum, row) => sum + toNumber(row.chargebacks_returns), 0)

        const uniqueDates = new Set(allData.map(row => row.date))
        const totalDays = (grain === 'raw' ? uniqueDates.size : (payload.total_days ?? uniqueDates.size)) || 1

        setSummaryStats({
          totalRevenue,
          totalUnits,
          avgDailyRevenue: safeDivide(totalRevenue, totalDays),
          avgDailyUnits: safeDivide(totalUnits, totalDays),
          refundRate: safeDivide(totalChargebacks, totalGrossUnits) * 100,
          totalDays
        })

        // 'Other products' is the summary's own bucket for the long tail, not a real product to filter by
        const uniqueProducts = Array.from(new Set(allData.map(row => row.product_name).filter(Boolean)))
          .filter(name => grain === 'raw' || name !== 'Other products')
        const uniqueRegions = Array.from(new Set(allData.map(row => row.region).filter(Boolean))) as string[]
        const dataPlatforms = Array.from(new Set(allData.map(row => row.platform).filter(Boolean)))

        // Merge data-derived platforms with connected platforms for this client
        const connectedPlatforms = selectedClient !== 'all' ? (clientPlatformMap[selectedClient] || []) : []
        const mergedPlatforms = Array.from(new Set([...dataPlatforms, ...connectedPlatforms]))

        // A filtered result only contains the selection, so it adds to the lists instead of
        // replacing them. Otherwise there is no way to jump from one product to another.
        const isFiltered = selectedProduct !== 'all' || selectedRegion !== 'all' || selectedPlatform !== 'all'
        const merge = (next: string[]) => (prev: string[]) => isFiltered ? Array.from(new Set([...prev, ...next])) : next
        setProducts(merge(uniqueProducts))
        setRegions(merge(uniqueRegions))
        setPlatforms(merge(mergedPlatforms))
      } else {
        // Even with no data, show connected platforms for this client
        const connectedPlatforms = selectedClient !== 'all' ? (clientPlatformMap[selectedClient] || []) : []
        setPlatforms(connectedPlatforms)
        setSummaryStats(null)
      }
    } catch (error) {
      if (request !== performanceRequest.current) return
      console.error('Error fetching performance data:', error)
      // Never leave the previous client's or range's numbers on screen under the new selection
      setPerformanceData([])
      setSummaryStats(null)
      setDataAvailable(false)
      setDataGrain('raw')
      setCountryTotals([])
      setLoadError((error as { message?: string } | null)?.message || 'Unknown error')
    } finally {
      if (request === performanceRequest.current) setIsLoading(false)
    }
  }, [supabase, dateRange, selectedProduct, selectedClient, selectedRegion, selectedPlatform, clientPlatformMap])

  useEffect(() => {
    fetchPerformanceData()
  }, [fetchPerformanceData])

  // Charts group by month only for the longer presets with enough days of data; the date labels
  // follow this same rule so a single day is never labelled as a month.
  const dataIsGroupedByMonth = useMemo(() => {
    if (dataGrain !== 'raw') return true
    const isDailyView = selectedDatePreset === '7d' || selectedDatePreset === '30d' || selectedDatePreset === '60d'
    return !isDailyView && new Set(performanceData.map(r => r.date)).size > 45
  }, [performanceData, selectedDatePreset, dataGrain])

  // Compute daily time series data with smart grouping
  const dailyData = useMemo((): DailyData[] => {
    if (!performanceData.length) return []

    // First aggregate by day
    const byDate = new Map<string, { revenue: number; units: number; hasSale: boolean }>()

    performanceData.forEach(row => {
      const existing = byDate.get(row.date) || { revenue: 0, units: 0, hasSale: false }
      const rowIsSale = isSalePrice(row.base_price_usd, row.sale_price_usd)
      byDate.set(row.date, {
        revenue: existing.revenue + toNumber(row.net_steam_sales_usd),
        units: existing.units + toNumber(row.net_units_sold),
        hasSale: existing.hasSale || rowIsSale
      })
    })

    const dailyEntries = Array.from(byDate.entries())
      .map(([date, data]) => ({
        date,
        revenue: data.revenue,
        units: data.units,
        isSale: data.hasSale
      }))
      .sort((a, b) => a.date.localeCompare(b.date))

    // Only group by month for longer periods (90D+, YTD, All Time)
    // Keep daily granularity for 7D, 30D, 60D
    const isDailyView = selectedDatePreset === '7d' || selectedDatePreset === '30d' || selectedDatePreset === '60d'
    const shouldGroupByMonth = !isDailyView && dailyEntries.length > 45

    if (shouldGroupByMonth) {
      const byMonth = new Map<string, { revenue: number; units: number; hasSale: boolean }>()

      dailyEntries.forEach(entry => {
        // Get YYYY-MM format
        const monthKey = entry.date.substring(0, 7) + '-01'
        const existing = byMonth.get(monthKey) || { revenue: 0, units: 0, hasSale: false }
        byMonth.set(monthKey, {
          revenue: existing.revenue + entry.revenue,
          units: existing.units + entry.units,
          hasSale: existing.hasSale || entry.isSale
        })
      })

      return Array.from(byMonth.entries())
        .map(([date, data]) => ({
          date,
          revenue: data.revenue,
          units: data.units,
          isSale: data.hasSale
        }))
        .sort((a, b) => a.date.localeCompare(b.date))
    }

    return dailyEntries
  }, [performanceData, selectedDatePreset])

  // Compute regional breakdown
  const regionData = useMemo((): RegionData[] => {
    if (!performanceData.length) return []

    const byRegion = new Map<string, { revenue: number; units: number }>()
    let totalRevenue = 0

    performanceData.forEach(row => {
      const region = row.region || 'Unknown'
      const existing = byRegion.get(region) || { revenue: 0, units: 0 }
      const rowRevenue = toNumber(row.net_steam_sales_usd)
      byRegion.set(region, {
        revenue: existing.revenue + rowRevenue,
        units: existing.units + toNumber(row.net_units_sold)
      })
      totalRevenue += rowRevenue
    })

    return Array.from(byRegion.entries())
      .map(([region, data]) => ({
        region,
        revenue: data.revenue,
        units: data.units,
        percentage: safeDivide(data.revenue, totalRevenue) * 100
      }))
      .sort((a, b) => b.revenue - a.revenue)
  }, [performanceData])

  // Compute top countries
  const countryData = useMemo((): CountryData[] => {
    if (!performanceData.length) return []

    const byCountry = new Map<string, { revenue: number; units: number }>()
    let totalRevenue = 0

    // Summarised rows carry no country, so use the server's per-country totals
    const countrySource: { country: string | null; country_code: string | null; net_steam_sales_usd: number | string; net_units_sold: number | string }[] =
      isSummarised ? countryTotals : performanceData

    countrySource.forEach(row => {
      const country = row.country || row.country_code || 'Unknown'
      const existing = byCountry.get(country) || { revenue: 0, units: 0 }
      const rowRevenue = toNumber(row.net_steam_sales_usd)
      const rowUnits = toNumber(row.net_units_sold)
      byCountry.set(country, {
        revenue: existing.revenue + rowRevenue,
        units: existing.units + rowUnits
      })
      totalRevenue += rowRevenue
    })

    return Array.from(byCountry.entries())
      .map(([country, data]) => ({
        country,
        revenue: data.revenue,
        units: data.units,
        percentage: safeDivide(data.revenue, totalRevenue) * 100,
        avgPrice: safeDivide(data.revenue, data.units)
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10) // Top 10
  }, [performanceData, isSummarised, countryTotals])

  // Compute growth metrics (current period vs previous period)
  const growthData = useMemo((): GrowthData | null => {
    if (!dailyData.length || dailyData.length < 2) return null

    // Split the data into two halves
    const midpoint = Math.floor(dailyData.length / 2)
    const previousPeriod = dailyData.slice(0, midpoint)
    const currentPeriod = dailyData.slice(midpoint)

    const previousRevenue = previousPeriod.reduce((sum, d) => sum + d.revenue, 0)
    const previousUnits = previousPeriod.reduce((sum, d) => sum + d.units, 0)
    const currentRevenue = currentPeriod.reduce((sum, d) => sum + d.revenue, 0)
    const currentUnits = currentPeriod.reduce((sum, d) => sum + d.units, 0)

    return {
      currentRevenue,
      currentUnits,
      previousRevenue,
      previousUnits,
      revenueGrowth: safeDivide(currentRevenue - previousRevenue, previousRevenue) * 100,
      unitsGrowth: safeDivide(currentUnits - previousUnits, previousUnits) * 100,
      avgPriceCurrent: safeDivide(currentRevenue, currentUnits),
      avgPricePrevious: safeDivide(previousRevenue, previousUnits)
    }
  }, [dailyData])

  // Compute revenue per unit over time
  const avgPriceData = useMemo(() => {
    if (!dailyData.length) return []

    return dailyData.map(day => ({
      date: day.date,
      avgPrice: safeDivide(day.revenue, day.units),
      revenue: day.revenue,
      units: day.units
    }))
  }, [dailyData])

  // Build a date-to-sale lookup from the committed version
  // Only include Steam platform sales since analytics uses Steam performance data
  const committedSaleLookup = useMemo(() => {
    if (!committedVersion) return new Map<string, CommittedSaleSnapshot>()

    const lookup = new Map<string, CommittedSaleSnapshot>()
    const steamPlatforms = new Set(['steam custom', 'steam seasonal', 'steam'])

    for (const sale of committedVersion.sales_snapshot) {
      // Skip non-Steam platform sales — they don't apply to Steam performance data
      const platformName = (sale.platform_name || '').toLowerCase()
      if (!steamPlatforms.has(platformName)) continue

      const start = new Date(sale.start_date + 'T00:00:00Z')
      const end = new Date(sale.end_date + 'T00:00:00Z')

      for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        const dateStr = d.toISOString().split('T')[0]
        if (!lookup.has(dateStr)) {
          lookup.set(dateStr, sale)
        }
      }
    }

    return lookup
  }, [committedVersion])

  const pushPeriod = (periods: PeriodData[], period: CurrentPeriodState): void => {
    if (period.dates.length > 0) {
      const days = period.dates.length
      const discount = period.discountPct || period.plannedDiscount
      let name: string
      if (period.isSale) {
        name = period.saleName
          ? `${period.saleName} (${discount || '??'}% off)`
          : `Sale Period (${discount || '??'}% off)`
      } else {
        name = 'Regular Price'
      }
      periods.push({
        name,
        startDate: period.dates[0],
        endDate: period.dates[period.dates.length - 1],
        days,
        totalRevenue: period.revenue,
        totalUnits: period.units,
        avgDailyRevenue: safeDivide(period.revenue, days),
        avgDailyUnits: safeDivide(period.units, days),
        isSale: period.isSale,
        discountPct: period.discountPct,
        saleName: period.saleName,
        saleType: period.saleType,
        plannedDiscount: period.plannedDiscount,
        source: period.source
      })
    }
  }

  const periodData = useMemo((): PeriodData[] => {
    if (!performanceData.length || isSummarised) return []

    const periods: PeriodData[] = []
    let currentPeriod: CurrentPeriodState | null = null

    const dailyAgg = new Map<string, {
      revenue: number
      units: number
      isSale: boolean
      discountPct: number | null
      saleName: string | null
      saleType: string | null
      plannedDiscount: number | null
      source: 'price-detected' | 'committed' | 'both'
    }>()

    performanceData.forEach(row => {
      const existing = dailyAgg.get(row.date)
      const rowIsSale = isSalePrice(row.base_price_usd, row.sale_price_usd)
      const discountPct = calculateDiscountPct(row.base_price_usd, row.sale_price_usd)

      // Cross-reference with committed version
      const committedSale = committedSaleLookup.get(row.date)
      const effectiveIsSale = rowIsSale || !!committedSale
      const saleName = committedSale?.sale_name || null
      const saleType = committedSale?.sale_type || null
      const plannedDiscount = committedSale?.discount_percentage || null

      let source: 'price-detected' | 'committed' | 'both' = 'price-detected'
      if (rowIsSale && committedSale) source = 'both'
      else if (committedSale && !rowIsSale) source = 'committed'

      if (existing) {
        dailyAgg.set(row.date, {
          revenue: existing.revenue + toNumber(row.net_steam_sales_usd),
          units: existing.units + toNumber(row.net_units_sold),
          isSale: existing.isSale || effectiveIsSale,
          discountPct: discountPct ?? existing.discountPct,
          saleName: saleName ?? existing.saleName,
          saleType: saleType ?? existing.saleType,
          plannedDiscount: plannedDiscount ?? existing.plannedDiscount,
          source: existing.source === 'both' ? 'both' :
                  (existing.source !== source ? 'both' : source)
        })
      } else {
        dailyAgg.set(row.date, {
          revenue: toNumber(row.net_steam_sales_usd),
          units: toNumber(row.net_units_sold),
          isSale: effectiveIsSale,
          discountPct,
          saleName,
          saleType,
          plannedDiscount,
          source: effectiveIsSale ? source : 'price-detected'
        })
      }
    })

    const sortedDates = Array.from(dailyAgg.keys()).sort()

    for (const date of sortedDates) {
      const dayData = dailyAgg.get(date)!

      // Group by isSale AND saleName so different named sales become separate periods
      const periodKey = dayData.isSale ? (dayData.saleName || '__unnamed_sale__') : '__regular__'
      const currentKey = currentPeriod
        ? (currentPeriod.isSale ? (currentPeriod.saleName || '__unnamed_sale__') : '__regular__')
        : null

      if (!currentPeriod || periodKey !== currentKey) {
        if (currentPeriod) {
          pushPeriod(periods, currentPeriod)
        }
        currentPeriod = {
          dates: [date],
          revenue: dayData.revenue,
          units: dayData.units,
          isSale: dayData.isSale,
          discountPct: dayData.discountPct,
          saleName: dayData.saleName,
          saleType: dayData.saleType,
          plannedDiscount: dayData.plannedDiscount,
          source: dayData.source
        }
      } else {
        currentPeriod.dates.push(date)
        currentPeriod.revenue += dayData.revenue
        currentPeriod.units += dayData.units
      }
    }

    if (currentPeriod) {
      pushPeriod(periods, currentPeriod)
    }

    return periods
  }, [performanceData, committedSaleLookup, isSummarised]) // eslint-disable-line react-hooks/exhaustive-deps

  // Export period analysis to Excel
  const handleExportPeriodAnalysis = useCallback(() => {
    if (!periodData.length) return

    const wb = XLSX.utils.book_new()
    const clientName = clients.find(c => c.id === selectedClient)?.name || 'Unknown'

    // Summary sheet
    const summaryRows: (string | number | null)[][] = [
      ['Period Analysis Export'],
      [],
      ['Client', clientName],
      ['Date Range',
        dateRange.start ? dateRange.start.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'All',
        'to',
        dateRange.end ? dateRange.end.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Present'],
      ['Calendar Source', committedVersion ? `Committed: "${committedVersion.name}"` : 'Price Detection Only'],
      ['Product', selectedProduct === 'all' ? 'All Products' : selectedProduct],
      [],
      [`Generated: ${new Date().toLocaleDateString()}`]
    ]
    const summaryWs = XLSX.utils.aoa_to_sheet(summaryRows)
    summaryWs['!cols'] = [{ wch: 20 }, { wch: 30 }, { wch: 5 }, { wch: 20 }]
    XLSX.utils.book_append_sheet(wb, summaryWs, 'Summary')

    // Period details sheet
    const headers = ['Period Name', 'Type', 'Start Date', 'End Date', 'Days',
      'Total Revenue (USD)', 'Total Units', 'Avg Daily Revenue (USD)',
      'Avg Daily Units', 'Discount %', 'Sale Type', 'Source']

    const rows: (string | number | null)[][] = periodData.map(p => [
      p.name,
      p.isSale ? 'Sale' : 'Regular Price',
      p.startDate, p.endDate, p.days,
      Math.round(p.totalRevenue * 100) / 100,
      Math.round(p.totalUnits),
      Math.round(p.avgDailyRevenue * 100) / 100,
      Math.round(p.avgDailyUnits * 100) / 100,
      p.discountPct ?? p.plannedDiscount ?? null,
      p.saleType || '',
      p.source === 'both' ? 'Plan + Actual' :
      p.source === 'committed' ? 'Plan Only' : 'Price Detected'
    ])

    // Totals
    const salePeriods = periodData.filter(p => p.isSale)
    const regularPeriods = periodData.filter(p => !p.isSale)
    const sDays = salePeriods.reduce((s, p) => s + p.days, 0)
    const rDays = regularPeriods.reduce((s, p) => s + p.days, 0)
    const sRev = salePeriods.reduce((s, p) => s + p.totalRevenue, 0)
    const rRev = regularPeriods.reduce((s, p) => s + p.totalRevenue, 0)
    const sUnits = salePeriods.reduce((s, p) => s + p.totalUnits, 0)
    const rUnits = regularPeriods.reduce((s, p) => s + p.totalUnits, 0)

    rows.push(
      [],
      ['SALE TOTALS', 'Sale', '', '', sDays,
        Math.round(sRev * 100) / 100, sUnits,
        Math.round(safeDivide(sRev, sDays) * 100) / 100,
        Math.round(safeDivide(sUnits, sDays) * 100) / 100, null, '', ''],
      ['REGULAR TOTALS', 'Regular Price', '', '', rDays,
        Math.round(rRev * 100) / 100, rUnits,
        Math.round(safeDivide(rRev, rDays) * 100) / 100,
        Math.round(safeDivide(rUnits, rDays) * 100) / 100, null, '', '']
    )

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows])
    ws['!cols'] = [
      { wch: 35 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 6 },
      { wch: 18 }, { wch: 12 }, { wch: 20 }, { wch: 16 }, { wch: 12 },
      { wch: 12 }, { wch: 16 }
    ]
    XLSX.utils.book_append_sheet(wb, ws, 'Period Analysis')

    const filename = `period_analysis_${clientName.toLowerCase().replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`
    XLSX.writeFile(wb, filename)
  }, [periodData, clients, selectedClient, dateRange, committedVersion, selectedProduct])

  // Memoize product revenue calculation for pie chart
  const productRevenueData = useMemo(() => {
    if (!performanceData.length) return []

    const productRevenue = new Map<string, number>()
    performanceData.forEach(row => {
      const product = row.product_name || 'Unknown'
      const revenue = toNumber(row.net_steam_sales_usd)
      productRevenue.set(product, (productRevenue.get(product) || 0) + revenue)
    })

    return Array.from(productRevenue.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
  }, [performanceData])

  // Memoize country revenue calculation for world map
  const countryRevenueData = useMemo(() => {
    if (!performanceData.length) return []

    const countryRevenue = new Map<string, number>()
    const countrySource: { country_code: string | null; net_steam_sales_usd: number | string }[] =
      isSummarised ? countryTotals : performanceData
    countrySource.forEach(row => {
      const country = row.country_code || 'Unknown'
      const revenue = toNumber(row.net_steam_sales_usd)
      countryRevenue.set(country, (countryRevenue.get(country) || 0) + revenue)
    })

    return Array.from(countryRevenue.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 15) // Top 15 countries
  }, [performanceData, isSummarised, countryTotals])

  // Memoize sale vs regular performance data
  const salePerformanceData = useMemo(() => {
    if (!performanceData.length || isSummarised) return { saleData: null, regularData: null }

    const saleData = { revenue: 0, units: 0, days: 0 }
    const regularData = { revenue: 0, units: 0, days: 0 }
    const seenDates = new Set<string>()

    performanceData.forEach(row => {
      const date = row.date
      const priceIsSale = isSalePrice(row.base_price_usd, row.sale_price_usd)
      const committedSale = committedSaleLookup.get(date)
      const effectiveIsSale = priceIsSale || !!committedSale
      const revenue = toNumber(row.net_steam_sales_usd)
      const units = toNumber(row.net_units_sold)

      if (effectiveIsSale) {
        saleData.revenue += revenue
        saleData.units += units
        if (!seenDates.has(`sale-${date}`)) {
          saleData.days++
          seenDates.add(`sale-${date}`)
        }
      } else {
        regularData.revenue += revenue
        regularData.units += units
        if (!seenDates.has(`regular-${date}`)) {
          regularData.days++
          seenDates.add(`regular-${date}`)
        }
      }
    })

    return { saleData, regularData }
  }, [performanceData, committedSaleLookup, isSummarised])

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(value)
  }

  const formatNumber = (value: number) => {
    return new Intl.NumberFormat('en-US').format(Math.round(value))
  }

  const formatDate = (dateStr: string, includeDay: boolean = true, forLabel: boolean = false) => {
    // Parse date as UTC to avoid timezone shifts
    const [year, month, day] = dateStr.split('-').map(Number)
    const date = new Date(Date.UTC(year, month - 1, day))

    // Monthly labels only when the data really was grouped by month (see dataIsGroupedByMonth)
    const isMonthlyAggregated = dataIsGroupedByMonth

    // For monthly aggregated data (90D, YTD, All Time)
    if (isMonthlyAggregated) {
      if (forLabel) {
        // Bar labels: show just "Jan" for cleaner look
        return date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
      }
      // Tooltips: show "Jan 2024" with year
      return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    }

    // For daily view data (7D, 30D)
    if (includeDay) {
      // Tooltips with full date and year
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    }
    // Bar labels in daily view - show "Jan 13" format (month + day)
    if (forLabel) {
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    }
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }

  const setPresetDateRange = (preset: string) => {
    const today = new Date()
    let start: Date | null = null
    let end: Date | null = today

    switch (preset) {
      case '7d':
        start = new Date(today)
        start.setDate(start.getDate() - 7)
        break
      case '30d':
        start = new Date(today)
        start.setDate(start.getDate() - 30)
        break
      case '60d':
        start = new Date(today)
        start.setDate(start.getDate() - 60)
        break
      case '90d':
        start = new Date(today)
        start.setDate(start.getDate() - 90)
        break
      case '12m':
        start = new Date(today)
        start.setDate(start.getDate() - 365)
        break
      case 'ytd':
        start = new Date(today.getFullYear(), 0, 1)
        break
      case 'all':
        start = null
        end = null
        break
    }

    setSelectedDatePreset(preset)
    setDateRange({ start, end })
  }

  // Dates go to the database as their UTC day, so custom dates are held at noon UTC
  const applyCustomRange = (from: string, to: string) => {
    setCustomFrom(from)
    setCustomTo(to)
    if (!from || !to || from > to) return
    setDateRange({ start: new Date(`${from}T12:00:00Z`), end: new Date(`${to}T12:00:00Z`) })
  }

  const chooseDatePreset = (preset: string) => {
    if (preset !== 'custom') { setPresetDateRange(preset); return }
    // Custom opens on the dates already on screen, so nothing reloads until they are changed
    setCustomFrom(dateRange.start ? dateRange.start.toISOString().split('T')[0] : '')
    setCustomTo((dateRange.end || new Date()).toISOString().split('T')[0])
    setSelectedDatePreset('custom')
  }

  const maxDailyRevenue = useMemo(() => 
    Math.max(...dailyData.map(d => d.revenue), 1), [dailyData])
  const maxRegionRevenue = useMemo(() => 
    Math.max(...regionData.map(d => d.revenue), 1), [regionData])

  // Widget drag and drop handlers
  const handleDragStart = (widgetId: string) => {
    if (!isEditMode) return
    setDraggedWidget(widgetId)
  }

  const handleDragEnd = () => {
    setDraggedWidget(null)
  }

  const handleDrop = (targetWidgetId: string) => {
    if (!draggedWidget || draggedWidget === targetWidgetId) return

    setWidgets(prev => {
      const draggedIdx = prev.findIndex(w => w.id === draggedWidget)
      const targetIdx = prev.findIndex(w => w.id === targetWidgetId)

      if (draggedIdx === -1 || targetIdx === -1) return prev

      const newWidgets = [...prev]
      const [removed] = newWidgets.splice(draggedIdx, 1)
      newWidgets.splice(targetIdx, 0, removed)

      return newWidgets
    })
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
  }

  const handleDeleteWidget = (widgetId: string) => {
    setWidgets(prev => prev.filter(w => w.id !== widgetId))
  }

  const handleResizeWidget = (widgetId: string, newSize: { w: number; h: number }) => {
    setWidgets(prev => prev.map(w =>
      w.id === widgetId ? { ...w, size: newSize } : w
    ))
  }

  const handleAddWidget = (type: DashboardWidget['type'], title: string) => {
    const newWidget: DashboardWidget = {
      id: `widget-${Date.now()}`,
      type,
      title,
      config: type === 'stat' ? { statKey: 'totalRevenue' } : { chartType: type === 'pie' ? 'pie' : 'bar' },
      position: { x: 0, y: widgets.reduce((max, w) => Math.max(max, w.position.y + w.size.h), 0) },
      size: type === 'stat' ? { w: 1, h: 1 } : { w: 2, h: 2 }
    }
    setWidgets(prev => [...prev, newWidget])
    setShowAddWidgetModal(false)
  }

  const saveLayout = async () => {
    if (!profile?.id) return
    setIsSavingLayout(true)
    setLayoutError('')
    const { error } = await supabase.from('user_dashboard_layouts').upsert(
      { user_id: profile.id, page: 'analytics', widgets, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,page' }
    )
    setIsSavingLayout(false)
    if (error) {
      setLayoutError('Your layout could not be saved. Please try again.')
      return
    }
    savedLayoutRef.current = widgets
    localStorage.removeItem(LEGACY_LAYOUT_KEY)
    setIsEditMode(false)
  }

  const cancelLayout = () => {
    setWidgets(savedLayoutRef.current)
    setLayoutError('')
    setIsEditMode(false)
  }

  const resetLayout = () => {
    setWidgets(DEFAULT_WIDGETS)
  }

  const handleSaveWidget = (updatedWidget: DashboardWidget) => {
    setWidgets(prev => prev.map(w => w.id === updatedWidget.id ? updatedWidget : w))
    setEditingWidget(null)
  }

  // Load the layout saved on this account. Layouts saved before they moved to
  // the account live in this browser, and are used until the next Save Layout.
  useEffect(() => {
    if (!profile?.id) return
    let stale = false
    const load = async () => {
      const { data } = await supabase
        .from('user_dashboard_layouts')
        .select('widgets')
        .eq('user_id', profile.id)
        .eq('page', 'analytics')
        .maybeSingle()
      if (stale) return
      let stored: unknown = data?.widgets
      if (!stored) {
        try {
          stored = JSON.parse(localStorage.getItem(LEGACY_LAYOUT_KEY) || 'null')
        } catch (e) {
          console.error('Failed to load saved layout', e)
        }
      }
      if (Array.isArray(stored)) {
        savedLayoutRef.current = stored as DashboardWidget[]
        setWidgets(stored as DashboardWidget[])
      }
      setLayoutLoaded(true)
    }
    load()
    return () => { stale = true }
  }, [supabase, profile?.id])

  // Render stat widget
  const renderStatWidget = (widget: DashboardWidget) => {
    const statConfig: Record<string, { label: string; format: (v: number) => string; color: string; icon: string }> = {
      totalRevenue: { label: 'Net Steam sales', format: formatCurrency, color: '#dcfce7', icon: 'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
      totalUnits: { label: 'Net units sold', format: formatNumber, color: '#dbeafe', icon: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4' },
      avgDailyRevenue: { label: 'Per day average', format: formatCurrency, color: '#fef3c7', icon: 'M13 7h8m0 0v8m0-8l-8 8-4-4-6 6' },
      avgDailyUnits: { label: 'Per day average', format: formatNumber, color: '#f3e8ff', icon: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z' },
      refundRate: { label: 'Chargebacks/returns', format: (v) => `${v.toFixed(1)}%`, color: '#fee2e2', icon: 'M16 15v-1a4 4 0 00-4-4H8m0 0l3 3m-3-3l3-3m9 14V5a2 2 0 00-2-2H6a2 2 0 00-2 2v16l4-2 4 2 4-2 4 2z' }
    }
    
    const config = statConfig[widget.config.statKey || 'totalRevenue']
    const value = summaryStats?.[widget.config.statKey as keyof SummaryStats] || 0
    // The Steam sync stores sales net of returns and no return counts, so 0 here means "unknown"
    const returnsUnknown = widget.config.statKey === 'refundRate' && value === 0

    return (
      <div className={styles.statCard}>
        <div className={styles.statHeader}>
          <span className={styles.statTitle}>{widget.title}</span>
          <div className={styles.statIcon} style={{ backgroundColor: config.color }}>
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={config.icon} />
            </svg>
          </div>
        </div>
        <div className={styles.statValue}>{returnsUnknown ? 'n/a' : config.format(value as number)}</div>
        <div className={styles.statSubtext}>{returnsUnknown ? 'Returns not loaded for this period yet' : config.label}</div>
      </div>
    )
  }

  // Render chart widget
  const renderChartWidget = (widget: DashboardWidget) => {
    const chartData = dailyData
    const isMonthlyView = chartData.length > 45
    const chartType = widget.config.chartType || 'bar'

    // Detect year range for year indicators
    const yearSet = new Set(chartData.map(d => d.date.substring(0, 4)))
    const yearsArray = Array.from(yearSet).sort()
    const hasMultipleYears = yearsArray.length > 1
    const yearRange = yearsArray.length > 0
      ? (yearsArray.length === 1 ? yearsArray[0] : `${yearsArray[0]} - ${yearsArray[yearsArray.length - 1]}`)
      : ''

    // Line chart rendering
    if (chartType === 'line') {
      const width = 800
      const height = 300
      // B16: bumped right padding from 40→72 to prevent the last data point and
      // its label from being clipped at the chart's right edge
      const padding = { top: 20, right: 72, bottom: 60, left: 40 }
      const chartWidth = width - padding.left - padding.right
      const chartHeight = height - padding.top - padding.bottom

      const maxRevenue = Math.max(...chartData.map(d => d.revenue))

      // Sample data points for cleaner visualization
      const sampleSize = Math.min(chartData.length, 30)
      const sampleInterval = Math.max(1, Math.floor(chartData.length / sampleSize))
      const sampledData = chartData.filter((_, i) => i % sampleInterval === 0 || i === chartData.length - 1)

      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div style={{ padding: '12px', position: 'relative' }}>
            <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
              {/* Y-axis grid lines only - no numbers */}
              {[0, 0.25, 0.5, 0.75, 1].map((fraction, i) => {
                const y = padding.top + chartHeight - fraction * chartHeight
                return (
                  <line
                    key={i}
                    x1={padding.left}
                    y1={y}
                    x2={width - padding.right}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeWidth="1"
                  />
                )
              })}

              {/* X-axis line */}
              <line
                x1={padding.left}
                y1={padding.top + chartHeight}
                x2={width - padding.right}
                y2={padding.top + chartHeight}
                stroke="#94a3b8"
                strokeWidth="2"
              />

              {/* Y-axis line */}
              <line
                x1={padding.left}
                y1={padding.top}
                x2={padding.left}
                y2={padding.top + chartHeight}
                stroke="#94a3b8"
                strokeWidth="2"
              />

              {/* Line path */}
              <polyline
                fill="none"
                stroke="#3b82f6"
                strokeWidth="3"
                points={sampledData.map((d, i) => {
                  const x = padding.left + (i / (sampledData.length - 1)) * chartWidth
                  const y = padding.top + chartHeight - (d.revenue / maxRevenue) * chartHeight
                  return `${x},${y}`
                }).join(' ')}
              />

              {sampledData.length > 1 && (
                <AnnotationMarkers annotations={chartNotes.annotations} top={padding.top} bottom={padding.top + chartHeight} size={6}
                  x={evenlySpacedX(sampledData.map(d => d.date), padding.left, chartWidth / (sampledData.length - 1), lastSpanDays(chartData.map(d => d.date)))} />
              )}

              {/* Data points */}
              {sampledData.map((d, i) => {
                const x = padding.left + (i / (sampledData.length - 1)) * chartWidth
                const y = padding.top + chartHeight - (d.revenue / maxRevenue) * chartHeight
                return (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r="6"
                    fill="#3b82f6"
                    onMouseEnter={() => setHoveredLinePoint({ index: i, x, y })}
                    onMouseLeave={() => setHoveredLinePoint(null)}
                    style={{ cursor: 'pointer' }}
                  />
                )
              })}

              {/* X-axis labels */}
              {sampledData.map((d, i) => {
                // Show only 4 labels to prevent overlap - first, last, and 2 in between
                const maxLabels = 4
                const shouldShowLabel =
                  i === 0 ||
                  i === sampledData.length - 1 ||
                  i === Math.floor(sampledData.length / 3) ||
                  i === Math.floor((2 * sampledData.length) / 3)

                if (shouldShowLabel) {
                  const x = padding.left + (i / (sampledData.length - 1)) * chartWidth
                  const y = padding.top + chartHeight + 25
                  return (
                    <text
                      key={i}
                      x={x}
                      y={y}
                      fontSize="9"
                      fill="#64748b"
                      textAnchor="end"
                      transform={`rotate(-45, ${x}, ${y})`}
                    >
                      {formatDate(d.date, false, true)}
                    </text>
                  )
                }
                return null
              })}

              {/* Axis labels */}
              <text
                x={padding.left / 2}
                y={padding.top + chartHeight / 2}
                fontSize="12"
                fill="#1e293b"
                fontWeight="600"
                textAnchor="middle"
                transform={`rotate(-90, ${padding.left / 2}, ${padding.top + chartHeight / 2})`}
              >
                Revenue
              </text>
              <text
                x={padding.left + chartWidth / 2}
                y={height - 10}
                fontSize="12"
                fill="#1e293b"
                fontWeight="600"
                textAnchor="middle"
              >
                Date
              </text>
            </svg>

            {/* Hover tooltip */}
            {hoveredLinePoint !== null && (() => {
              // Calculate tooltip position with bounds checking
              const tooltipWidth = 120 // approximate width
              const leftPercent = (hoveredLinePoint.x / width) * 100
              const topPercent = (hoveredLinePoint.y / height) * 100

              // Keep tooltip within container bounds
              return (
                <div style={{
                  position: 'absolute',
                  ...chartTooltipPlacement(leftPercent, topPercent),
                  backgroundColor: 'white',
                  padding: '8px 12px',
                  borderRadius: '6px',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
                  border: '1px solid #e2e8f0',
                  pointerEvents: 'none',
                  zIndex: 10,
                  whiteSpace: 'nowrap'
                }}>
                  <div style={{ fontSize: '11px', color: '#64748b', marginBottom: '2px' }}>
                    {formatDate(sampledData[hoveredLinePoint.index].date)}
                  </div>
                  <div style={{ fontSize: '16px', fontWeight: '700', color: '#1e293b' }}>
                    {formatCurrency(sampledData[hoveredLinePoint.index].revenue)}
                  </div>
                </div>
              )
            })()}
          </div>
        </div>
      )
    }

    // Area chart rendering
    if (chartType === 'area') {
      const width = 800
      const height = 300
      const padding = { top: 20, right: 40, bottom: 60, left: 40 }
      const chartWidth = width - padding.left - padding.right
      const chartHeight = height - padding.top - padding.bottom

      const maxRevenue = Math.max(...chartData.map(d => d.revenue), 1)

      const sampleSize = Math.min(chartData.length, 30)
      const sampleInterval = Math.max(1, Math.floor(chartData.length / sampleSize))
      const sampledData = chartData.filter((_, i) => i % sampleInterval === 0 || i === chartData.length - 1)

      const areaPoints = sampledData.map((d, i) => {
        const x = padding.left + (i / (sampledData.length - 1)) * chartWidth
        const y = padding.top + chartHeight - (d.revenue / maxRevenue) * chartHeight
        return { x, y, data: d }
      })

      const areaPath = `M ${padding.left} ${padding.top + chartHeight} ` +
        areaPoints.map(p => `L ${p.x} ${p.y}`).join(' ') +
        ` L ${padding.left + chartWidth} ${padding.top + chartHeight} Z`

      const linePath = areaPoints.map(p => `${p.x},${p.y}`).join(' ')

      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div style={{ padding: '12px', position: 'relative' }}>
            <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
              {[0, 0.25, 0.5, 0.75, 1].map((fraction, i) => {
                const y = padding.top + chartHeight - fraction * chartHeight
                return <line key={i} x1={padding.left} y1={y} x2={width - padding.right} y2={y} stroke="#e2e8f0" strokeWidth="1" />
              })}
              <line x1={padding.left} y1={padding.top + chartHeight} x2={width - padding.right} y2={padding.top + chartHeight} stroke="#94a3b8" strokeWidth="2" />
              <line x1={padding.left} y1={padding.top} x2={padding.left} y2={padding.top + chartHeight} stroke="#94a3b8" strokeWidth="2" />

              <defs>
                <linearGradient id={`areaGrad-${widget.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.3" />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <path d={areaPath} fill={`url(#areaGrad-${widget.id})`} />
              <polyline fill="none" stroke="#3b82f6" strokeWidth="2.5" points={linePath} />
              {sampledData.length > 1 && (
                <AnnotationMarkers annotations={chartNotes.annotations} top={padding.top} bottom={padding.top + chartHeight} size={6}
                  x={evenlySpacedX(sampledData.map(d => d.date), padding.left, chartWidth / (sampledData.length - 1), lastSpanDays(chartData.map(d => d.date)))} />
              )}

              {areaPoints.map((p, i) => (
                <circle
                  key={i}
                  cx={p.x}
                  cy={p.y}
                  r="4"
                  fill="#3b82f6"
                  onMouseEnter={() => setHoveredLinePoint({ index: i, x: p.x, y: p.y })}
                  onMouseLeave={() => setHoveredLinePoint(null)}
                  style={{ cursor: 'pointer' }}
                />
              ))}

              {areaPoints.map((p, i) => {
                const shouldShowLabel = i === 0 || i === areaPoints.length - 1 ||
                  i === Math.floor(areaPoints.length / 3) || i === Math.floor((2 * areaPoints.length) / 3)
                if (!shouldShowLabel) return null
                const labelY = padding.top + chartHeight + 25
                return (
                  <text key={i} x={p.x} y={labelY} fontSize="9" fill="#64748b" textAnchor="end" transform={`rotate(-45, ${p.x}, ${labelY})`}>
                    {formatDate(p.data.date, false, true)}
                  </text>
                )
              })}
            </svg>

            {hoveredLinePoint !== null && (() => {
              const leftPercent = (hoveredLinePoint.x / width) * 100
              const topPercent = (hoveredLinePoint.y / height) * 100
              return (
                <div style={{ position: 'absolute', ...chartTooltipPlacement(leftPercent, topPercent), backgroundColor: 'white', padding: '8px 12px', borderRadius: '6px', boxShadow: '0 4px 12px rgba(0,0,0,0.15)', border: '1px solid #e2e8f0', pointerEvents: 'none', zIndex: 10, whiteSpace: 'nowrap' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', marginBottom: '2px' }}>{formatDate(sampledData[hoveredLinePoint.index].date)}</div>
                  <div style={{ fontSize: '16px', fontWeight: '700', color: '#1e293b' }}>{formatCurrency(sampledData[hoveredLinePoint.index].revenue)}</div>
                </div>
              )
            })()}
          </div>
        </div>
      )
    }

    // Pie chart rendering (within chart widget)
    if (chartType === 'pie' || chartType === 'donut') {
      return renderProductPie(widget, chartType === 'donut')
    }

    // Horizontal bar chart rendering
    if (chartType === 'horizontal-bar') {
      const maxRevenue = Math.max(...chartData.map(d => d.revenue), 1)
      const displayData = chartData.slice(0, 20)

      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div className={styles.horizontalBarChart} style={{ padding: '12px 16px' }}>
            {displayData.length > 0 ? displayData.map((day, idx) => {
              const percentage = (day.revenue / maxRevenue) * 100
              const barColor = day.isSale ? '#16a34a' : '#3b82f6'
              return (
                <div key={idx} className={styles.horizontalBarRow}>
                  <span className={styles.horizontalBarLabel}>{formatDate(day.date, false, true)}</span>
                  <div className={styles.horizontalBarWrapper}>
                    <div className={styles.horizontalBar} style={{ width: `${Math.max(percentage, 1)}%`, background: barColor }} />
                    <span className={styles.horizontalBarValue}>{formatCurrency(day.revenue)}</span>
                  </div>
                </div>
              )
            }) : (
              <div className={styles.noChartData}>No time series data available</div>
            )}
          </div>
        </div>
      )
    }

    const chartDates = chartData.map(d => d.date)
    const notesByBar = bucketAnnotations(chartDates, chartNotes.annotations, lastSpanDays(chartDates))
    // Every column gets the same slot, so a pin never lifts one bar above its neighbours
    const barNote = (idx: number) => {
      if (notesByBar.size === 0) return null
      const notes = notesByBar.get(idx)
      return (
        <span title={notes?.map(a => `${a.event_date}: ${a.title}`).join('\n')} style={{ display: 'block', height: '16px', lineHeight: '16px', fontSize: '11px', cursor: notes ? 'help' : 'default' }}>
          {notes ? '📌' : ''}
        </span>
      )
    }

    // Stacked bar chart rendering (revenue + units side by side)
    if (chartType === 'stacked-bar') {
      const maxTotal = Math.max(...chartData.map(d => d.revenue + d.units), 1)
      const maxRevenue = Math.max(...chartData.map(d => d.revenue), 1)

      return (
        <div className={styles.chartCard}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '8px' }}>
            <h3 className={styles.chartTitle}>{widget.title}</h3>
            {yearRange && <span style={{ fontSize: '0.875rem', fontWeight: 500, color: '#64748b' }}>{yearRange}</span>}
          </div>
          <div className={styles.chartLegend}>
            <span className={styles.legendItem}>
              <span className={styles.legendDot} style={{ backgroundColor: '#3b82f6' }} />
              Revenue
            </span>
            <span className={styles.legendItem}>
              <span className={styles.legendDot} style={{ backgroundColor: '#8b5cf6' }} />
              Units (scaled)
            </span>
            <span className={styles.legendItem}>
              <span className={styles.legendDot} style={{ backgroundColor: '#16a34a' }} />
              Sale Period
            </span>
          </div>
          <div className={styles.barChartContainer}>
            {chartData.length > 0 ? (
              <div className={styles.barChart}>
                {chartData.map((day, idx) => {
                  const revenueHeight = (day.revenue / maxRevenue) * 100
                  const unitHeight = Math.min((day.units / Math.max(...chartData.map(d => d.units), 1)) * 100, 100)
                  const saleColor = day.isSale ? '#16a34a' : '#3b82f6'

                  return (
                    <div key={idx} className={styles.barColumn}
                      onMouseMove={(e) => {
                        const tooltip = e.currentTarget.querySelector(`.${styles.barTooltip}`) as HTMLElement
                        if (tooltip) {
                          const rect = e.currentTarget.getBoundingClientRect()
                          tooltip.style.left = `${rect.left + rect.width / 2}px`
                          tooltip.style.top = `${rect.top}px`
                        }
                      }}
                    >
                      <div className={styles.barTooltip}>
                        <div style={{ fontWeight: 700, marginBottom: '6px', fontSize: '15px' }}>{formatDate(day.date)}</div>
                        <div style={{ fontSize: '14px', marginBottom: '2px' }}><strong>Revenue:</strong> {formatCurrency(day.revenue)}</div>
                        <div style={{ fontSize: '14px' }}><strong>Units:</strong> {formatNumber(day.units)}</div>
                        {day.isSale && <div style={{ marginTop: '6px', color: '#10b981', fontWeight: 600 }}>Sale Period</div>}
                      </div>
                      <div className={styles.barWrapper} style={{ flexDirection: 'row', gap: '1px', alignItems: 'flex-end' }}>
                        <div className={styles.bar} style={{ height: `${Math.max(revenueHeight, 2)}%`, backgroundColor: saleColor, flex: 1 }} />
                        <div className={styles.bar} style={{ height: `${Math.max(unitHeight, 2)}%`, backgroundColor: '#8b5cf6', flex: 1 }} />
                      </div>
                      {barNote(idx)}
                      <span className={styles.barLabel}>{formatDate(day.date, false, true)}</span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className={styles.noChartData}>No time series data available</div>
            )}
          </div>
        </div>
      )
    }

    // Bar chart rendering (default)
    const maxChartRevenue = Math.max(...chartData.map(d => d.revenue), 1)
    return (
      <div className={styles.chartCard}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '8px' }}>
          <h3 className={styles.chartTitle}>
            {widget.title}
            {isMonthlyView && <span style={{ fontSize: '0.875rem', fontWeight: 400, color: '#64748b', marginLeft: '8px' }}>(Monthly)</span>}
          </h3>
          {yearRange && <span style={{ fontSize: '0.875rem', fontWeight: 500, color: '#64748b' }}>{yearRange}</span>}
        </div>
        <div className={styles.chartLegend}>
          <span className={styles.legendItem}>
            <span className={styles.legendDot} style={{ backgroundColor: '#16a34a' }} />
            Sale Period
          </span>
          <span className={styles.legendItem}>
            <span className={styles.legendDot} style={{ backgroundColor: '#94a3b8' }} />
            Regular Price
          </span>
        </div>
        <div className={styles.barChartContainer}>
          {chartData.length > 0 ? (
            <div className={styles.barChart}>
              {chartData.map((day, idx) => {
                // Color based on revenue intensity
                const intensity = day.revenue / maxChartRevenue
                const barColor = day.isSale ? '#16a34a' :
                  intensity > 0.8 ? '#3b82f6' :
                  intensity > 0.6 ? '#60a5fa' :
                  intensity > 0.4 ? '#93c5fd' : '#cbd5e1'

                // Show year on first occurrence and when crossing year boundary
                const currentYear = day.date.substring(0, 4)
                const previousYear = idx > 0 ? chartData[idx - 1].date.substring(0, 4) : null
                const isFirstOfYear = hasMultipleYears && (idx === 0 || currentYear !== previousYear)

                // Month label no longer needed since we show "Jan 13" format in daily views

                return (
                  <React.Fragment key={idx}>
                    {/* Year divider marker when crossing year boundary or first item */}
                    {isFirstOfYear && (
                      <div style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        minWidth: '40px',
                        paddingBottom: '24px'
                      }}>
                        <div style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          color: '#3b82f6',
                          backgroundColor: '#eff6ff',
                          padding: '4px 8px',
                          borderRadius: '4px',
                          border: '1px solid #bfdbfe'
                        }}>
                          {currentYear}
                        </div>
                      </div>
                    )}
                    <div
                      className={styles.barColumn}
                      onMouseMove={(e) => {
                        const tooltip = e.currentTarget.querySelector(`.${styles.barTooltip}`) as HTMLElement
                        if (tooltip) {
                          const rect = e.currentTarget.getBoundingClientRect()
                          tooltip.style.left = `${rect.left + rect.width / 2}px`
                          tooltip.style.top = `${rect.top}px`
                        }
                      }}
                    >
                      <div className={styles.barTooltip}>
                        <div style={{ fontWeight: 700, marginBottom: '6px', fontSize: '15px' }}>{formatDate(day.date)}</div>
                        <div style={{ fontSize: '14px', marginBottom: '2px' }}><strong>Revenue:</strong> {formatCurrency(day.revenue)}</div>
                        <div style={{ fontSize: '14px' }}><strong>Units:</strong> {formatNumber(day.units)}</div>
                        {day.isSale && <div style={{ marginTop: '6px', color: '#10b981', fontWeight: 600 }}>🏷️ Sale Period</div>}
                      </div>
                      <div className={styles.barWrapper}>
                        <div
                          className={styles.bar}
                          style={{
                            height: `${Math.max((day.revenue / maxChartRevenue) * 100, 2)}%`,
                            backgroundColor: barColor
                          }}
                        />
                      </div>
                      {barNote(idx)}
                      <span className={styles.barLabel}>
                        {formatDate(day.date, false, true)}
                      </span>
                    </div>
                  </React.Fragment>
                )
              })}
            </div>
          ) : (
            <div className={styles.noChartData}>No time series data available</div>
          )}
        </div>
      </div>
    )
  }

  // Render region widget
  const renderRegionWidget = (widget: DashboardWidget) => {
    return (
      <div className={styles.chartCard}>
        <h3 className={styles.chartTitle}>{widget.title}</h3>
        <div className={styles.horizontalBarChart}>
          {regionData.length > 0 ? regionData.map((region, idx) => (
            <div key={idx} className={styles.horizontalBarRow}>
              <span className={styles.horizontalBarLabel}>{region.region}</span>
              <div className={styles.horizontalBarWrapper}>
                <div 
                  className={styles.horizontalBar}
                  style={{ width: `${(region.revenue / maxRegionRevenue) * 100}%` }}
                />
                <span className={styles.horizontalBarValue}>
                  {formatCurrency(region.revenue)} ({region.percentage.toFixed(1)}%)
                </span>
              </div>
            </div>
          )) : (
            <div className={styles.noChartData}>No regional data available</div>
          )}
        </div>
      </div>
    )
  }

  // Render table widget
  const renderTableWidget = (widget: DashboardWidget) => {
    return (
      <div className={styles.periodSection}>
        <div className={styles.sectionHeader}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h3 className={styles.sectionTitle}>{widget.title}</h3>
              <p className={styles.sectionSubtitle}>
                Compare sale periods vs regular price performance
                {committedVersion && (
                  <span className={styles.committedVersionInfo}>
                    {' '}| Using committed calendar: &quot;{committedVersion.name}&quot;
                  </span>
                )}
              </p>
            </div>
            {periodData.length > 0 && (
              <button className={styles.exportPeriodBtn} onClick={handleExportPeriodAnalysis}
                title="Export period analysis to Excel">
                📥 Export
              </button>
            )}
          </div>
        </div>
        {periodData.length > 0 ? (
          <div className={styles.periodTable}>
            <table>
              <thead>
                <tr>
                  <th>Period</th>
                  {committedVersion && <th>Sale Type</th>}
                  <th>Dates</th>
                  <th>Days</th>
                  <th>Total Revenue</th>
                  <th>Total Units</th>
                  <th>Avg Daily Revenue</th>
                  <th>Avg Daily Units</th>
                  {committedVersion && <th>Source</th>}
                </tr>
              </thead>
              <tbody>
                {periodData.map((period, idx) => (
                  <tr key={idx} className={period.isSale ? styles.salePeriodRow : ''}>
                    <td>
                      <span className={`${styles.periodBadge} ${period.isSale ? styles.saleBadge : styles.regularBadge}`}>
                        {period.isSale ? '🏷️ ' : ''}{period.name}
                      </span>
                    </td>
                    {committedVersion && (
                      <td>
                        {period.saleType ? (
                          <span className={styles.saleTypeBadge}>{period.saleType}</span>
                        ) : '-'}
                      </td>
                    )}
                    <td>{formatDate(period.startDate)} - {formatDate(period.endDate)}</td>
                    <td>{period.days}</td>
                    <td className={styles.revenueCell}>{formatCurrency(period.totalRevenue)}</td>
                    <td>{formatNumber(period.totalUnits)}</td>
                    <td className={styles.revenueCell}>{formatCurrency(period.avgDailyRevenue)}</td>
                    <td>{formatNumber(period.avgDailyUnits)}</td>
                    {committedVersion && (
                      <td>
                        <span className={`${styles.sourceBadge} ${
                          period.source === 'both' ? styles.sourceBoth :
                          period.source === 'committed' ? styles.sourceCommitted :
                          styles.sourcePriceDetected
                        }`}>
                          {period.source === 'both' ? 'Plan + Actual' :
                           period.source === 'committed' ? 'Plan Only' : 'Price Detected'}
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className={styles.periodPlaceholder}>
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
            <p>Period comparison requires data with sale price information</p>
          </div>
        )}
      </div>
    )
  }

  // Render top countries widget
  const renderCountriesWidget = (widget: DashboardWidget) => {
    const maxCountryRevenue = countryData.length > 0 ? countryData[0].revenue : 1

    return (
      <div className={styles.chartCard}>
        <h3 className={styles.chartTitle}>{widget.title}</h3>
        <div className={styles.horizontalBarChart}>
          {countryData.length > 0 ? countryData.map((country, idx) => (
            <div key={idx} className={styles.horizontalBarRow}>
              <span className={styles.horizontalBarLabel}>{country.country}</span>
              <div className={styles.horizontalBarWrapper}>
                <div
                  className={styles.horizontalBar}
                  style={{ width: `${(country.revenue / maxCountryRevenue) * 100}%` }}
                />
                <span className={styles.horizontalBarValue}>
                  {formatCurrency(country.revenue)} ({country.percentage.toFixed(1)}%)
                </span>
              </div>
            </div>
          )) : (
            <div className={styles.noChartData}>No country data available</div>
          )}
        </div>
      </div>
    )
  }

  // Render growth metrics widget
  const renderGrowthWidget = (widget: DashboardWidget) => {
    if (!growthData) {
      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div className={styles.noChartData}>Insufficient data for growth comparison</div>
        </div>
      )
    }

    const revenuePositive = growthData.revenueGrowth >= 0
    const unitsPositive = growthData.unitsGrowth >= 0

    return (
      <div className={styles.chartCard}>
        <h3 className={styles.chartTitle}>{widget.title}</h3>
        <div style={{ padding: '20px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
          <div>
            <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>Revenue Growth</div>
            <div style={{ fontSize: '24px', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ color: revenuePositive ? '#16a34a' : '#dc2626' }}>
                {revenuePositive ? '↑' : '↓'} {Math.abs(growthData.revenueGrowth).toFixed(1)}%
              </span>
            </div>
            <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '4px' }}>
              {formatCurrency(growthData.previousRevenue)} → {formatCurrency(growthData.currentRevenue)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>Units Growth</div>
            <div style={{ fontSize: '24px', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ color: unitsPositive ? '#16a34a' : '#dc2626' }}>
                {unitsPositive ? '↑' : '↓'} {Math.abs(growthData.unitsGrowth).toFixed(1)}%
              </span>
            </div>
            <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '4px' }}>
              {formatNumber(growthData.previousUnits)} → {formatNumber(growthData.currentUnits)}
            </div>
          </div>
        </div>
      </div>
    )
  }

  // Render average price widget
  const renderAvgPriceWidget = (widget: DashboardWidget) => {
    if (!avgPriceData.length) {
      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div className={styles.noChartData}>No data available</div>
        </div>
      )
    }

    const maxPrice = Math.max(...avgPriceData.map(d => d.avgPrice))
    const minPrice = Math.min(...avgPriceData.map(d => d.avgPrice))
    const avgPrice = avgPriceData.reduce((sum, d) => sum + d.avgPrice, 0) / avgPriceData.length

    return (
      <div className={styles.chartCard}>
        <h3 className={styles.chartTitle}>{widget.title}</h3>
        <div style={{ padding: '20px' }}>
          <div style={{ display: 'flex', gap: '30px', marginBottom: '20px' }}>
            <div>
              <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '4px' }}>Average</div>
              <div style={{ fontSize: '20px', fontWeight: '600' }}>{formatCurrency(avgPrice)}</div>
            </div>
            <div>
              <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '4px' }}>Min</div>
              <div style={{ fontSize: '20px', fontWeight: '600', color: '#16a34a' }}>{formatCurrency(minPrice)}</div>
            </div>
            <div>
              <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '4px' }}>Max</div>
              <div style={{ fontSize: '20px', fontWeight: '600', color: '#dc2626' }}>{formatCurrency(maxPrice)}</div>
            </div>
          </div>
          <div className={styles.lineChart} style={{ height: '120px' }}>
            <svg width="100%" height="100%" viewBox="0 0 500 120" preserveAspectRatio="none">
              <polyline
                fill="none"
                stroke="#3b82f6"
                strokeWidth="2"
                points={avgPriceData.map((d, i) => {
                  const x = (i / (avgPriceData.length - 1)) * 500
                  const y = 120 - ((d.avgPrice - minPrice) / (maxPrice - minPrice || 1)) * 110
                  return `${x},${y}`
                }).join(' ')}
              />
            </svg>
          </div>
        </div>
      </div>
    )
  }

  // Render heatmap widget - Calendar style
  // Shown instead of widgets that need daily rows when the range was summarised by month
  const renderNeedsDailyDetail = (widget: DashboardWidget) => (
    <div className={styles.chartCard}>
      <h3 className={styles.chartTitle}>{widget.title}</h3>
      <div className={styles.noChartData}>Needs daily detail. Choose a shorter range (about a year or less) to see this.</div>
    </div>
  )

  const renderHeatmapWidget = (widget: DashboardWidget) => {
    if (isSummarised) return renderNeedsDailyDetail(widget)
    if (!performanceData.length) {
      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div className={styles.noChartData}>No data available</div>
        </div>
      )
    }

    // Create date-based revenue map
    const dateMap = new Map<string, number>()
    performanceData.forEach(row => {
      const revenue = toNumber(row.net_steam_sales_usd)
      dateMap.set(row.date, (dateMap.get(row.date) || 0) + revenue)
    })

    // Get date range - last 16 weeks
    const dates = Array.from(dateMap.keys()).sort()
    const endDate = dates[dates.length - 1] ? new Date(dates[dates.length - 1] + 'T00:00:00Z') : new Date()
    const startDate = new Date(endDate)
    startDate.setDate(startDate.getDate() - (16 * 7)) // 16 weeks back

    // Generate calendar grid data
    const calendarData: { date: string; revenue: number; dayOfWeek: number }[] = []
    const maxRevenue = Math.max(...Array.from(dateMap.values()), 1)

    for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
      const dateStr = d.toISOString().split('T')[0]
      const revenue = dateMap.get(dateStr) || 0
      calendarData.push({
        date: dateStr,
        revenue,
        dayOfWeek: d.getDay()
      })
    }

    // Group into weeks
    const weeks: Array<Array<{ date: string; revenue: number; dayOfWeek: number }>> = []
    let currentWeek: Array<{ date: string; revenue: number; dayOfWeek: number }> = []

    calendarData.forEach((day, idx) => {
      if (idx === 0 && day.dayOfWeek !== 0) {
        // Fill empty days at start
        for (let i = 0; i < day.dayOfWeek; i++) {
          currentWeek.push({ date: '', revenue: 0, dayOfWeek: i })
        }
      }
      currentWeek.push(day)
      if (day.dayOfWeek === 6 || idx === calendarData.length - 1) {
        // Fill empty days at end
        while (currentWeek.length < 7) {
          currentWeek.push({ date: '', revenue: 0, dayOfWeek: currentWeek.length })
        }
        weeks.push(currentWeek)
        currentWeek = []
      }
    })

    const days = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

    return (
      <div className={styles.chartCard}>
        <h3 className={styles.chartTitle}>{widget.title}</h3>
        <div className={styles.heatmapContainer}>
          <div style={{ display: 'flex', gap: '4px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', paddingTop: '20px' }}>
              {days.map((day, idx) => (
                <div key={idx} className={styles.heatmapLabel}>{day}</div>
              ))}
            </div>
            <div className={styles.heatmapGrid}>
              {weeks.map((week, weekIdx) => (
                <div key={weekIdx} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {week.map((day, dayIdx) => {
                    if (!day.date) {
                      return <div key={dayIdx} className={styles.heatmapCell} style={{ backgroundColor: 'transparent' }} />
                    }
                    const intensity = day.revenue / maxRevenue
                    const color = intensity === 0 ? '#e2e8f0' :
                      intensity < 0.25 ? '#60a5fa' :
                      intensity < 0.5 ? '#3b82f6' :
                      intensity < 0.75 ? '#2563eb' : '#1e40af'

                    return (
                      <div
                        key={dayIdx}
                        className={styles.heatmapCell}
                        style={{ backgroundColor: color }}
                        title={`${day.date}\n${formatCurrency(day.revenue)}`}
                      />
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
          <div className={styles.heatmapLegend}>
            <span style={{ fontSize: '11px', color: '#64748b' }}>Less</span>
            {[0, 0.25, 0.5, 0.75, 1].map((intensity, idx) => {
              const color = intensity === 0 ? '#e2e8f0' :
                intensity < 0.25 ? '#60a5fa' :
                intensity < 0.5 ? '#3b82f6' :
                intensity < 0.75 ? '#2563eb' : '#1e40af'
              return <div key={idx} style={{ width: '12px', height: '12px', backgroundColor: color, borderRadius: '2px' }} />
            })}
            <span style={{ fontSize: '11px', color: '#64748b' }}>More</span>
          </div>
        </div>
      </div>
    )
  }

  // Render line chart for Period Growth
  const renderGrowthLineChart = (widget: DashboardWidget) => {
    if (!dailyData.length || !growthData) {
      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div className={styles.noChartData}>Insufficient data for growth visualization</div>
        </div>
      )
    }

    // Group daily data into 8-10 periods for cleaner visualization
    const numPeriods = Math.min(10, Math.max(7, Math.floor(dailyData.length / 3)))
    const periodSize = Math.ceil(dailyData.length / numPeriods)
    const periods = []

    for (let i = 0; i < dailyData.length; i += periodSize) {
      const slice = dailyData.slice(i, i + periodSize)
      const totalRevenue = slice.reduce((sum, d) => sum + toNumber(d.revenue), 0)
      const totalUnits = slice.reduce((sum, d) => sum + toNumber(d.units), 0)
      periods.push({
        date: slice[Math.floor(slice.length / 2)].date,
        revenue: totalRevenue,
        units: totalUnits
      })
    }

    const maxRevenue = Math.max(...periods.map(p => p.revenue))
    const maxUnits = Math.max(...periods.map(p => p.units))
    const width = 500
    const height = 180
    // B16: extra right padding to prevent clipping of last data point
    const padding = { top: 20, right: 60, bottom: 30, left: 40 }
    const chartWidth = width - padding.left - padding.right
    const chartHeight = height - padding.top - padding.bottom

    const revenuePositive = growthData.revenueGrowth >= 0
    const unitsPositive = growthData.unitsGrowth >= 0

    return (
      <div className={styles.chartCard}>
        <h3 className={styles.chartTitle}>{widget.title}</h3>
        <div style={{ padding: '12px' }}>
          {/* Growth Summary */}
          <div style={{ display: 'flex', gap: '24px', marginBottom: '16px', fontSize: '13px' }}>
            <div>
              <span style={{ color: '#64748b', marginRight: '8px' }}>Revenue:</span>
              <span style={{ color: revenuePositive ? '#16a34a' : '#dc2626', fontWeight: '600' }}>
                {revenuePositive ? '↑' : '↓'} {Math.abs(growthData.revenueGrowth).toFixed(1)}%
              </span>
            </div>
            <div>
              <span style={{ color: '#64748b', marginRight: '8px' }}>Units:</span>
              <span style={{ color: unitsPositive ? '#16a34a' : '#dc2626', fontWeight: '600' }}>
                {unitsPositive ? '↑' : '↓'} {Math.abs(growthData.unitsGrowth).toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Line Chart */}
          <div className={styles.lineChart}>
            <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
              {/* Grid lines */}
              {[0, 0.25, 0.5, 0.75, 1].map((fraction, i) => {
                const y = padding.top + chartHeight - fraction * chartHeight
                return (
                  <line
                    key={i}
                    x1={padding.left}
                    y1={y}
                    x2={width - padding.right}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeWidth="1"
                  />
                )
              })}

              {/* Revenue line */}
              <polyline
                fill="none"
                stroke="#3b82f6"
                strokeWidth="2.5"
                points={periods.map((p, i) => {
                  const x = padding.left + (i / (periods.length - 1)) * chartWidth
                  const y = padding.top + chartHeight - (p.revenue / maxRevenue) * chartHeight
                  return `${x},${y}`
                }).join(' ')}
              />

              {/* Revenue points */}
              {periods.map((p, i) => {
                const x = padding.left + (i / (periods.length - 1)) * chartWidth
                const y = padding.top + chartHeight - (p.revenue / maxRevenue) * chartHeight
                return (
                  <circle key={`rev-${i}`} cx={x} cy={y} r="3" fill="#3b82f6">
                    <title>{`${new Date(p.date).toLocaleDateString()}: ${formatCurrency(p.revenue)}`}</title>
                  </circle>
                )
              })}

              {/* Units line */}
              <polyline
                fill="none"
                stroke="#10b981"
                strokeWidth="2.5"
                points={periods.map((p, i) => {
                  const x = padding.left + (i / (periods.length - 1)) * chartWidth
                  const y = padding.top + chartHeight - (p.units / maxUnits) * chartHeight
                  return `${x},${y}`
                }).join(' ')}
              />

              {/* Units points */}
              {periods.map((p, i) => {
                const x = padding.left + (i / (periods.length - 1)) * chartWidth
                const y = padding.top + chartHeight - (p.units / maxUnits) * chartHeight
                return (
                  <circle key={`units-${i}`} cx={x} cy={y} r="3" fill="#10b981">
                    <title>{`${new Date(p.date).toLocaleDateString()}: ${formatNumber(p.units)} units`}</title>
                  </circle>
                )
              })}

              {/* Legend */}
              <g transform={`translate(${padding.left}, ${height - 10})`}>
                <line x1="0" y1="0" x2="20" y2="0" stroke="#3b82f6" strokeWidth="2.5" />
                <text x="25" y="4" fontSize="11" fill="#64748b">Revenue</text>
                <line x1="100" y1="0" x2="120" y2="0" stroke="#10b981" strokeWidth="2.5" />
                <text x="125" y="4" fontSize="11" fill="#64748b">Units</text>
              </g>
            </svg>
          </div>
        </div>
      </div>
    )
  }

  // Revenue by product as a pie or donut. Products can be switched off in the legend;
  // percentages are worked out over the ones left on.
  const renderProductPie = (widget: DashboardWidget, isDonut: boolean) => {
    if (productRevenueData.length === 0) {
      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div className={styles.noChartData}>No product revenue data available</div>
        </div>
      )
    }

    const pieColors = [
      '#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b',
      '#10b981', '#06b6d4', '#6366f1', '#f43f5e',
      '#14b8a6', '#a855f7', '#f97316', '#22c55e'
    ]

    const hidden = pieHidden[widget.id] ?? new Set<string>()
    const setHidden = (next: Set<string>) => {
      setHoveredPieSlice(null)
      setPieHidden(prev => ({ ...prev, [widget.id]: next }))
    }
    // Colours follow the full list, so a product keeps its colour when others are switched off
    const pieProducts = productRevenueData.map((p, i) => ({ ...p, color: pieColors[i % pieColors.length] }))
    const selected = pieProducts.filter(p => !hidden.has(p.name))
    // A product with negative revenue (refunds) has no slice
    const totalValue = selected.reduce((sum, s) => sum + Math.max(s.value, 0), 0)
    const shareOf = (value: number) => totalValue > 0 ? (Math.max(value, 0) / totalValue) * 100 : 0

    const centerX = 200
    const centerY = 200
    const outerRadius = 140
    const innerRadius = isDonut ? 80 : 0
    const polarToCartesian = (r: number, angle: number) => {
      const rad = (angle - 90) * Math.PI / 180
      return { x: centerX + r * Math.cos(rad), y: centerY + r * Math.sin(rad) }
    }

    let currentAngle = 0
    const hovered = hoveredPieSlice?.widgetId === widget.id
      ? selected.find(p => p.name === hoveredPieSlice.name)
      : undefined

    return (
      <div className={styles.chartCard}>
        <div className={styles.pieHeader}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          {pieProducts.length > 1 && (
            <div className={styles.pieActions}>
              <button type="button" onClick={() => setHidden(new Set())} disabled={selected.length === pieProducts.length}>Select all</button>
              <button type="button" onClick={() => setHidden(new Set(pieProducts.map(p => p.name)))} disabled={selected.length === 0}>Clear</button>
            </div>
          )}
        </div>
        <div className={styles.pieBody}>
          <div className={styles.pieChart}>
            {totalValue > 0 ? (
              <svg viewBox="0 0 400 400" style={{ width: '100%', height: '100%' }}>
                {selected.filter(p => p.value > 0).map(segment => {
                  const sliceAngle = (shareOf(segment.value) / 100) * 360
                  const startAngle = currentAngle
                  const endAngle = startAngle + sliceAngle
                  currentAngle = endAngle
                  const hover = {
                    className: styles.pieSlice,
                    onMouseEnter: () => setHoveredPieSlice({ widgetId: widget.id, name: segment.name }),
                    onMouseLeave: () => setHoveredPieSlice(null),
                  }

                  // An SVG arc that starts and ends on the same point draws nothing
                  if (sliceAngle >= 359.99) {
                    return isDonut
                      ? <circle key={segment.name} cx={centerX} cy={centerY} r={(outerRadius + innerRadius) / 2} fill="none" stroke={segment.color} strokeWidth={outerRadius - innerRadius} {...hover} />
                      : <circle key={segment.name} cx={centerX} cy={centerY} r={outerRadius} fill={segment.color} {...hover} />
                  }

                  const largeArc = sliceAngle > 180 ? '1' : '0'
                  const outerStart = polarToCartesian(outerRadius, endAngle)
                  const outerEnd = polarToCartesian(outerRadius, startAngle)
                  let path: string
                  if (isDonut) {
                    const innerStart = polarToCartesian(innerRadius, startAngle)
                    const innerEnd = polarToCartesian(innerRadius, endAngle)
                    path = `M ${outerStart.x} ${outerStart.y} A ${outerRadius} ${outerRadius} 0 ${largeArc} 0 ${outerEnd.x} ${outerEnd.y} L ${innerStart.x} ${innerStart.y} A ${innerRadius} ${innerRadius} 0 ${largeArc} 1 ${innerEnd.x} ${innerEnd.y} Z`
                  } else {
                    path = `M ${centerX} ${centerY} L ${outerStart.x} ${outerStart.y} A ${outerRadius} ${outerRadius} 0 ${largeArc} 0 ${outerEnd.x} ${outerEnd.y} Z`
                  }
                  return <path key={segment.name} d={path} fill={segment.color} {...hover} />
                })}
                {isDonut && (
                  <text x={centerX} y={centerY} textAnchor="middle" dominantBaseline="central" fontSize="18" fontWeight="700" fill="#1e293b">
                    {formatCurrency(totalValue)}
                  </text>
                )}
              </svg>
            ) : (
              <div className={styles.pieEmpty}>
                {selected.length === 0 ? 'No products selected. Tick a product to show it.' : 'No revenue for the selected products.'}
              </div>
            )}

            {hovered && (
              <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', backgroundColor: 'white', padding: '12px 16px', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.15)', border: '1px solid #e2e8f0', pointerEvents: 'none', zIndex: 10 }}>
                <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '4px', fontWeight: '500' }}>{hovered.name}</div>
                <div style={{ fontSize: '20px', fontWeight: '700', color: '#1e293b' }}>{formatCurrency(hovered.value)}</div>
                <div style={{ fontSize: '12px', color: '#64748b' }}>{shareOf(hovered.value).toFixed(1)}%</div>
              </div>
            )}
          </div>

          <div className={styles.pieLegend}>
            {pieProducts.length > 1 && (
              <div className={styles.pieLegendHint}>{selected.length} of {pieProducts.length} products shown</div>
            )}
            {pieProducts.map(p => {
              const isOn = !hidden.has(p.name)
              return (
                <label key={p.name} className={`${styles.pieLegendItem} ${isOn ? '' : styles.pieLegendItemOff}`} title={p.name}>
                  <input
                    type="checkbox"
                    checked={isOn}
                    style={{ accentColor: p.color }}
                    onChange={() => {
                      const next = new Set(hidden)
                      if (isOn) next.add(p.name)
                      else next.delete(p.name)
                      setHidden(next)
                    }}
                  />
                  <span className={styles.pieLegendText}>
                    <span className={styles.pieLegendName}>{p.name}</span>
                    <span className={styles.pieLegendValue}>
                      {formatCurrency(p.value)}{isOn ? ` (${shareOf(p.value).toFixed(1)}%)` : ''}
                    </span>
                  </span>
                </label>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  // Render Revenue by Country - Horizontal bar chart
  const renderWorldMapWidget = (widget: DashboardWidget) => {
    if (countryRevenueData.length === 0) {
      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div className={styles.noChartData}>No country data available</div>
        </div>
      )
    }

    const maxRevenue = countryRevenueData[0]?.value || 1

    return (
      <div className={styles.chartCard}>
        <h3 className={styles.chartTitle}>{widget.title}</h3>
        <div style={{ padding: '16px', maxHeight: '260px', overflowY: 'auto' }}>
          {countryRevenueData.map((country, i) => {
            const percentage = (country.value / maxRevenue) * 100
            return (
              <div key={i} style={{ marginBottom: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px', fontSize: '12px' }}>
                  <span style={{ fontWeight: '600', color: '#1e293b' }}>{country.name}</span>
                  <span style={{ fontWeight: '600', color: '#64748b' }}>{formatCurrency(country.value)}</span>
                </div>
                <div style={{ width: '100%', height: '24px', backgroundColor: '#f1f5f9', borderRadius: '4px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${percentage}%`,
                      height: '100%',
                      backgroundColor: i === 0 ? '#3b82f6' : '#60a5fa',
                      transition: 'width 0.3s ease'
                    }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  // Render Sale Performance Analysis - Comparison card
  const renderSalePerformanceChart = (widget: DashboardWidget) => {
    if (isSummarised) return renderNeedsDailyDetail(widget)
    const { saleData, regularData } = salePerformanceData

    if (!saleData || !regularData) {
      return (
        <div className={styles.chartCard}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          <div className={styles.noChartData}>No performance data available</div>
        </div>
      )
    }

    const saleAvgRev = saleData.days > 0 ? saleData.revenue / saleData.days : 0
    const regularAvgRev = regularData.days > 0 ? regularData.revenue / regularData.days : 0
    // Without both sale days and regular price days there is nothing to compare;
    // showing a number would read as sales collapsing (-100%) or not moving (0%)
    const uplift = saleData.days > 0 && regularAvgRev > 0 ? ((saleAvgRev - regularAvgRev) / regularAvgRev) * 100 : null
    const upliftColor = uplift === null ? '#64748b' : uplift >= 0 ? '#16a34a' : '#dc2626'

    // Sale periods available for comparison picker
    const salePeriods = periodData.filter(p => p.isSale)

    // Determine which periods are active in the comparison view
    // Default: first time the picker is shown, all sale periods are selected (up to 5)
    const effectiveSelected: Set<string> = selectedComparisonPeriods.size > 0
      ? selectedComparisonPeriods
      : new Set(salePeriods.slice(0, 5).map(p => p.startDate))

    const comparisonPeriods = salePeriods.filter(p => effectiveSelected.has(p.startDate))

    // Palette for comparison bars
    const PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6']

    const togglePeriod = (startDate: string) => {
      setSelectedComparisonPeriods(prev => {
        const next = new Set(prev.size === 0 ? salePeriods.slice(0, 5).map(p => p.startDate) : prev)
        if (next.has(startDate)) {
          if (next.size > 1) next.delete(startDate) // keep at least 1
        } else {
          if (next.size < 5) next.add(startDate)
        }
        return next
      })
    }

    const maxAvgRev = Math.max(...comparisonPeriods.map(p => p.avgDailyRevenue), regularAvgRev, 1)

    return (
      <div className={styles.chartCard}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 20px' }}>
          <h3 className={styles.chartTitle}>{widget.title}</h3>
          {periodData.length > 0 && (
            <button className={styles.exportPeriodBtn} onClick={handleExportPeriodAnalysis}
              title="Export period analysis to Excel">
              📥 Export
            </button>
          )}
        </div>

        {/* Sale picker — only shown when there are multiple sale periods */}
        {salePeriods.length > 1 && (
          <div style={{ padding: '0 20px 12px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, marginRight: '4px' }}>Compare:</span>
            {salePeriods.map((p, i) => {
              const isOn = effectiveSelected.has(p.startDate)
              const color = PALETTE[salePeriods.indexOf(p) % PALETTE.length]
              return (
                <button
                  key={p.startDate}
                  onClick={() => togglePeriod(p.startDate)}
                  title={`${formatDate(p.startDate)} – ${formatDate(p.endDate)} · ${p.days} days`}
                  style={{
                    padding: '3px 10px',
                    borderRadius: '20px',
                    border: `1px solid ${isOn ? color : '#e2e8f0'}`,
                    background: isOn ? color : '#f8fafc',
                    color: isOn ? '#fff' : '#64748b',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    transition: 'all 0.15s',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {p.name}
                </button>
              )
            })}
            {salePeriods.length > 5 && (
              <span style={{ fontSize: '10px', color: '#94a3b8' }}>max 5</span>
            )}
          </div>
        )}

        <div style={{ padding: '0 20px 20px' }}>
          {/* Side-by-side comparison bars for selected sale periods + regular baseline */}
          {comparisonPeriods.length >= 2 ? (
            <div>
              {/* Horizontal bar chart: avg daily revenue per period */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {/* Regular baseline row */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{ width: '130px', fontSize: '11px', color: '#64748b', fontWeight: 500, textAlign: 'right', flexShrink: 0 }}>
                    Regular Price
                  </div>
                  <div style={{ flex: 1, height: '28px', backgroundColor: '#f1f5f9', borderRadius: '4px', overflow: 'hidden', position: 'relative' }}>
                    <div style={{
                      height: '100%',
                      width: `${(regularAvgRev / maxAvgRev) * 100}%`,
                      backgroundColor: '#94a3b8',
                      borderRadius: '4px',
                      minWidth: regularAvgRev > 0 ? '3px' : 0,
                    }} />
                  </div>
                  <div style={{ width: '90px', fontSize: '12px', fontWeight: 700, color: '#475569', flexShrink: 0 }}>
                    {formatCurrency(regularAvgRev)}/d
                  </div>
                </div>
                {/* Sale period rows */}
                {comparisonPeriods.map((p, i) => {
                  const color = PALETTE[salePeriods.indexOf(p) % PALETTE.length]
                  const pct = maxAvgRev > 0 ? (p.avgDailyRevenue / maxAvgRev) * 100 : 0
                  const upliftVsReg = regularAvgRev > 0 ? ((p.avgDailyRevenue - regularAvgRev) / regularAvgRev) * 100 : null
                  return (
                    <div key={p.startDate} style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{ width: '130px', fontSize: '11px', color, fontWeight: 600, textAlign: 'right', flexShrink: 0 }}>
                        {p.name}
                      </div>
                      <div style={{ flex: 1, height: '28px', backgroundColor: '#f1f5f9', borderRadius: '4px', overflow: 'hidden', position: 'relative' }}>
                        <div style={{
                          height: '100%',
                          width: `${pct}%`,
                          backgroundColor: color,
                          borderRadius: '4px',
                          opacity: 0.85,
                          minWidth: p.avgDailyRevenue > 0 ? '3px' : 0,
                        }} />
                      </div>
                      <div style={{ width: '90px', fontSize: '12px', fontWeight: 700, color, flexShrink: 0 }}>
                        {formatCurrency(p.avgDailyRevenue)}/d
                      </div>
                      <div style={{
                        width: '54px',
                        fontSize: '11px',
                        fontWeight: 700,
                        color: upliftVsReg === null ? '#64748b' : upliftVsReg >= 0 ? '#16a34a' : '#dc2626',
                        flexShrink: 0,
                      }}>
                        {upliftVsReg === null ? 'n/a' : `${upliftVsReg >= 0 ? '+' : ''}${upliftVsReg.toFixed(0)}%`}
                      </div>
                    </div>
                  )
                })}
              </div>
              {/* Summary stats row below */}
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(comparisonPeriods.length, 5)}, 1fr)`, gap: '10px', marginTop: '20px' }}>
                {comparisonPeriods.map((p, i) => {
                  const color = PALETTE[salePeriods.indexOf(p) % PALETTE.length]
                  return (
                    <div key={p.startDate} style={{ padding: '12px', borderRadius: '8px', border: `1px solid ${color}30`, backgroundColor: `${color}08` }}>
                      <div style={{ fontSize: '10px', color, fontWeight: 700, marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{p.name}</div>
                      <div style={{ fontSize: '18px', fontWeight: 700, color: '#1e293b', marginBottom: '2px' }}>{formatCurrency(p.totalRevenue)}</div>
                      <div style={{ fontSize: '10px', color: '#64748b' }}>{formatNumber(p.totalUnits)} units · {p.days}d</div>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            /* Single sale selected or no picker — show original aggregate view */
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '16px' }}>
              {/* Sale Periods Card */}
              <div style={{ padding: '16px', backgroundColor: '#eff6ff', borderRadius: '8px', border: '1px solid #bfdbfe' }}>
                <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px', fontWeight: '500' }}>Sale Periods</div>
                <div style={{ fontSize: '24px', fontWeight: '700', color: '#1e293b', marginBottom: '4px' }}>
                  {formatCurrency(saleData.revenue)}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b' }}>
                  {formatNumber(saleData.units)} units · {saleData.days} days
                </div>
                <div style={{ fontSize: '11px', color: '#3b82f6', fontWeight: '600', marginTop: '8px' }}>
                  {formatCurrency(saleAvgRev)}/day
                </div>
              </div>

              {/* Regular Periods Card */}
              <div style={{ padding: '16px', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px', fontWeight: '500' }}>Regular Price</div>
                <div style={{ fontSize: '24px', fontWeight: '700', color: '#1e293b', marginBottom: '4px' }}>
                  {formatCurrency(regularData.revenue)}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b' }}>
                  {formatNumber(regularData.units)} units · {regularData.days} days
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '600', marginTop: '8px' }}>
                  {formatCurrency(regularAvgRev)}/day
                </div>
              </div>

              {/* Uplift Card */}
              <div style={{ padding: '16px', backgroundColor: uplift === null ? '#f8fafc' : uplift >= 0 ? '#f0fdf4' : '#fef2f2', borderRadius: '8px', border: `1px solid ${uplift === null ? '#e2e8f0' : uplift >= 0 ? '#bbf7d0' : '#fecaca'}` }}>
                <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px', fontWeight: '500' }}>Sale Uplift</div>
                <div style={{ fontSize: '32px', fontWeight: '700', color: upliftColor, marginBottom: '4px' }}>
                  {uplift === null ? 'n/a' : `${uplift >= 0 ? '+' : ''}${uplift.toFixed(0)}%`}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b' }}>
                  {uplift !== null ? 'vs regular pricing' : saleData.days === 0 ? 'No sale days in this period' : 'No regular price sales to compare with'}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    )
  }

  // Proposition revenue trend — weekly revenue per top-5 product using already-loaded performanceData
  const multiGameTrends = useMemo(() => {
    if (propositionRows.length <= 1 || selectedProduct !== 'all') return []
    const TREND_PALETTE = ['#b8232f', '#2563eb', '#059669', '#d97706', '#7c3aed']
    if (isSummarised) return []
    const topProds = [...propositionRows].sort((a, b) => b.net_revenue - a.net_revenue).slice(0, 5)
    const topProdNames = new Set(topProds.map(p => p.product_name))

    const weekRevMap: Record<string, Record<string, number>> = {}
    for (const row of performanceData) {
      if (!topProdNames.has(row.product_name)) continue
      const d = new Date(row.date)
      d.setDate(d.getDate() - d.getDay())
      const wk = d.toISOString().split('T')[0]
      if (!weekRevMap[row.product_name]) weekRevMap[row.product_name] = {}
      weekRevMap[row.product_name][wk] = (weekRevMap[row.product_name][wk] || 0) + toNumber(row.net_steam_sales_usd)
    }

    const weekSet = new Set(Object.values(weekRevMap).flatMap(m => Object.keys(m)))
    const allWeeks = Array.from(weekSet).sort()
    if (allWeeks.length < 2) return []

    return topProds.map((prod, i) => ({
      name: prod.product_name,
      color: TREND_PALETTE[i % TREND_PALETTE.length],
      data: allWeeks.map(wk => weekRevMap[prod.product_name]?.[wk] || 0),
      weeks: allWeeks,
    }))
  }, [propositionRows, performanceData, selectedProduct, isSummarised])

  // Render wishlist & bundles widget
  // Compute wishlist stats from filtered data
  const wlTotalAdds = wishlistData.reduce((s, r) => s + r.additions, 0)
  const wlTotalDels = wishlistData.reduce((s, r) => s + r.deletions, 0)
  const wlTotalPurchases = wishlistData.reduce((s, r) => s + r.purchases, 0)
  const wlTotalGifts = wishlistData.reduce((s, r) => s + r.gifts, 0)
  const wlGameNames = new Set(wishlistData.map(r => r.game))
  const wlHasData = wishlistData.length > 0
  const blHasData = bundleData.length > 0
  const blBundleNames = new Set(bundleData.map(r => r.bundleName))
  const blTotalRevenue = bundleData.reduce((s, r) => s + r.netRevenue, 0)
  const blTotalUnits = bundleData.reduce((s, r) => s + r.netUnits, 0)

  const renderWishlistWidget = () => {
    if (!wlHasData && !blHasData) return null

    // Chart data — aggregate by date across filtered games
    const dateMap = new Map<string, {adds: number; dels: number; purch: number; gifts: number}>()
    for (const r of wishlistData) {
      const existing = dateMap.get(r.date) || { adds: 0, dels: 0, purch: 0, gifts: 0 }
      existing.adds += r.additions
      existing.dels += r.deletions
      existing.purch += r.purchases
      existing.gifts += r.gifts
      dateMap.set(r.date, existing)
    }
    const chartData = Array.from(dateMap.entries()).sort((a, b) => a[0].localeCompare(b[0]))
    const maxVal = Math.max(...chartData.map(([, d]) => Math.max(d.adds, d.dels, d.purch)), 1)
    const niceMax = Math.ceil(maxVal / 100) * 100

    const cW = 700
    const cH = 200
    const cPad = { top: 12, right: 12, bottom: 28, left: 50 }
    const plotW = cW - cPad.left - cPad.right
    const plotH = cH - cPad.top - cPad.bottom
    const xStep = chartData.length > 1 ? plotW / (chartData.length - 1) : plotW
    const yScale = (v: number) => cPad.top + plotH - (v / niceMax) * plotH

    const makeLine = (getter: (d: {adds: number; dels: number; purch: number; gifts: number}) => number) =>
      chartData.map(([, d], i) => `${i === 0 ? 'M' : 'L'}${cPad.left + i * xStep},${yScale(getter(d))}`).join(' ')

    const fmt = (n: number) => n >= 1000 ? `${(n/1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n)
    const fmtFull = (n: number) => n.toLocaleString('en-US')

    // Per-game breakdown for table
    const gameStats = Array.from(wlGameNames).map(name => {
      const rows = wishlistData.filter(r => r.game === name)
      return {
        name,
        adds: rows.reduce((s, r) => s + r.additions, 0),
        dels: rows.reduce((s, r) => s + r.deletions, 0),
        purch: rows.reduce((s, r) => s + r.purchases, 0),
        gifts: rows.reduce((s, r) => s + r.gifts, 0),
        days: rows.length,
      }
    }).sort((a, b) => b.adds - a.adds)

    return (
      <div>
        {/* Stats row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '12px', marginBottom: '20px' }}>
          <div style={{ padding: '12px 16px', backgroundColor: '#f0fdf4', borderRadius: '10px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginBottom: '4px' }}>Additions</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: '#16a34a' }}>+{fmtFull(wlTotalAdds)}</div>
          </div>
          <div style={{ padding: '12px 16px', backgroundColor: '#fef2f2', borderRadius: '10px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginBottom: '4px' }}>Deletions</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: '#dc2626' }}>-{fmtFull(wlTotalDels)}</div>
          </div>
          <div style={{ padding: '12px 16px', backgroundColor: '#eff6ff', borderRadius: '10px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginBottom: '4px' }}>Purchases</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: '#2563eb' }}>{fmtFull(wlTotalPurchases)}</div>
          </div>
          <div style={{ padding: '12px 16px', backgroundColor: '#faf5ff', borderRadius: '10px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginBottom: '4px' }}>Gifts</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: '#7c3aed' }}>{fmtFull(wlTotalGifts)}</div>
          </div>
          <div style={{ padding: '12px 16px', backgroundColor: wlTotalAdds - wlTotalDels >= 0 ? '#f0fdf4' : '#fef2f2', borderRadius: '10px' }}>
            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginBottom: '4px' }}>Net Change</div>
            <div style={{ fontSize: '24px', fontWeight: 700, color: wlTotalAdds - wlTotalDels >= 0 ? '#16a34a' : '#dc2626' }}>
              {wlTotalAdds - wlTotalDels >= 0 ? '+' : ''}{fmtFull(wlTotalAdds - wlTotalDels)}
            </div>
          </div>
        </div>

        {/* Chart */}
        {chartData.length >= 2 && (
          <div style={{ marginBottom: '20px' }}>
            <svg viewBox={`0 0 ${cW} ${cH}`} width="100%" style={{ maxHeight: '220px' }}>
              {[0, 0.25, 0.5, 0.75, 1].map((pct, i) => {
                const y = cPad.top + plotH * (1 - pct)
                return <line key={i} x1={cPad.left} y1={y} x2={cW - cPad.right} y2={y} stroke="#f1f5f9" strokeWidth={1} />
              })}
              {[0, 0.25, 0.5, 0.75, 1].map((pct, i) => {
                const v = Math.round(niceMax * pct)
                const y = cPad.top + plotH * (1 - pct)
                return <text key={i} x={cPad.left - 6} y={y + 3} textAnchor="end" fontSize={10} fill="#94a3b8">{fmt(v)}</text>
              })}
              <path d={`${makeLine(d => d.adds)} L${cPad.left + (chartData.length - 1) * xStep},${cPad.top + plotH} L${cPad.left},${cPad.top + plotH} Z`} fill="#16a34a" opacity={0.06} />
              <path d={makeLine(d => d.adds)} fill="none" stroke="#16a34a" strokeWidth={2} />
              <path d={makeLine(d => d.dels)} fill="none" stroke="#dc2626" strokeWidth={1.5} strokeDasharray="4 2" />
              <path d={makeLine(d => d.purch)} fill="none" stroke="#2563eb" strokeWidth={2} />
              <AnnotationMarkers annotations={chartNotes.annotations} top={cPad.top} bottom={cPad.top + plotH} size={4}
                x={evenlySpacedX(chartData.map(([date]) => date), cPad.left, xStep, lastSpanDays(chartData.map(([date]) => date)))} />
              {chartData.filter((_, i) => i % Math.max(1, Math.floor(chartData.length / 8)) === 0 || i === chartData.length - 1).map(([date], idx) => {
                const origIdx = chartData.findIndex(([d]) => d === date)
                const x = cPad.left + origIdx * xStep
                const d = new Date(date + 'T00:00:00')
                return <text key={idx} x={x} y={cH - 6} textAnchor="middle" fontSize={9} fill="#94a3b8">{d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</text>
              })}
            </svg>
            <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', marginTop: '4px' }}>
              <span style={{ fontSize: '11px', color: '#64748b' }}><span style={{ display: 'inline-block', width: 12, height: 2, backgroundColor: '#16a34a', borderRadius: 1, marginRight: 4, verticalAlign: 'middle' }}></span>Additions</span>
              <span style={{ fontSize: '11px', color: '#64748b' }}><span style={{ display: 'inline-block', width: 12, height: 2, backgroundColor: '#dc2626', borderRadius: 1, marginRight: 4, verticalAlign: 'middle', borderTop: '1px dashed #dc2626' }}></span>Deletions</span>
              <span style={{ fontSize: '11px', color: '#64748b' }}><span style={{ display: 'inline-block', width: 12, height: 2, backgroundColor: '#2563eb', borderRadius: 1, marginRight: 4, verticalAlign: 'middle' }}></span>Purchases</span>
            </div>
          </div>
        )}

        {/* Per-game breakdown table */}
        {gameStats.length > 1 && (
          <div style={{ marginBottom: blHasData ? '20px' : '0' }}>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#475569', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Per-Game Breakdown</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ textAlign: 'left', padding: '6px 8px', color: '#64748b', fontWeight: 500, fontSize: '11px' }}>Game</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', color: '#64748b', fontWeight: 500, fontSize: '11px' }}>Additions</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', color: '#64748b', fontWeight: 500, fontSize: '11px' }}>Deletions</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', color: '#64748b', fontWeight: 500, fontSize: '11px' }}>Purchases</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', color: '#64748b', fontWeight: 500, fontSize: '11px' }}>Gifts</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', color: '#64748b', fontWeight: 500, fontSize: '11px' }}>Net</th>
                  <th style={{ textAlign: 'right', padding: '6px 8px', color: '#64748b', fontWeight: 500, fontSize: '11px' }}>Days</th>
                </tr>
              </thead>
              <tbody>
                {gameStats.map(g => (
                  <tr key={g.name} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '6px 8px', fontWeight: 500, color: '#1e293b' }}>{g.name}</td>
                    <td style={{ textAlign: 'right', padding: '6px 8px', color: '#16a34a' }}>+{fmtFull(g.adds)}</td>
                    <td style={{ textAlign: 'right', padding: '6px 8px', color: '#dc2626' }}>-{fmtFull(g.dels)}</td>
                    <td style={{ textAlign: 'right', padding: '6px 8px', color: '#2563eb' }}>{fmtFull(g.purch)}</td>
                    <td style={{ textAlign: 'right', padding: '6px 8px', color: '#7c3aed' }}>{fmtFull(g.gifts)}</td>
                    <td style={{ textAlign: 'right', padding: '6px 8px', fontWeight: 600, color: g.adds - g.dels >= 0 ? '#16a34a' : '#dc2626' }}>
                      {g.adds - g.dels >= 0 ? '+' : ''}{fmtFull(g.adds - g.dels)}
                    </td>
                    <td style={{ textAlign: 'right', padding: '6px 8px', color: '#64748b' }}>{g.days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Bundle section */}
        {blHasData && (
          <div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#475569', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Bundle Performance</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
              <div style={{ padding: '12px 16px', backgroundColor: '#faf5ff', borderRadius: '10px' }}>
                <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginBottom: '4px' }}>Active Bundles</div>
                <div style={{ fontSize: '24px', fontWeight: 700, color: '#7c3aed' }}>{blBundleNames.size}</div>
              </div>
              <div style={{ padding: '12px 16px', backgroundColor: '#f8fafc', borderRadius: '10px' }}>
                <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginBottom: '4px' }}>Net Units</div>
                <div style={{ fontSize: '24px', fontWeight: 700, color: '#1e293b' }}>{fmtFull(blTotalUnits)}</div>
              </div>
              <div style={{ padding: '12px 16px', backgroundColor: '#f0fdf4', borderRadius: '10px' }}>
                <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginBottom: '4px' }}>Net Revenue</div>
                <div style={{ fontSize: '24px', fontWeight: 700, color: '#16a34a' }}>${blTotalRevenue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // Open bundle import modal — fetch games on demand
  const openBundleImport = async () => {
    if (bundleImportGames.length === 0) {
      const { data } = await supabase.from('games').select('id, name, client_id').order('name')
      if (data) setBundleImportGames(data as {id: string; name: string; client_id: string}[])
    }
    setBundleImportGameId('')
    setBundleImportFile(null)
    setBundleImportError(null)
    setShowBundleImportModal(true)
  }

  const handleBundleImport = async () => {
    if (!bundleImportGameId || !bundleImportFile) {
      setBundleImportError('Please select a game and a CSV file.')
      return
    }
    const game = bundleImportGames.find(g => g.id === bundleImportGameId)
    if (!game) return
    setBundleImporting(true)
    setBundleImportError(null)
    try {
      const fd = new FormData()
      fd.append('file', bundleImportFile)
      fd.append('game_id', game.id)
      fd.append('client_id', game.client_id)
      const res = await fetch('/api/steam-bundles', { method: 'POST', body: fd })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Import failed')
      setShowBundleImportModal(false)
      // Refresh bundle data
      setBundleData([])
      const { data: blRes } = await supabase
        .from('steam_bundles')
        .select('bundle_name, game_id, date, net_units, net_revenue_usd, game:games(name, client_id)')
        .order('date', { ascending: true })
        .limit(1000)
      if (blRes) {
        setBundleData(blRes.map(r => {
          const gameObj = (r as Record<string, unknown>).game as { name: string } | null
          return {
            bundleName: r.bundle_name as string,
            gameId: r.game_id as string,
            game: gameObj?.name || 'Unknown',
            date: r.date as string,
            netUnits: Number(r.net_units) || 0,
            netRevenue: Number(r.net_revenue_usd) || 0,
          }
        }))
      }
    } catch (err) {
      setBundleImportError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setBundleImporting(false)
    }
  }

  // Render widget based on type
  const renderWidget = (widget: DashboardWidget) => {
    switch (widget.type) {
      case 'stat': return renderStatWidget(widget)
      case 'chart': return renderChartWidget(widget)
      case 'region': return renderRegionWidget(widget)
      case 'countries': return renderCountriesWidget(widget)
      case 'growth': return renderGrowthWidget(widget)
      case 'growth-line': return renderGrowthLineChart(widget)
      case 'avg-price': return renderAvgPriceWidget(widget)
      case 'pie': return renderProductPie(widget, false)
      case 'world-map': return renderWorldMapWidget(widget)
      case 'heatmap': return renderHeatmapWidget(widget)
      case 'table': return renderTableWidget(widget)
      case 'sale-comparison': return renderSalePerformanceChart(widget)
      case 'wishlist': return renderWishlistWidget()
      default: return null
    }
  }

  if (authLoading) {
    return <div className={styles.pageContainer}><Sidebar /><div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '50vh' }}><p>Loading...</p></div></div>
  }

  if (!canView) {
    return (
      <div className={styles.pageContainer}>
        <Sidebar />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '50vh', gap: '1rem' }}>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 600, color: '#1f2937' }}>Access Denied</h2>
          <p style={{ color: '#6b7280' }}>You don&apos;t have permission to view Analytics.</p>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.pageContainer}>
      <Sidebar />

      <div className={styles.pageContent}>
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <h1 className={styles.title}>Analytics</h1>
            <p className={styles.subtitle}>Performance metrics and sales analysis</p>
          </div>
          <div className={styles.headerRight}>
            {isEditMode ? (
              <>
                <button className={styles.addWidgetButton} onClick={() => setShowAddWidgetModal(true)}>
                  <svg className={styles.buttonIcon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  Add Widget
                </button>
                <button className={styles.resetButton} onClick={resetLayout}>
                  <svg className={styles.buttonIcon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  Reset
                </button>
                <button className={styles.resetButton} onClick={cancelLayout} disabled={isSavingLayout}>
                  Cancel
                </button>
                <button className={styles.saveButton} onClick={saveLayout} disabled={isSavingLayout}>
                  <svg className={styles.buttonIcon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  {isSavingLayout ? 'Saving...' : 'Save Layout'}
                </button>
              </>
            ) : (
              <>
                <Link
                  href={selectedClient !== 'all' && !scope.isFallback ? `/analytics/wishlists?client=${selectedClient}` : '/analytics/wishlists'}
                  className={styles.editButton}
                  style={{ textDecoration: 'none' }}
                  title="Track wishlists, bundles, and demo-to-wishlist conversion"
                >
                  <svg className={styles.buttonIcon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                  </svg>
                  Wishlists &amp; Demo
                </Link>
                <button className={styles.editButton} onClick={() => setIsEditMode(true)} disabled={!layoutLoaded}>
                  <svg className={styles.buttonIcon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                  Dashboard Builder
                </button>
                <button className={styles.importButton} onClick={() => setShowImportModal(true)}>
                  <svg className={styles.buttonIcon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                  Import CSV
                </button>
                <button className={styles.refreshButton} onClick={fetchPerformanceData} disabled={isLoading}>
                  <svg className={`${styles.buttonIcon} ${isLoading ? styles.spinning : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  Refresh
                </button>
              </>
            )}
          </div>
        </div>

        {isEditMode && (
          <div className={styles.editModeBar}>
            <div className={styles.editModeInfo}>
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span>{layoutError || 'Edit Mode: drag to reorder, click X to remove, or add new ones with the Add Widget button. Save Layout keeps your changes.'}</span>
            </div>
          </div>
        )}

        <div className={styles.filtersBar}>
          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Date Range</label>
            <DateRangeControl
              value={selectedDatePreset}
              onChange={chooseDatePreset}
              from={customFrom}
              to={customTo}
              onFromChange={date => applyCustomRange(date, customTo)}
              onToChange={date => applyCustomRange(customFrom, date)}
              extras={[{ value: 'ytd', label: 'YTD' }]}
            />
          </div>

          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Client</label>
            <select className={styles.filterSelect} value={selectedClient} onChange={(e) => {
              scope.setClientId(e.target.value)
              setSelectedProduct('all')
              setSelectedRegion('all')
              setSelectedPlatform('all')
              setProducts([])
              setRegions([])
              setPlatforms([])
              setWishlistGames([])
            }}>
              {clients.map(client => (<option key={client.id} value={client.id}>{client.name}</option>))}
            </select>
          </div>

          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Product</label>
            <select className={styles.filterSelect} value={selectedProduct} onChange={(e) => setSelectedProduct(e.target.value)}>
              <option value="all">All Products</option>
              {products.map(product => (
                <option key={product} value={product}>
                  {product}{demoProductNames.has(product) ? ' — Demo' : ''}
                </option>
              ))}
              {noSalesProducts
                .filter(r => !products.includes(r.product_name))
                .map(r => (
                  <option key={`nosales-${r.product_name}`} value={r.product_name}>
                    {r.product_name} (no sales)
                  </option>
                ))}
              {wishlistGames
                // Games that already have a product listed above are left out. The label says "in this period" because
                // a game that has launched also lands here when the chosen dates hold no sales (it used to say "wishlists only")
                .filter(name => gamesWithSales !== null && !gamesWithSales.includes(name))
                .filter(name => !products.some(p => p.startsWith(name)) && !noSalesProducts.some(r => r.product_name === name))
                .map(name => (
                  <option key={`wishlist-${name}`} value={name}>
                    {name} (wishlists, no sales in this period)
                  </option>
                ))}
            </select>
            {selectedProduct !== 'all' && demoProductNames.has(selectedProduct) && (
              <span style={{ display: 'inline-block', marginLeft: '6px', fontSize: '11px', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#ede9fe', color: '#6b21a8', fontWeight: 600 }}>
                Demo
              </span>
            )}
          </div>

          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Region</label>
            <select className={styles.filterSelect} value={selectedRegion} onChange={(e) => setSelectedRegion(e.target.value)}>
              <option value="all">All Regions</option>
              {regions.map(region => (<option key={region} value={region}>{region}</option>))}
            </select>
          </div>

          <div className={styles.filterGroup}>
            <label className={styles.filterLabel}>Platform</label>
            <select className={styles.filterSelect} value={selectedPlatform} onChange={(e) => setSelectedPlatform(e.target.value)}>
              <option value="all">All Platforms</option>
              {platforms.map(platform => (<option key={platform} value={platform}>{platform}</option>))}
            </select>
          </div>
        </div>

        {committedVersion ? (
          <div className={styles.committedIndicator}>
            <span>📌 Committed Calendar: &quot;{committedVersion.name}&quot;</span>
            <span className={styles.committedDate}>
              Committed {new Date(committedVersion.committed_at).toLocaleDateString()}
            </span>
          </div>
        ) : selectedClient !== 'all' ? (
          <div className={styles.noCommittedIndicator}>
            No committed sales calendar. Period analysis uses price detection only.
          </div>
        ) : null}

        <AnnotationPanel clientId={selectedClient} state={chartNotes} />

        {/* AI Insights Card */}
        {insights.length > 0 && (
          <div style={{
            backgroundColor: 'white', borderRadius: '10px', padding: insightsExpanded ? '16px 20px' : '12px 20px',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05)', marginBottom: '16px',
            border: '1px solid #e0e7ff', transition: 'all 0.2s'
          }}>
            <div
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}
              onClick={() => setInsightsExpanded(!insightsExpanded)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '16px' }}>🧠</span>
                <span style={{ fontSize: '14px', fontWeight: 600, color: '#1e293b' }}>AI Insights</span>
                <span style={{ fontSize: '12px', color: '#6366f1', backgroundColor: '#eef2ff', padding: '2px 8px', borderRadius: '10px', fontWeight: 500 }}>
                  {insights.length}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {insightsExpanded && (
                  <button
                    onClick={(e) => { e.stopPropagation(); handleRefreshInsights() }}
                    disabled={refreshingInsights}
                    style={{
                      padding: '4px 10px', fontSize: '11px', fontWeight: 500,
                      backgroundColor: '#eef2ff', color: '#4f46e5', border: '1px solid #c7d2fe',
                      borderRadius: '4px', cursor: refreshingInsights ? 'not-allowed' : 'pointer',
                      opacity: refreshingInsights ? 0.6 : 1
                    }}
                  >
                    {refreshingInsights ? 'Generating...' : 'Refresh Insights'}
                  </button>
                )}
                <svg width="16" height="16" fill="none" stroke="#64748b" viewBox="0 0 24 24"
                  style={{ transform: insightsExpanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </div>
            </div>
            {insightsExpanded && (
              <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {insights.slice(0, 5).map(insight => (
                  <div key={insight.id} style={{
                    padding: '10px 14px', backgroundColor: '#fafbff', borderRadius: '8px',
                    border: '1px solid #e0e7ff', display: 'flex', gap: '12px', alignItems: 'flex-start'
                  }}>
                    <span style={{ fontSize: '14px', flexShrink: 0 }}>
                      {insight.insight_type === 'outlet_pattern' ? '📰' :
                       insight.insight_type === 'timing_pattern' ? '⏱️' :
                       insight.insight_type === 'genre_pattern' ? '🎮' : '💡'}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: '13px', color: '#1e293b', margin: 0, lineHeight: 1.5 }}>{insight.insight_text}</p>
                      <p style={{ fontSize: '11px', color: '#94a3b8', margin: '4px 0 0 0' }}>
                        Based on {insight.supporting_annotation_ids?.length || 0} confirmed annotation{(insight.supporting_annotation_ids?.length || 0) !== 1 ? 's' : ''}
                        {' · '}{new Date(insight.generated_at).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      onClick={() => handleDismissInsight(insight.id)}
                      style={{
                        padding: '2px 6px', fontSize: '11px', color: '#94a3b8', background: 'none',
                        border: '1px solid #e2e8f0', borderRadius: '4px', cursor: 'pointer', flexShrink: 0
                      }}
                      title="Dismiss"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!isLoading && isSummarised && (
          <div style={{ margin: '0 0 12px 0', padding: '10px 14px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', fontSize: '13px', color: '#1e3a8a', lineHeight: 1.45 }}>
            <strong>Large range, shown as monthly totals.</strong> This range has {formatNumber(rawRowCount)} detailed records, too many to load at once,
            so it is summarised by month, product and region (the 40 biggest products plus &ldquo;Other products&rdquo;). Totals, country and region
            breakdowns are complete. Daily views, sale analysis and the calendar heatmap need a shorter range (about a year or less).
          </div>
        )}

        {isLoading ? (
          <div className={styles.statsGrid}>
            {[1, 2, 3, 4, 5].map(i => (
              <div key={i} className={styles.statCardSkeleton}>
                <div className={styles.skeletonTitle} />
                <div className={styles.skeletonValue} />
              </div>
            ))}
          </div>
        ) : !dataAvailable && !loadError && selectedProduct !== 'all' && noSalesProducts.some(r => r.product_name === selectedProduct) ? (
          (() => {
            const row = noSalesProducts.find(r => r.product_name === selectedProduct)!
            return (
              <div className={styles.emptyState}>
                <h3 className={styles.emptyTitle}>{row.product_name}</h3>
                <p className={styles.emptyDescription} style={{ fontSize: '28px', fontWeight: 700, color: '#2563eb' }}>
                  {row.activations.toLocaleString()} activations
                </p>
                <p className={styles.emptyDescription}>
                  No sales in this date range. Steam reports free DLC, demos, retail key redemptions and pre-release access as
                  activations only, with no units sold and no revenue. The Proposition Comparison table lists it for the whole client.
                </p>
                <button className={styles.emptyButton} onClick={() => setSelectedProduct('all')}>Show all products</button>
              </div>
            )
          })()
        ) : !dataAvailable ? (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
            </div>
            {loadError ? (
              <>
                <h3 className={styles.emptyTitle}>Couldn&apos;t load this view</h3>
                <p className={styles.emptyDescription}>
                  This range has more data than can be loaded at once, which happens with long ranges for clients with a lot of sales.
                  Try a shorter range such as 90D or YTD, or press Try again.
                </p>
                <p className={styles.emptyDescription} style={{ fontSize: '12px', opacity: 0.7 }}>Details: {loadError}</p>
                <button className={styles.emptyButton} onClick={fetchPerformanceData}>Try again</button>
              </>
            ) : wishlistGames.some(name => selectedProduct === 'all' || name === selectedProduct) ? (
              <>
                <h3 className={styles.emptyTitle}>No sales in this view</h3>
                <p className={styles.emptyDescription}>
                  There are no sales for this selection. There is wishlist data for {wishlistGames.filter(name => selectedProduct === 'all' || name === selectedProduct).join(', ')}.
                </p>
                <Link
                  href={scope.isFallback ? '/analytics/wishlists' : `/analytics/wishlists?client=${selectedClient}`}
                  className={styles.emptyButton}
                  style={{ textDecoration: 'none' }}
                >
                  View wishlists
                </Link>
                <button className={styles.emptyButton} onClick={() => setShowImportModal(true)}>Import CSV Data</button>
              </>
            ) : (
              <>
                <h3 className={styles.emptyTitle}>No Performance Data Yet</h3>
                <p className={styles.emptyDescription}>Sync your platform data or import a CSV to see analytics and performance metrics.</p>
                <button className={styles.emptyButton} onClick={() => setShowImportModal(true)}>
                  <svg className={styles.buttonIcon} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                  Import CSV Data
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Stats Grid - Compact row at top */}
            <div className={styles.statsGrid}>
              {widgets.filter(w => w.type === 'stat').map(widget => (
                <div
                  key={widget.id}
                  className={`${styles.widgetWrapper} ${isEditMode ? styles.editableWidget : ''} ${draggedWidget === widget.id ? styles.dragging : ''}`}
                  draggable={isEditMode}
                  onDragStart={() => handleDragStart(widget.id)}
                  onDragEnd={handleDragEnd}
                  onDrop={() => handleDrop(widget.id)}
                  onDragOver={handleDragOver}
                >
                  {isEditMode && (
                    <div className={styles.widgetControls}>
                      <button className={styles.widgetEditBtn} onClick={() => setEditingWidget(widget)} title="Edit widget">
                        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" width="16" height="16">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                      </button>
                      <button className={styles.widgetDeleteBtn} onClick={() => handleDeleteWidget(widget.id)} title="Delete widget">
                        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" width="16" height="16">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  )}
                  {renderWidget(widget)}
                </div>
              ))}
            </div>

            {!isEditMode && <RetailKeys clientId={selectedClient} rows={propositionRows} canEdit={canEdit} />}

            {/* Charts Grid - Visualization widgets */}
            <div ref={gridRef} className={styles.chartsGrid}>
              {widgets.filter(w => w.type !== 'stat' && w.type !== 'wishlist').map(widget => (
                <div
                  key={widget.id}
                  className={`${styles.widgetWrapper} ${widget.size.w === 2 ? styles.fullWidthWidget : ''} ${widget.size.h === 2 ? styles.tallWidget : ''} ${widget.type === 'sale-comparison' ? styles.autoHeightWidget : ''} ${isEditMode ? styles.editableWidget : ''} ${draggedWidget === widget.id ? styles.dragging : ''}`}
                  draggable={isEditMode}
                  onDragStart={() => handleDragStart(widget.id)}
                  onDragEnd={handleDragEnd}
                  onDrop={() => handleDrop(widget.id)}
                  onDragOver={handleDragOver}
                >
                  {isEditMode && (
                    <>
                      <div className={styles.widgetControls}>
                        <button className={styles.widgetEditBtn} onClick={() => setEditingWidget(widget)} title="Edit widget">
                          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" width="16" height="16">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                        <button className={styles.widgetDeleteBtn} onClick={() => handleDeleteWidget(widget.id)} title="Delete widget">
                          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" width="16" height="16">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                      <div className={styles.resizeControls}>
                        <button
                          className={styles.resizeBtn}
                          onClick={() => handleResizeWidget(widget.id, { w: 1, h: widget.size.h })}
                          title="Half width"
                        >
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                            <rect x="1" y="1" width="6" height="14" stroke="currentColor" strokeWidth="1.5" />
                            <rect x="9" y="1" width="6" height="14" stroke="currentColor" strokeWidth="1.5" opacity="0.3" />
                          </svg>
                        </button>
                        <button
                          className={styles.resizeBtn}
                          onClick={() => handleResizeWidget(widget.id, { w: 2, h: widget.size.h })}
                          title="Full width"
                        >
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                            <rect x="1" y="1" width="14" height="14" stroke="currentColor" strokeWidth="1.5" />
                          </svg>
                        </button>
                        <button
                          className={styles.resizeBtn}
                          onClick={() => handleResizeWidget(widget.id, { w: widget.size.w, h: 1 })}
                          title="Normal height"
                        >
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                            <rect x="1" y="5" width="14" height="6" stroke="currentColor" strokeWidth="1.5" />
                          </svg>
                        </button>
                        <button
                          className={styles.resizeBtn}
                          onClick={() => handleResizeWidget(widget.id, { w: widget.size.w, h: 2 })}
                          title="Tall height"
                        >
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                            <rect x="1" y="1" width="14" height="14" stroke="currentColor" strokeWidth="1.5" />
                          </svg>
                        </button>
                      </div>
                    </>
                  )}
                  {renderWidget(widget)}
                </div>
              ))}
            </div>

            <div className={styles.dataInfo}>
              <span className={styles.dataInfoText}>
                {isSummarised
                  ? `Showing monthly totals built from ${formatNumber(rawRowCount)} records across ${summaryStats?.totalDays || 0} days`
                  : `Showing ${formatNumber(performanceData.length)} records across ${summaryStats?.totalDays || 0} days`}
              </span>
            </div>
          </>
        )}

        {/* Wishlist & Bundle widget — always shows when data exists, respects all filters */}
        {(wlHasData || blHasData) && (
          <div style={{
            backgroundColor: '#fff',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
            padding: '20px 24px',
            marginTop: '16px',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
              <span style={{ fontSize: '18px' }}>&#x2764;</span>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#1e293b', margin: 0 }}>Steam Wishlists{blHasData ? ' & Bundles' : ''}</h3>
              <span style={{ fontSize: '12px', color: '#94a3b8', marginLeft: 'auto' }}>
                {wishlistData.length} data points &middot; {wlGameNames.size} game{wlGameNames.size !== 1 ? 's' : ''}
                {selectedProduct !== 'all' && <> &middot; filtered to {selectedProduct}</>}
              </span>
            </div>
            {renderWishlistWidget()}
          </div>
        )}

        {/* Proposition Comparison — shows all products for current client side-by-side */}
        {propositionError && propositionRows.length === 0 && (
          <div style={{ marginTop: '16px', padding: '12px 16px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', fontSize: '13px', color: '#92400e' }}>
            Couldn&apos;t load the product breakdown for this range (it is a heavy query for clients with a lot of history). Try a shorter range, or{' '}
            <button onClick={() => setPropositionRetry(n => n + 1)} style={{ background: 'none', border: 'none', color: '#b45309', textDecoration: 'underline', cursor: 'pointer', fontSize: '13px', padding: 0 }}>try again</button>.
          </div>
        )}

        {propositionRows.length > 1 && (
          <div style={{
            backgroundColor: '#fff',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
            padding: '20px 24px',
            marginTop: '16px',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
              <span style={{ fontSize: '18px' }}>📦</span>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#1e293b', margin: 0 }}>Proposition Comparison</h3>
              <span style={{ fontSize: '12px', color: '#94a3b8', marginLeft: 'auto' }}>
                {tableRows.length} products · click column headers to sort
                {retailProductCount > 0 && (
                  <>
                    {' · '}
                    <button
                      onClick={() => setShowRetailProducts(v => !v)}
                      style={{ background: 'none', border: 'none', padding: 0, fontSize: '12px', color: '#b8232f', cursor: 'pointer' }}
                    >
                      {showRetailProducts ? 'hide retail keys' : 'show retail keys'}
                    </button>
                  </>
                )}
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid #e2e8f0' }}>
                    {[
                      { key: 'product_name', label: 'Product', align: 'left' },
                      { key: 'product_type', label: 'Type', align: 'left' },
                      { key: 'net_units', label: 'Net Units', align: 'right' },
                      { key: 'activations', label: 'Activations', align: 'right' },
                      { key: 'net_revenue', label: 'Net Revenue', align: 'right' },
                      { key: 'avg_price', label: 'Avg Price', align: 'right' },
                      { key: 'margin_pct', label: 'Margin', align: 'right' },
                      { key: 'refund_rate', label: 'Refund Rate', align: 'right' },
                    ].map(col => (
                      <th
                        key={col.key}
                        title={col.key === 'margin_pct' ? '% of full price actually captured, after discounts. Lower = more discount drag. Not full accounting margin (no cost-of-goods data).' : undefined}
                        onClick={() => {
                          if (propositionSortKey === col.key) {
                            setPropositionSortDir(d => d === 'asc' ? 'desc' : 'asc')
                          } else {
                            setPropositionSortKey(col.key)
                            setPropositionSortDir('desc')
                          }
                        }}
                        style={{
                          padding: '8px 12px', textAlign: col.align as 'left' | 'right',
                          fontWeight: 600, color: propositionSortKey === col.key ? '#b8232f' : '#475569',
                          cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap'
                        }}
                      >
                        {col.label}{propositionSortKey === col.key ? (propositionSortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...tableRows]
                    .sort((a, b) => {
                      const av = a[propositionSortKey as keyof typeof a]
                      const bv = b[propositionSortKey as keyof typeof b]
                      const dir = propositionSortDir === 'asc' ? 1 : -1
                      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
                      return String(av || '').localeCompare(String(bv || '')) * dir
                    })
                    .map((row, i) => {
                      const TYPE_COLORS: Record<string, { bg: string; text: string }> = {
                        game: { bg: '#dbeafe', text: '#1e40af' },
                        dlc: { bg: '#fef9c3', text: '#854d0e' },
                        bundle: { bg: '#f3e8ff', text: '#6b21a8' },
                        demo: { bg: '#dcfce7', text: '#166534' },
                      }
                      const typeKey = (row.product_type || '').toLowerCase()
                      const typeColor = TYPE_COLORS[typeKey] || { bg: '#f3f4f6', text: '#374151' }
                      const totalUnits = propositionRows.reduce((s, r) => s + r.net_units, 0)
                      const sharePct = totalUnits > 0 ? (row.net_units / totalUnits * 100) : 0
                      return (
                        <tr key={i} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '10px 12px', fontWeight: 500, color: '#1e293b' }}>
                            {row.product_name}
                            <div style={{ width: `${Math.min(sharePct, 100)}%`, height: '2px', backgroundColor: '#e2e8f0', borderRadius: '1px', marginTop: '4px' }}>
                              <div style={{ width: `${Math.min(sharePct, 100)}%`, height: '100%', backgroundColor: '#b8232f', borderRadius: '1px' }} />
                            </div>
                          </td>
                          <td style={{ padding: '10px 12px' }}>
                            {row.product_type ? (
                              <span style={{ padding: '2px 8px', borderRadius: '9999px', fontSize: '11px', fontWeight: 600, backgroundColor: typeColor.bg, color: typeColor.text }}>
                                {row.product_type}
                              </span>
                            ) : <span style={{ color: '#94a3b8' }}>—</span>}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: '#1e293b' }}>
                            {row.net_units.toLocaleString()}
                          </td>
                          <td
                            title="Activations reported by Steam: free DLC and demos, retail key redemptions and pre-release access. Not counted as sales."
                            style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: row.activations > 0 ? '#2563eb' : '#94a3b8' }}
                          >
                            {row.activations > 0 ? row.activations.toLocaleString() : '—'}
                            {row.activations > 0 && row.net_units === 0 && row.net_revenue === 0 && (
                              <span style={{ marginLeft: '6px', padding: '1px 6px', borderRadius: '9999px', fontSize: '10px', fontWeight: 600, backgroundColor: '#f1f5f9', color: '#475569' }}>no sales</span>
                            )}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: '#16a34a', fontWeight: 600 }}>
                            ${row.net_revenue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                            ${row.avg_price.toFixed(2)}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: row.margin_pct === null ? '#94a3b8' : row.margin_pct < 70 ? '#dc2626' : '#475569' }}>
                            {row.margin_pct === null ? '—' : `${row.margin_pct.toFixed(0)}%`}
                          </td>
                          <td style={{ padding: '10px 12px', textAlign: 'right', color: row.refund_rate > 5 ? '#dc2626' : '#475569' }}>
                            {row.refund_rate === 0 ? 'n/a' : `${row.refund_rate.toFixed(1)}%`}
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: '2px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
                    <td style={{ padding: '10px 12px', fontWeight: 700, color: '#1e293b', fontSize: '12px' }}>TOTAL</td>
                    <td />
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#1e293b' }}>
                      {propositionRows.reduce((s, r) => s + r.net_units, 0).toLocaleString()}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#2563eb' }}>
                      {tableRows.reduce((s, r) => s + (r.activations || 0), 0).toLocaleString()}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#16a34a' }}>
                      ${propositionRows.reduce((s, r) => s + r.net_revenue, 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                    </td>
                    <td />
                    {(() => {
                      const totalFullPrice = propositionRows.reduce((s, r) => s + r.full_price_revenue, 0)
                      const totalNet = propositionRows.reduce((s, r) => s + r.net_revenue, 0)
                      const overallMargin = totalFullPrice > 0 ? (totalNet / totalFullPrice * 100) : null
                      return (
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#475569' }}>
                          {overallMargin === null ? '—' : `${overallMargin.toFixed(0)}%`}
                        </td>
                      )
                    })()}
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Revenue trend chart — weekly per top product */}
            {multiGameTrends.length > 0 && (() => {
              const allData = multiGameTrends.flatMap(s => s.data)
              const maxVal = Math.max(...allData, 1)
              const weeks = multiGameTrends[0].weeks
              const chartH = 120
              const chartW = Math.max(weeks.length * 20, 400)

              return (
                <div style={{ marginTop: '20px', borderTop: '1px solid #f1f5f9', paddingTop: '16px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    Weekly Revenue Trends
                  </div>
                  {/* Legend */}
                  <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '10px' }}>
                    {multiGameTrends.map(s => (
                      <div key={s.name} style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <span style={{ display: 'inline-block', width: '12px', height: '3px', backgroundColor: s.color, borderRadius: '2px' }} />
                        <span style={{ fontSize: '11px', color: '#475569' }}>{s.name}</span>
                      </div>
                    ))}
                  </div>
                  {/* SVG chart */}
                  <div style={{ overflowX: 'auto' }}>
                    <svg width={chartW} height={chartH + 20} style={{ display: 'block' }}>
                      {/* Horizontal guide lines */}
                      {[0.25, 0.5, 0.75, 1].map(f => (
                        <line key={f} x1={0} x2={chartW} y1={(1 - f) * chartH} y2={(1 - f) * chartH} stroke="#f1f5f9" strokeWidth={1} />
                      ))}
                      {/* Lines per product */}
                      {multiGameTrends.map(series => {
                        const pts = series.data.map((v, i) => {
                          const x = (i / (weeks.length - 1)) * chartW
                          const y = chartH - (v / maxVal) * chartH
                          return `${x},${y}`
                        }).join(' ')
                        return (
                          <polyline
                            key={series.name}
                            points={pts}
                            fill="none"
                            stroke={series.color}
                            strokeWidth={2}
                            strokeLinejoin="round"
                            strokeLinecap="round"
                            opacity={0.9}
                          />
                        )
                      })}
                      {/* X-axis month labels */}
                      {weeks.map((wk, i) => {
                        const d = new Date(wk)
                        if (d.getDate() > 7) return null
                        const x = (i / (weeks.length - 1)) * chartW
                        return (
                          <text key={wk} x={x} y={chartH + 14} textAnchor="middle" fontSize={9} fill="#94a3b8">
                            {d.toLocaleString('en-US', { month: 'short' })}
                          </text>
                        )
                      })}
                    </svg>
                  </div>
                </div>
              )
            })()}
          </div>
        )}

        {showImportModal && (
          <ImportPerformanceModal
            isOpen={showImportModal}
            onClose={() => setShowImportModal(false)}
            onSuccess={() => {
              setShowImportModal(false)
              fetchPerformanceData()
            }}
            clients={clients}
          />
        )}

        {showBundleImportModal && (
          <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
            <div style={{ backgroundColor: 'white', borderRadius: '12px', padding: '32px', width: '440px', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
              <h2 style={{ fontSize: '18px', fontWeight: 700, color: '#1e293b', marginBottom: '20px' }}>Import Bundle Data</h2>
              <p style={{ fontSize: '13px', color: '#64748b', marginBottom: '20px', lineHeight: 1.5 }}>
                Upload a Steam bundle CSV. Expected columns:<br />
                <code style={{ fontSize: '12px', color: '#475569' }}>Date, Bundle Name, Bundle ID, Gross Units, Net Units, Gross Revenue, Net Revenue</code>
              </p>

              <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Game</label>
              <select
                value={bundleImportGameId}
                onChange={e => setBundleImportGameId(e.target.value)}
                style={{ width: '100%', padding: '8px 12px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '14px', marginBottom: '16px', outline: 'none' }}
              >
                <option value="">Select a game…</option>
                {bundleImportGames.map(g => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>

              <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>CSV File</label>
              <input
                type="file"
                accept=".csv"
                onChange={e => setBundleImportFile(e.target.files?.[0] || null)}
                style={{ width: '100%', marginBottom: '16px', fontSize: '13px' }}
              />

              {bundleImportError && (
                <p style={{ fontSize: '13px', color: '#dc2626', marginBottom: '12px' }}>{bundleImportError}</p>
              )}

              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button
                  onClick={() => setShowBundleImportModal(false)}
                  style={{ padding: '8px 18px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '14px', cursor: 'pointer', backgroundColor: 'white', color: '#374151' }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleBundleImport}
                  disabled={bundleImporting}
                  style={{ padding: '8px 18px', backgroundColor: bundleImporting ? '#94a3b8' : '#7c3aed', color: 'white', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 600, cursor: bundleImporting ? 'not-allowed' : 'pointer' }}
                >
                  {bundleImporting ? 'Importing…' : 'Import'}
                </button>
              </div>
            </div>
          </div>
        )}

        {showAddWidgetModal && (
          <AddWidgetModal
            onClose={() => setShowAddWidgetModal(false)}
            onAdd={handleAddWidget}
          />
        )}

        {editingWidget && (
          <EditWidgetModal
            widget={editingWidget}
            onClose={() => setEditingWidget(null)}
            onSave={handleSaveWidget}
          />
        )}
      </div>
    </div>
  )
}

