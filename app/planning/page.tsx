'use client'

import { useState, useEffect, useCallback, useRef, Fragment } from 'react'
import { useSharedScope } from '@/lib/hooks/useSharedScope'
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs'
import { Sidebar } from '../components/Sidebar'
import { useAuth } from '@/lib/auth-context'
import type { PlanningLink, PlanningLinkKind } from '@/lib/planning-links'

// ─── Types ──────────────────────────────────────────────────────────────────

type Category = 'pr' | 'sales' | 'events' | 'content' | 'social' | 'general'

interface PlanningItem {
  id: string
  client_id: string
  game_id: string | null
  title: string
  category: Category
  start_date: string
  end_date: string
  color: string | null
  notes: string | null
  created_at: string
  /** Sales, events and chart annotations in the campaign's dates. null when they could not be loaded. */
  linked: PlanningLink[] | null
}

interface Client {
  id: string
  name: string
}

// ─── Constants ──────────────────────────────────────────────────────────────

const CATEGORIES: { key: Category; label: string; color: string; bg: string }[] = [
  { key: 'pr',      label: 'PR & Media',  color: '#2563eb', bg: '#dbeafe' },
  { key: 'sales',   label: 'Sales',       color: '#b8232f', bg: '#fee2e2' },
  { key: 'events',  label: 'Events',      color: '#d97706', bg: '#fef3c7' },
  { key: 'content', label: 'Content',     color: '#059669', bg: '#d1fae5' },
  { key: 'social',  label: 'Social',      color: '#7c3aed', bg: '#ede9fe' },
  { key: 'general', label: 'General',     color: '#475569', bg: '#f1f5f9' },
]

const LINK_KINDS: Record<PlanningLinkKind, { label: string; color: string }> = {
  sale:  { label: 'Sale',       color: '#b8232f' },
  event: { label: 'Event',      color: '#d97706' },
  note:  { label: 'Annotation', color: '#475569' },
}

function shortDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function linkDates(link: PlanningLink) {
  return link.start_date === link.end_date ? shortDate(link.start_date) : `${shortDate(link.start_date)} to ${shortDate(link.end_date)}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function isLeapYear(y: number) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

function yearDays(y: number) {
  return isLeapYear(y) ? 366 : 365
}

function dayOfYear(dateStr: string, year: number): number {
  const d = new Date(dateStr)
  const start = new Date(year, 0, 1)
  const diff = Math.round((d.getTime() - start.getTime()) / 86400000)
  return Math.max(0, Math.min(diff, yearDays(year) - 1))
}

function pct(day: number, year: number): number {
  return (day / yearDays(year)) * 100
}

// ─── Component ──────────────────────────────────────────────────────────────

const EMPTY_FORM = {
  title: '',
  game_id: '',
  category: 'pr' as Category,
  start_date: '',
  end_date: '',
  color: '',
  notes: '',
}

export default function PlanningPage() {
  const { hasAccess, loading: authLoading } = useAuth()
  const canView = hasAccess('sales_timeline', 'view')
  const canEdit = hasAccess('sales_timeline', 'edit')
  const supabase = createClientComponentClient()

  const [clients, setClients] = useState<Client[]>([])
  // The client is shared with the other pages. This page needs one, so it shows the first when none is remembered.
  const scope = useSharedScope({ clients, fallbackClient: 'first' })
  const selectedClient = scope.ready ? scope.clientId : ''
  const itemsRequest = useRef(0)
  const [year, setYear] = useState(new Date().getFullYear())
  const [items, setItems] = useState<PlanningItem[]>([])
  const [loading, setLoading] = useState(false)
  const [filterCat, setFilterCat] = useState<Category | 'all'>('all')
  const [games, setGames] = useState<{ id: string; name: string }[]>([])
  // Campaigns whose sales and events are unfolded, and those showing their removed entries
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [showRemoved, setShowRemoved] = useState<Set<string>>(new Set())
  const [linkError, setLinkError] = useState<string | null>(null)

  // Modal state
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Today marker
  const todayPct = (() => {
    const now = new Date()
    if (now.getFullYear() !== year) return null
    const start = new Date(year, 0, 1)
    const day = Math.round((now.getTime() - start.getTime()) / 86400000)
    return pct(day, year)
  })()

  // Fetch clients
  useEffect(() => {
    if (!canView) return
    supabase.from('clients').select('id, name').order('name').then(({ data }) => {
      if (data) setClients(data)
    })
  }, [canView]) // eslint-disable-line

  // Fetch items
  const fetchItems = useCallback(async () => {
    if (!selectedClient) return
    const request = ++itemsRequest.current
    setLoading(true)
    try {
      const res = await fetch(`/api/planning?client_id=${selectedClient}&year=${year}`)
      if (res.ok) {
        const data = await res.json()
        if (request === itemsRequest.current) setItems(data)
      }
    } catch { /* ignore */ }
    if (request === itemsRequest.current) setLoading(false)
  }, [selectedClient, year])

  useEffect(() => { fetchItems() }, [fetchItems])

  useEffect(() => {
    setGames([])
    if (!selectedClient) return
    let stale = false
    supabase.from('games').select('id, name').eq('client_id', selectedClient).order('name').then(({ data }) => {
      if (!stale && data) setGames(data)
    })
    return () => { stale = true }
  }, [selectedClient]) // eslint-disable-line

  const flip = (set: Set<string>, id: string) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  }

  // Remove an automatic entry from a campaign, or put it back. The sale or event itself is untouched.
  const setLinkRemoved = async (itemId: string, key: string, removed: boolean) => {
    const apply = (value: boolean) => setItems(prev => prev.map(i => i.id !== itemId || !i.linked
      ? i
      : { ...i, linked: i.linked.map(l => l.key === key ? { ...l, removed: value } : l) }))
    apply(removed)
    setLinkError(null)
    try {
      const res = await fetch('/api/planning', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: itemId, [removed ? 'remove_link' : 'restore_link']: key }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || 'Save failed')
      }
    } catch (err) {
      apply(!removed)
      setLinkError(`${removed ? 'Could not remove that from the campaign' : 'Could not add that back to the campaign'}. ${err instanceof Error ? err.message : ''}`)
    }
  }

  // Grouped items by category
  const grouped = CATEGORIES.map(cat => ({
    ...cat,
    items: items.filter(i => i.category === cat.key && (filterCat === 'all' || filterCat === cat.key)),
  })).filter(g => filterCat === 'all' || g.key === filterCat)

  const visibleCategories = grouped.filter(g => g.items.length > 0 || filterCat === 'all')

  // ─── Modal helpers ──────────────────────────────────────────────────────

  const openAdd = (cat?: Category) => {
    setEditingId(null)
    setForm({ ...EMPTY_FORM, category: cat || 'pr', start_date: `${year}-01-01`, end_date: `${year}-01-07` })
    setSaveError(null)
    setShowModal(true)
  }

  const openEdit = (item: PlanningItem) => {
    setEditingId(item.id)
    setForm({
      title: item.title,
      game_id: item.game_id || '',
      category: item.category,
      start_date: item.start_date,
      end_date: item.end_date,
      color: item.color || '',
      notes: item.notes || '',
    })
    setSaveError(null)
    setShowModal(true)
  }

  const handleSave = async () => {
    if (!form.title.trim() || !form.start_date) {
      setSaveError('Title and start date are required')
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      const payload = {
        ...(editingId ? { id: editingId } : { client_id: selectedClient }),
        title: form.title,
        game_id: form.game_id || null,
        category: form.category,
        start_date: form.start_date,
        end_date: form.end_date || form.start_date,
        color: form.color || null,
        notes: form.notes || null,
      }
      const res = await fetch('/api/planning', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const j = await res.json()
        setSaveError(j.error || 'Save failed')
      } else {
        const saved = await res.json()
        setShowModal(false)
        // Unfold it, so the sales and events that came with it are in view
        if (saved?.id) setExpanded(prev => new Set(prev).add(saved.id))
        const firstYear = Number(payload.start_date.slice(0, 4))
        const lastYear = Number(payload.end_date.slice(0, 4))
        // Changing the year refetches by itself
        if (year < firstYear || year > lastYear) setYear(firstYear)
        else fetchItems()
      }
    } catch {
      setSaveError('Network error')
    }
    setSaving(false)
  }

  const handleDelete = async (id: string) => {
    setSaving(true)
    try {
      await fetch(`/api/planning?id=${id}`, { method: 'DELETE' })
      setShowModal(false)
      fetchItems()
    } catch { /* ignore */ }
    setSaving(false)
  }

  // ─── Month header widths ────────────────────────────────────────────────

  const monthDaysForYear = MONTH_DAYS.map((d, i) => i === 1 && isLeapYear(year) ? 29 : d)
  const totalDays = yearDays(year)

  // ─── Loading / Auth ─────────────────────────────────────────────────────

  if (authLoading) {
    return (
      <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
        <Sidebar />
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><p>Loading...</p></div>
      </div>
    )
  }

  if (!canView) {
    return (
      <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
        <Sidebar />
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <p style={{ color: '#64748b' }}>Access denied</p>
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
      <Sidebar />

      <div style={{ flex: 1, padding: '28px 32px', overflow: 'auto', minWidth: 0 }}>
        <div style={{ maxWidth: '1400px', margin: '0 auto' }}>

          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '20px' }}>
            <div>
              <h1 style={{ fontSize: '26px', fontWeight: 700, color: '#1e293b', margin: 0 }}>Campaign Planning</h1>
              <p style={{ fontSize: '14px', color: '#64748b', margin: '4px 0 0 0' }}>
                Overarching project & campaign timeline — replaces the Planning spreadsheet
              </p>
            </div>
            {canEdit && (
              <button
                onClick={() => openAdd()}
                style={{ padding: '10px 18px', backgroundColor: '#b8232f', color: 'white', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}
              >
                + Add Item
              </button>
            )}
          </div>

          {/* Filters bar */}
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap' }}>
            {/* Client selector */}
            <select
              value={selectedClient}
              onChange={e => scope.setClientId(e.target.value)}
              style={{ padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', backgroundColor: 'white', color: '#1e293b' }}
            >
              {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>

            {/* Year navigator */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <button
                onClick={() => setYear(y => y - 1)}
                style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', backgroundColor: 'white', cursor: 'pointer', fontSize: '14px', color: '#475569' }}
              >
                ‹
              </button>
              <span style={{ padding: '6px 16px', backgroundColor: 'white', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', fontWeight: 600, color: '#1e293b', minWidth: '70px', textAlign: 'center' }}>
                {year}
              </span>
              <button
                onClick={() => setYear(y => y + 1)}
                style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', backgroundColor: 'white', cursor: 'pointer', fontSize: '14px', color: '#475569' }}
              >
                ›
              </button>
            </div>

            {/* Category filter */}
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button
                onClick={() => setFilterCat('all')}
                style={{
                  padding: '5px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 500, cursor: 'pointer', border: 'none',
                  backgroundColor: filterCat === 'all' ? '#1e293b' : '#f1f5f9',
                  color: filterCat === 'all' ? 'white' : '#475569',
                }}
              >
                All
              </button>
              {CATEGORIES.map(cat => (
                <button
                  key={cat.key}
                  onClick={() => setFilterCat(filterCat === cat.key ? 'all' : cat.key)}
                  style={{
                    padding: '5px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 500, cursor: 'pointer', border: 'none',
                    backgroundColor: filterCat === cat.key ? cat.color : cat.bg,
                    color: filterCat === cat.key ? 'white' : cat.color,
                  }}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          {linkError && (
            <div role="alert" style={{ padding: '10px 14px', backgroundColor: '#fee2e2', color: '#dc2626', borderRadius: '6px', marginBottom: '14px', fontSize: '13px', display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
              <span>{linkError}</span>
              <button type="button" onClick={() => setLinkError(null)} aria-label="Dismiss" style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: '16px', lineHeight: 1 }}>×</button>
            </div>
          )}

          {/* Gantt chart */}
          <div style={{ backgroundColor: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>

            {/* Month header */}
            <div style={{ display: 'flex', borderBottom: '2px solid #e2e8f0' }}>
              {/* Row label column */}
              <div style={{ width: '180px', flexShrink: 0, borderRight: '1px solid #e2e8f0', padding: '10px 14px', backgroundColor: '#f8fafc' }}>
                <span style={{ fontSize: '12px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Category / Item</span>
              </div>
              {/* Month cells */}
              <div style={{ flex: 1, display: 'flex', position: 'relative', overflow: 'hidden' }}>
                {MONTHS.map((m, i) => {
                  const widthPct = (monthDaysForYear[i] / totalDays) * 100
                  return (
                    <div
                      key={m}
                      style={{
                        width: `${widthPct}%`, flexShrink: 0, padding: '10px 0',
                        textAlign: 'center', fontSize: '12px', fontWeight: 600, color: '#475569',
                        borderRight: i < 11 ? '1px solid #f1f5f9' : 'none',
                        backgroundColor: '#f8fafc'
                      }}
                    >
                      {m}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Category rows */}
            {loading ? (
              <div style={{ padding: '40px', textAlign: 'center', color: '#94a3b8', fontSize: '14px' }}>
                Loading...
              </div>
            ) : !selectedClient ? (
              <div style={{ padding: '40px', textAlign: 'center', color: '#94a3b8', fontSize: '14px' }}>
                Select a client to view their planning timeline
              </div>
            ) : visibleCategories.length === 0 || (visibleCategories.every(g => g.items.length === 0)) ? (
              <div style={{ padding: '60px', textAlign: 'center', color: '#94a3b8' }}>
                <div style={{ fontSize: '32px', marginBottom: '12px' }}>📅</div>
                <div style={{ fontSize: '16px', fontWeight: 600, color: '#475569', marginBottom: '6px' }}>No items planned yet</div>
                <div style={{ fontSize: '14px', marginBottom: '16px' }}>Add your first campaign item to get started</div>
                {canEdit && (
                  <button
                    onClick={() => openAdd()}
                    style={{ padding: '10px 20px', backgroundColor: '#b8232f', color: 'white', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}
                  >
                    + Add First Item
                  </button>
                )}
              </div>
            ) : (
              <>
                {visibleCategories.map((cat, ci) => (
                  <div key={cat.key}>
                    {/* Category header */}
                    <div style={{ display: 'flex', backgroundColor: '#fafafa', borderTop: ci > 0 ? '2px solid #e2e8f0' : undefined }}>
                      <div style={{
                        width: '180px', flexShrink: 0, padding: '8px 14px',
                        borderRight: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                      }}>
                        <span style={{
                          fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px',
                          color: cat.color
                        }}>
                          {cat.label}
                        </span>
                        {canEdit && (
                          <button
                            onClick={() => openAdd(cat.key as Category)}
                            title={`Add ${cat.label} item`}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: cat.color, fontSize: '16px', padding: '0 2px', lineHeight: 1 }}
                          >
                            +
                          </button>
                        )}
                      </div>
                      <div style={{ flex: 1, position: 'relative', minHeight: '28px' }}>
                        {/* Month dividers */}
                        {MONTHS.map((m, i) => {
                          const leftPct = (monthDaysForYear.slice(0, i).reduce((a, b) => a + b, 0) / totalDays) * 100
                          return i > 0 ? (
                            <div key={m} style={{ position: 'absolute', left: `${leftPct}%`, top: 0, bottom: 0, borderLeft: '1px solid #f1f5f9' }} />
                          ) : null
                        })}
                        {/* Today marker */}
                        {todayPct !== null && (
                          <div style={{ position: 'absolute', left: `${todayPct}%`, top: 0, bottom: 0, borderLeft: '2px dashed #94a3b8', zIndex: 2 }} />
                        )}
                      </div>
                    </div>

                    {/* Items in this category */}
                    {cat.items.length === 0 ? (
                      <div style={{ display: 'flex', borderTop: '1px solid #f1f5f9', minHeight: '36px' }}>
                        <div style={{ width: '180px', flexShrink: 0, padding: '8px 14px', borderRight: '1px solid #e2e8f0' }}>
                          <span style={{ fontSize: '12px', color: '#94a3b8', fontStyle: 'italic' }}>No items</span>
                        </div>
                        <div style={{ flex: 1, position: 'relative' }}>
                          {MONTHS.map((m, i) => {
                            const leftPct = (monthDaysForYear.slice(0, i).reduce((a, b) => a + b, 0) / totalDays) * 100
                            return i > 0 ? (
                              <div key={m} style={{ position: 'absolute', left: `${leftPct}%`, top: 0, bottom: 0, borderLeft: '1px solid #f1f5f9' }} />
                            ) : null
                          })}
                        </div>
                      </div>
                    ) : cat.items.map(item => {
                      const startDay = dayOfYear(item.start_date, year)
                      const endDay = dayOfYear(item.end_date, year)
                      const leftP = pct(startDay, year)
                      const widthP = Math.max(pct(endDay - startDay + 1, year), 0.5)
                      const itemColor = item.color || cat.color
                      const links = item.linked?.filter(l => !l.removed) ?? []
                      const removedLinks = item.linked?.filter(l => l.removed) ?? []
                      const isOpen = expanded.has(item.id)

                      return (
                        <Fragment key={item.id}>
                        <div style={{ display: 'flex', borderTop: '1px solid #f1f5f9', minHeight: '40px' }}>
                          {/* Label */}
                          <div style={{
                            width: '180px', flexShrink: 0, padding: '8px 14px', borderRight: '1px solid #e2e8f0',
                            display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start', gap: '2px',
                            minWidth: 0, boxSizing: 'border-box'
                          }}>
                            <span style={{ fontSize: '13px', color: '#1e293b', fontWeight: 500, lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }} title={item.title}>
                              {item.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => setExpanded(prev => flip(prev, item.id))}
                              aria-expanded={isOpen}
                              title="Sales, events and chart annotations in these dates"
                              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: '11px', color: '#64748b', textAlign: 'left' }}
                            >
                              {isOpen ? '▾' : '▸'} {item.linked === null ? 'Sales & events' : `${links.length} ${links.length === 1 ? 'sale or event' : 'sales & events'}`}
                            </button>
                          </div>
                          {/* Timeline row */}
                          <div style={{ flex: 1, position: 'relative' }}>
                            {/* Month dividers */}
                            {MONTHS.map((m, i) => {
                              const leftPct = (monthDaysForYear.slice(0, i).reduce((a, b) => a + b, 0) / totalDays) * 100
                              return i > 0 ? (
                                <div key={m} style={{ position: 'absolute', left: `${leftPct}%`, top: 0, bottom: 0, borderLeft: '1px solid #f1f5f9' }} />
                              ) : null
                            })}
                            {/* Today marker */}
                            {todayPct !== null && (
                              <div style={{ position: 'absolute', left: `${todayPct}%`, top: 0, bottom: 0, borderLeft: '2px dashed #94a3b8', zIndex: 2 }} />
                            )}
                            {/* Item bar */}
                            <div
                              onClick={() => canEdit && openEdit(item)}
                              title={`${item.title}\n${item.start_date} to ${item.end_date}${item.notes ? '\n' + item.notes : ''}`}
                              style={{
                                position: 'absolute',
                                left: `calc(${leftP}% + 2px)`,
                                width: `calc(${widthP}% - 4px)`,
                                top: '6px', bottom: '6px',
                                backgroundColor: itemColor,
                                borderRadius: '4px',
                                cursor: canEdit ? 'pointer' : 'default',
                                display: 'flex', alignItems: 'center', padding: '0 6px',
                                zIndex: 3,
                                boxShadow: '0 1px 2px rgba(0,0,0,0.1)',
                                transition: 'filter 0.1s',
                                minWidth: '4px',
                              }}
                              onMouseEnter={e => { if (canEdit) (e.currentTarget as HTMLDivElement).style.filter = 'brightness(1.1)' }}
                              onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.filter = 'none' }}
                            >
                              <span style={{ fontSize: '11px', color: 'white', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: 0.95 }}>
                                {item.title}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Sales, events and annotations in this campaign */}
                        {isOpen && (
                          <>
                            {item.linked === null ? (
                              <div style={{ padding: '6px 14px 10px 28px', fontSize: '12px', color: '#dc2626', backgroundColor: '#fcfcfd' }}>
                                Could not load the sales and events for this campaign. Reload the page to try again.
                              </div>
                            ) : links.length === 0 && (
                              <div style={{ padding: '6px 14px 10px 28px', fontSize: '12px', color: '#94a3b8', backgroundColor: '#fcfcfd' }}>
                                {removedLinks.length > 0
                                  ? 'Everything found for these dates has been removed from this campaign.'
                                  : 'No sales, events or chart annotations in these dates yet. They will appear here on their own once added.'}
                              </div>
                            )}
                            {links.map(link => {
                              const kind = LINK_KINDS[link.kind]
                              const inYear = link.start_date <= `${year}-12-31` && link.end_date >= `${year}-01-01`
                              const from = dayOfYear(link.start_date, year)
                              const days = dayOfYear(link.end_date, year) - from + 1
                              const info = [kind.label, link.detail, linkDates(link)].filter(Boolean).join(', ')
                              return (
                                <div key={link.key} style={{ display: 'flex', height: '34px', backgroundColor: '#fcfcfd' }}>
                                  <div style={{ width: '180px', flexShrink: 0, padding: '0 6px 0 22px', borderRight: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '6px', boxSizing: 'border-box', minWidth: 0 }} title={`${link.label}\n${info}`}>
                                    <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: kind.color, flexShrink: 0 }} />
                                    <span style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, lineHeight: 1.2 }}>
                                      <span style={{ fontSize: '12px', color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{link.label}</span>
                                      <span style={{ fontSize: '10px', color: '#94a3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{link.detail || kind.label}</span>
                                    </span>
                                    {canEdit && (
                                      <button
                                        type="button"
                                        onClick={() => setLinkRemoved(item.id, link.key, true)}
                                        title="Remove from this campaign"
                                        aria-label={`Remove ${link.label} from this campaign`}
                                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', fontSize: '16px', lineHeight: 1, padding: '4px', flexShrink: 0 }}
                                      >
                                        ×
                                      </button>
                                    )}
                                  </div>
                                  <div style={{ flex: 1, position: 'relative' }}>
                                    {inYear && (
                                      <div
                                        title={`${link.label}\n${info}`}
                                        style={{
                                          position: 'absolute',
                                          left: `calc(${pct(from, year)}% + 2px)`,
                                          width: `calc(${Math.max(pct(days, year), 0.5)}% - 4px)`,
                                          minWidth: '4px',
                                          top: '11px', height: '12px',
                                          backgroundColor: kind.color, opacity: 0.55, borderRadius: '3px',
                                        }}
                                      />
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                            {removedLinks.length > 0 && (
                              <div style={{ padding: '6px 14px 10px 28px', backgroundColor: '#fcfcfd', fontSize: '12px' }}>
                                <button
                                  type="button"
                                  onClick={() => setShowRemoved(prev => flip(prev, item.id))}
                                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: '12px', color: '#64748b', textDecoration: 'underline' }}
                                >
                                  {showRemoved.has(item.id) ? 'Hide removed' : `Show ${removedLinks.length} removed`}
                                </button>
                                {showRemoved.has(item.id) && removedLinks.map(link => (
                                  <div key={link.key} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px', color: '#94a3b8' }}>
                                    <span><span style={{ textDecoration: 'line-through' }}>{link.label}</span> ({[LINK_KINDS[link.kind].label, link.detail, linkDates(link)].filter(Boolean).join(', ')})</span>
                                    {canEdit && (
                                      <button
                                        type="button"
                                        onClick={() => setLinkRemoved(item.id, link.key, false)}
                                        style={{ padding: '2px 8px', backgroundColor: 'white', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '11px', cursor: 'pointer' }}
                                      >
                                        Add back
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                        </Fragment>
                      )
                    })}
                  </div>
                ))}

                {/* Today legend */}
                {todayPct !== null && (
                  <div style={{ padding: '8px 14px', borderTop: '1px solid #f1f5f9', display: 'flex', gap: '12px', alignItems: 'center' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: '#64748b' }}>
                      <span style={{ display: 'inline-block', width: '16px', height: '2px', borderTop: '2px dashed #94a3b8' }} /> Today
                    </span>
                    <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                      {new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Item count */}
          {items.length > 0 && (
            <p style={{ fontSize: '12px', color: '#94a3b8', margin: '8px 0 0 0' }}>
              {items.length} item{items.length !== 1 ? 's' : ''} planned for {year}
            </p>
          )}
        </div>
      </div>

      {/* Add/Edit Modal */}
      {showModal && (
        <div
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}
          onClick={() => setShowModal(false)}
        >
          <div
            style={{ backgroundColor: 'white', borderRadius: '14px', padding: '28px', width: '500px', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h2 style={{ fontSize: '18px', fontWeight: 700, color: '#1e293b', margin: 0 }}>
                {editingId ? 'Edit Item' : 'Add Planning Item'}
              </h2>
              <button onClick={() => setShowModal(false)} style={{ background: 'none', border: 'none', fontSize: '22px', color: '#94a3b8', cursor: 'pointer' }}>×</button>
            </div>

            {saveError && (
              <div style={{ padding: '10px 14px', backgroundColor: '#fee2e2', color: '#dc2626', borderRadius: '6px', marginBottom: '14px', fontSize: '13px' }}>
                {saveError}
              </div>
            )}

            <div style={{ display: 'grid', gap: '14px' }}>
              {/* Title */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Title *</label>
                <input
                  type="text"
                  value={form.title}
                  onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                  placeholder="e.g. Press release — launch announcement"
                  autoFocus
                  style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                />
              </div>

              {/* Category */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '6px' }}>Category</label>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {CATEGORIES.map(cat => (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setForm(f => ({ ...f, category: cat.key }))}
                      style={{
                        padding: '5px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 500, cursor: 'pointer', border: 'none',
                        backgroundColor: form.category === cat.key ? cat.color : cat.bg,
                        color: form.category === cat.key ? 'white' : cat.color,
                      }}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Game */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Game</label>
                <select
                  value={form.game_id}
                  onChange={e => setForm(f => ({ ...f, game_id: e.target.value }))}
                  style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', backgroundColor: 'white', color: '#1e293b', boxSizing: 'border-box' }}
                >
                  <option value="">All games for this client</option>
                  {games.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <p style={{ fontSize: '11px', color: '#94a3b8', margin: '4px 0 0 0' }}>
                  Sales, platform sale events and chart annotations in these dates are added to the campaign automatically. You can remove any of them.
                </p>
              </div>

              {/* Dates */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Start Date *</label>
                  <input
                    type="date"
                    value={form.start_date}
                    onChange={e => setForm(f => ({ ...f, start_date: e.target.value, end_date: f.end_date < e.target.value ? e.target.value : f.end_date }))}
                    style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>End Date</label>
                  <input
                    type="date"
                    value={form.end_date}
                    min={form.start_date}
                    onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))}
                    style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              {/* Color override */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>
                  Color override
                  <span style={{ fontSize: '11px', color: '#94a3b8', marginLeft: '6px' }}>optional — defaults to category color</span>
                </label>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  {['#b8232f', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#ea580c'].map(c => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setForm(f => ({ ...f, color: f.color === c ? '' : c }))}
                      style={{
                        width: '24px', height: '24px', borderRadius: '50%', backgroundColor: c, border: 'none', cursor: 'pointer',
                        outline: form.color === c ? `2px solid ${c}` : 'none',
                        outlineOffset: '2px',
                      }}
                    />
                  ))}
                  {form.color && (
                    <button type="button" onClick={() => setForm(f => ({ ...f, color: '' }))} style={{ fontSize: '12px', color: '#94a3b8', background: 'none', border: 'none', cursor: 'pointer' }}>
                      ✕ clear
                    </button>
                  )}
                </div>
              </div>

              {/* Notes */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '4px' }}>Notes</label>
                <textarea
                  value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="Additional details, links, contacts..."
                  rows={3}
                  style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '13px', boxSizing: 'border-box', resize: 'vertical' }}
                />
              </div>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '20px', paddingTop: '16px', borderTop: '1px solid #f1f5f9' }}>
              <div>
                {editingId && (
                  <button
                    onClick={() => handleDelete(editingId)}
                    disabled={saving}
                    style={{ padding: '8px 14px', backgroundColor: 'white', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '6px', fontSize: '13px', cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1 }}
                  >
                    Delete
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  onClick={() => setShowModal(false)}
                  style={{ padding: '8px 18px', backgroundColor: 'white', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '14px', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  style={{ padding: '8px 22px', backgroundColor: '#b8232f', color: 'white', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: 600, cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1 }}
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Add Item'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
