'use client'

/**
 * Platform wide sales (feedback card 111): a sale a platform runs for many
 * clients is stored once as a platform event. Products join it by getting a
 * normal sale with the same dates, now or later, so clients added afterwards
 * can still be included.
 *
 * The platform sale itself holds no client data. The participating sales come
 * from the caller's own sales list, which row level security already limits.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { addDays, format } from 'date-fns'
import * as XLSX from 'xlsx'
import PasteSchedule from './PasteSchedule'
import { isDenied, stageLabel } from '@/lib/sale-stage'
import { Client, Platform, PlatformEvent, Product, Game, Sale, SaleWithDetails } from '@/lib/types'
import { validateSale } from '@/lib/validation'
import { takesPart } from '@/lib/platform-sales'
import { computeSaleTemporalStatus, getTemporalStatusColor, getTemporalStatusLabel, isValidPlanningDate, normalizeToLocalDate } from '@/lib/dateUtils'
import styles from './PlatformSales.module.css'

type ProductWithGame = Product & { game: Game & { client: Client } }

interface Props {
  platformEvents: PlatformEvent[]
  platforms: Platform[]
  sales: SaleWithDetails[]
  products: ProductWithGame[]
  filterClientId: string
  filterGameId: string
  filterProductId: string
  canEdit: boolean
  /** True while a saved calendar version is on screen: live sales must not change then */
  viewingVersion: boolean
  onAddSales: (sales: Omit<Sale, 'id' | 'created_at'>[]) => Promise<void>
  /** Saves a change to one product sale, with undo */
  onUpdateSale: (saleId: string, updates: Partial<Sale>) => Promise<void>
  onEventsChanged: () => Promise<void> | void
}

const emptyForm = { platform_id: '', name: '', start_date: '', end_date: '', requires_cooldown: true, notes: '' }

const day = (d: string) => format(normalizeToLocalDate(d), 'MMM d, yyyy')

/** A sale lasts at least a day: it ends the day after it starts, or later */
const saleEndFor = (event: PlatformEvent) =>
  event.end_date > event.start_date ? event.end_date : format(addDays(normalizeToLocalDate(event.start_date), 1), 'yyyy-MM-dd')

function saleTypeFor(event: PlatformEvent): NonNullable<Sale['sale_type']> {
  if (event.event_type === 'seasonal') return 'seasonal'
  if (event.event_type === 'festival') return 'festival'
  return event.requires_cooldown ? 'custom' : 'special'
}

function exportPlatformSales(rows: { event: PlatformEvent; joined: SaleWithDetails[] }[], platformById: Map<string, Platform>) {
  const wb = XLSX.utils.book_new()
  const days = (start: string, end: string) => Math.round((normalizeToLocalDate(end).getTime() - normalizeToLocalDate(start).getTime()) / 86400000)
  const events = XLSX.utils.aoa_to_sheet([
    ['Platform', 'Platform sale', 'Start date', 'End date', 'Days', 'Notes', 'Sales included'],
    ...rows.map(({ event, joined }) => [
      platformById.get(event.platform_id)?.name || '', event.name, event.start_date, event.end_date,
      days(event.start_date, event.end_date), event.notes || '', joined.filter(s => !isDenied(s)).length
    ])
  ])
  events['!cols'] = [18, 38, 12, 12, 6, 45, 14].map(wch => ({ wch }))
  XLSX.utils.book_append_sheet(wb, events, 'Platform sales')

  const products = rows.flatMap(({ event, joined }) => joined.map(s => [
    platformById.get(event.platform_id)?.name || '', event.name,
    s.product?.game?.client?.name || '', s.product?.name || '',
    s.start_date, s.end_date,
    s.discount_percentage != null ? `${s.discount_percentage}%` : '',
    s.deadline_date?.slice(0, 10) || '', stageLabel(s), s.comment || s.notes || ''
  ]))
  if (products.length > 0) {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Platform', 'Platform sale', 'Client', 'Product', 'Start date', 'End date', 'Discount %', 'Submission deadline', 'Status', 'Comment'],
      ...products
    ])
    sheet['!cols'] = [18, 38, 20, 28, 12, 12, 10, 18, 11, 35].map(wch => ({ wch }))
    XLSX.utils.book_append_sheet(wb, sheet, 'Products included')
  }

  XLSX.writeFile(wb, `platform_sales_${format(new Date(), 'yyyy-MM-dd')}.xlsx`)
}

/** Discount and submission deadline of one sale, saved when the field is left */
function SaleFields({ sale, editable, onUpdate, onError }: { sale: SaleWithDetails; editable: boolean; onUpdate: Props['onUpdateSale']; onError: (message: string | null) => void }) {
  const savedDiscount = sale.discount_percentage != null ? String(Number(sale.discount_percentage)) : ''
  const savedDeadline = sale.deadline_date?.slice(0, 10) || ''
  const [discount, setDiscount] = useState(savedDiscount)
  const [deadline, setDeadline] = useState(savedDeadline)
  // Follows changes made elsewhere, including undo
  useEffect(() => { setDiscount(savedDiscount) }, [savedDiscount])
  useEffect(() => { setDeadline(savedDeadline) }, [savedDeadline])

  function saveDiscount() {
    const text = discount.trim()
    if (text === savedDiscount) return
    const value = text === '' ? null : Number(text)
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > 100)) {
      onError('Discount must be a whole number from 0 to 100.')
      setDiscount(savedDiscount)
      return
    }
    onError(null)
    onUpdate(sale.id, { discount_percentage: value } as unknown as Partial<Sale>)
  }

  function saveDeadline() {
    if (deadline === savedDeadline) return
    if (deadline && !isValidPlanningDate(deadline)) {
      onError('Please enter a valid deadline date.')
      setDeadline(savedDeadline)
      return
    }
    onError(null)
    onUpdate(sale.id, { deadline_date: deadline || null })
  }

  if (!editable) {
    return (
      <>
        <td>{savedDiscount !== '' ? `${savedDiscount}%` : 'Not set'}</td>
        <td>{savedDeadline ? day(savedDeadline) : 'Not set'}</td>
      </>
    )
  }
  return (
    <>
      <td>
        <span className={styles.discountCell}>
          <input
            className={`${styles.cellInput} ${styles.discountInput}`}
            type="number" min={0} max={100} value={discount} placeholder="Not set"
            aria-label={`Discount for ${sale.product?.name || 'this sale'}`}
            onChange={e => setDiscount(e.target.value)}
            onBlur={saveDiscount}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          />%
        </span>
      </td>
      <td>
        <input
          className={styles.cellInput}
          type="date" value={deadline}
          aria-label={`Submission deadline for ${sale.product?.name || 'this sale'}`}
          onChange={e => setDeadline(e.target.value)}
          onBlur={saveDeadline}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        />
      </td>
    </>
  )
}

export default function PlatformSales({ platformEvents, platforms, sales, products, filterClientId, filterGameId, filterProductId, canEdit, viewingVersion, onAddSales, onUpdateSale, onEventsChanged }: Props) {
  const [showPast, setShowPast] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [showPaste, setShowPaste] = useState(false)
  // Empty means every platform
  const [platformFilter, setPlatformFilter] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  // Blocks a second click that arrives before the disabled button has rendered
  const busy = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [addingId, setAddingId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [discount, setDiscount] = useState('')

  const platformById = useMemo(() => new Map(platforms.map(p => [p.id, p])), [platforms])

  // Nothing ticked under one filter may stay ticked, unseen, under another
  useEffect(() => { setSelected(new Set()) }, [filterClientId, filterGameId, filterProductId])
  // A saved version on screen closes the picker: it writes live sales
  useEffect(() => { if (viewingVersion) { setAddingId(null); setSelected(new Set()) } }, [viewingVersion])

  const filtered = !!(filterClientId || filterGameId || filterProductId)

  const rows = useMemo(() => {
    const list = platformEvents
      .filter(e => showPast || computeSaleTemporalStatus(e.start_date, e.end_date) !== 'ended')
      .filter(e => platformFilter.size === 0 || platformFilter.has(e.platform_id))
      .filter(e => !search.trim() || e.name.toLowerCase().includes(search.trim().toLowerCase()))
      .sort((a, b) => a.start_date.localeCompare(b.start_date))
    // Past sales read newest first
    if (showPast) list.reverse()
    return list.map(event => {
      const joined = sales.filter(s =>
        takesPart(s, event) &&
        (!filterClientId || s.product?.game?.client_id === filterClientId) &&
        (!filterGameId || s.product?.game_id === filterGameId) &&
        (!filterProductId || s.product_id === filterProductId))
      return { event, joined }
    })
  }, [platformEvents, sales, showPast, platformFilter, search, filterClientId, filterGameId, filterProductId])

  // Only platforms that have a platform sale are worth a filter button
  const filterPlatforms = useMemo(() => {
    const used = new Set(platformEvents.map(e => e.platform_id))
    return platforms.filter(p => used.has(p.id))
  }, [platformEvents, platforms])

  function togglePlatformFilter(id: string) {
    setPlatformFilter(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  async function createPlatformSale() {
    if (!isValidPlanningDate(form.start_date) || !isValidPlanningDate(form.end_date)) {
      setError('Please enter valid start and end dates.')
      return
    }
    if (form.end_date <= form.start_date) {
      setError('The end date must be after the start date. For a one day sale, end it the next day.')
      return
    }
    const name = form.name.trim()
    if (platformEvents.some(e => e.platform_id === form.platform_id && e.start_date === form.start_date && e.end_date === form.end_date && e.name.toLowerCase() === name.toLowerCase())) {
      setError('That platform sale already exists with the same platform, name and dates.')
      return
    }
    if (busy.current) return
    busy.current = true
    setSaving(true); setError(null)
    try {
      const res = await fetch('/api/platform-events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, name, event_type: 'custom' })
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save the platform sale')
      const created = await res.json()
      await onEventsChanged()
      // A past one would otherwise be hidden and look as if nothing was saved
      if (computeSaleTemporalStatus(created.start_date, created.end_date) === 'ended') setShowPast(true)
      setForm(emptyForm); setShowForm(false); setOpenId(created.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the platform sale')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  async function deletePlatformSale(event: PlatformEvent) {
    if (!confirm(`Delete the platform sale "${event.name}" for every client? Product sales already created from it stay on the timeline.`)) return
    setSaving(true); setError(null)
    try {
      const res = await fetch(`/api/platform-events?id=${event.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Could not delete the platform sale')
      await onEventsChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the platform sale')
    } finally {
      setSaving(false)
    }
  }

  /** Products that could join, grouped by client, with the reason when one cannot */
  function candidates(event: PlatformEvent, platform: Platform) {
    const groups = new Map<string, { client: string; items: { product: ProductWithGame; blocked: string | null }[] }>()
    for (const product of products) {
      const clientId = product.game?.client_id
      if (!clientId || (filterClientId && clientId !== filterClientId)) continue
      if ((filterGameId && product.game_id !== filterGameId) || (filterProductId && product.id !== filterProductId)) continue
      // Products with a platform list only appear for platforms on that list
      const listed = product.product_platforms
      if (listed && listed.length > 0 && !listed.some(pp => pp.platform_id === event.platform_id)) continue

      const taken = sales.filter(s => s.product_id === product.id && takesPart(s, event))
      let blocked: string | null = taken.length === 0 ? null : taken.every(isDenied) ? 'denied' : 'already in'
      if (!blocked) {
        // Without cooldown rules only a direct overlap still blocks
        const rules = event.requires_cooldown === false ? { ...platform, cooldown_days: 0 } : platform
        const check = validateSale({ product_id: product.id, platform_id: event.platform_id, start_date: event.start_date, end_date: saleEndFor(event), sale_type: saleTypeFor(event) }, sales, rules)
        if (!check.valid) blocked = event.requires_cooldown === false ? 'overlaps another sale' : 'cooldown conflict'
      }
      const group = groups.get(clientId) || { client: product.game.client?.name || 'Unknown client', items: [] }
      group.items.push({ product, blocked })
      groups.set(clientId, group)
    }
    return Array.from(groups.entries()).sort((a, b) => a[1].client.localeCompare(b[1].client))
  }

  function startAdding(eventId: string) {
    setAddingId(eventId); setSelected(new Set()); setDiscount(''); setError(null); setOpenId(eventId)
  }

  function toggle(ids: string[], on: boolean) {
    setSelected(prev => {
      const next = new Set(prev)
      ids.forEach(id => { if (on) next.add(id); else next.delete(id) })
      return next
    })
  }

  /** Ticked products that are visible and still allowed to join right now */
  function chosen(groups: ReturnType<typeof candidates>) {
    return groups.flatMap(([, group]) => group.items.filter(i => !i.blocked && selected.has(i.product.id)).map(i => i.product))
  }

  async function addProducts(event: PlatformEvent, platform: Platform) {
    if (viewingVersion) return
    const pct = discount.trim() === '' ? undefined : Number(discount)
    if (pct !== undefined && (!Number.isInteger(pct) || pct < 0 || pct > 100)) {
      setError('Discount must be a whole number from 0 to 100.')
      return
    }
    const toCreate: Omit<Sale, 'id' | 'created_at'>[] = chosen(candidates(event, platform))
      .map(p => ({
        product_id: p.id,
        platform_id: event.platform_id,
        client_id: p.game.client_id,
        start_date: event.start_date,
        end_date: saleEndFor(event),
        discount_percentage: pct,
        sale_name: event.name,
        sale_type: saleTypeFor(event),
        status: 'planned' as const
      }))
    if (toCreate.length === 0 || busy.current) return
    busy.current = true
    setSaving(true); setError(null)
    try {
      await onAddSales(toCreate)
      setAddingId(null); setSelected(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the sales')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <div>
          <h2 className={styles.title}>Platform sales</h2>
          <p className={styles.hint}>Add a sale a platform runs once, then include products from any client, also clients you add later. The platform sale itself is visible to everyone using the tool.</p>
        </div>
        <div className={styles.headActions}>
          <label className={styles.check}><input type="checkbox" checked={showPast} onChange={e => setShowPast(e.target.checked)} /> Show past</label>
          <button className={styles.secondary} disabled={rows.length === 0} title="Excel file with the platform sales listed below" onClick={() => exportPlatformSales(rows, platformById)}>Export</button>
          {canEdit && <button className={styles.secondary} onClick={() => { setShowPaste(v => !v); setShowForm(false); setError(null) }}>{showPaste ? 'Close' : 'Paste a schedule'}</button>}
          {canEdit && <button className={styles.primary} onClick={() => { setShowForm(v => !v); setShowPaste(false); setError(null) }}>{showForm ? 'Close' : '+ New platform sale'}</button>}
        </div>
      </div>

      {filterPlatforms.length > 0 && (
        <div className={styles.filters}>
          <button type="button" className={`${styles.chip} ${platformFilter.size === 0 ? styles.chipActive : ''}`} onClick={() => setPlatformFilter(new Set())}>All platforms</button>
          {filterPlatforms.map(p => (
            <button key={p.id} type="button" className={`${styles.chip} ${platformFilter.has(p.id) ? styles.chipActive : ''}`} aria-pressed={platformFilter.has(p.id)} onClick={() => togglePlatformFilter(p.id)}>
              <span className={styles.dot} style={{ backgroundColor: p.color_hex || '#666' }} />
              {p.name}
            </button>
          ))}
          <input className={styles.search} type="search" value={search} placeholder="Search by name, e.g. seasonal" onChange={e => setSearch(e.target.value)} />
        </div>
      )}

      {error && <div className={styles.error}>{error}</div>}

      {showPaste && canEdit && (
        <PasteSchedule
          platforms={platforms}
          platformEvents={platformEvents}
          onEventsChanged={onEventsChanged}
          onDone={platformId => {
            setShowPaste(false)
            setSearch('')
            setPlatformFilter(prev => prev.size === 0 || prev.has(platformId) ? prev : new Set([...Array.from(prev), platformId]))
          }}
        />
      )}

      {showForm && (
        <div className={styles.form}>
          <label>Platform
            <select value={form.platform_id} onChange={e => setForm(f => ({ ...f, platform_id: e.target.value }))}>
              <option value="">Choose a platform</option>
              {platforms.filter(p => p.is_active !== false).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>Name
            <input value={form.name} maxLength={200} placeholder="PlayStation Holiday Sale" onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
          </label>
          <label>Start
            <input type="date" value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
          </label>
          <label>End
            <input type="date" value={form.end_date} min={form.start_date || undefined} onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))} />
          </label>
          <label className={styles.wide}>Notes
            <input value={form.notes} maxLength={1000} placeholder="Optional" onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
          </label>
          <label className={styles.check}><input type="checkbox" checked={form.requires_cooldown} onChange={e => setForm(f => ({ ...f, requires_cooldown: e.target.checked }))} /> Normal cooldown rules apply</label>
          <button className={styles.primary} disabled={saving || !form.platform_id || !form.name.trim() || !form.start_date || !form.end_date} onClick={createPlatformSale}>{saving ? 'Saving...' : 'Save platform sale'}</button>
        </div>
      )}

      {rows.length === 0 && (
        <p className={styles.empty}>{platformFilter.size > 0 || search.trim() ? 'No platform sales match this filter.' : showPast ? 'No platform sales yet.' : 'No current or upcoming platform sales. Add one, or tick "Show past".'}</p>
      )}

      {rows.map(({ event, joined }) => {
        const platform = platformById.get(event.platform_id)
        const status = computeSaleTemporalStatus(event.start_date, event.end_date)
        const counted = joined.filter(s => !isDenied(s))
        const clientCount = new Set(counted.map(s => s.product?.game?.client_id)).size
        const nextDeadline = counted.map(s => s.deadline_date).filter((d): d is string => !!d).sort()[0]
        const open = openId === event.id
        const adding = addingId === event.id
        return (
          <div key={event.id} className={styles.card}>
            <div className={styles.cardHead}>
              <button className={styles.cardToggle} onClick={() => setOpenId(open ? null : event.id)} aria-expanded={open}>
                <span className={styles.chevron}>{open ? '▼' : '▶'}</span>
                <span className={styles.dot} style={{ backgroundColor: platform?.color_hex || '#666' }} />
                <span className={styles.cardText}>
                  <strong>{event.name}</strong>
                  <span className={styles.meta}>{platform?.name || 'Unknown platform'} · {day(event.start_date)} to {day(event.end_date)}{nextDeadline ? ` · Deadline ${day(nextDeadline)}` : ''}</span>
                </span>
                <span className={styles.badge} style={{ backgroundColor: getTemporalStatusColor(status) }}>{getTemporalStatusLabel(status)}</span>
                <span className={styles.count}>
                  {counted.length === 0 ? 'No products yet' : `${counted.length} sale${counted.length === 1 ? '' : 's'}, ${clientCount} client${clientCount === 1 ? '' : 's'}`}
                </span>
              </button>
              {canEdit && status !== 'ended' && platform && (
                <button className={styles.secondary} disabled={viewingVersion} title={viewingVersion ? 'Return to the working draft to add products' : undefined} onClick={() => adding ? setAddingId(null) : startAdding(event.id)}>
                  {adding ? 'Cancel' : 'Add products'}
                </button>
              )}
            </div>

            {open && (
              <div className={styles.body}>
                {event.notes && <p className={styles.notes}>{event.notes}</p>}

                {joined.length > 0 ? (
                  <div className={styles.tableScroll}>
                  <table className={styles.table}>
                    <thead><tr><th>Client</th><th>Product</th><th>Dates</th><th>Discount</th><th>Deadline</th><th>Stage</th></tr></thead>
                    <tbody>
                      {[...joined]
                        .sort((a, b) => (a.product?.game?.client?.name || '').localeCompare(b.product?.game?.client?.name || '') || (a.product?.name || '').localeCompare(b.product?.name || ''))
                        .map(s => (
                          <tr key={s.id} className={isDenied(s) ? styles.denied : undefined}>
                            <td>{s.product?.game?.client?.name || 'Unknown'}</td>
                            <td>{s.product?.name || 'Unknown'}</td>
                            <td>{day(s.start_date)} to {day(s.end_date)}</td>
                            <SaleFields sale={s} editable={canEdit && !viewingVersion} onUpdate={onUpdateSale} onError={setError} />
                            <td>
                              {stageLabel(s)}
                              {isDenied(s) && (s.comment || s.notes) ? <span className={styles.deniedReason}>{s.comment || s.notes}</span> : null}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  </div>
                ) : (
                  <p className={styles.empty}>No product on {platform?.name || 'this platform'} has a sale for these dates{filtered ? ' within the current filters' : ''}.</p>
                )}

                {adding && platform && (() => {
                  const groups = candidates(event, platform)
                  const length = Math.round((normalizeToLocalDate(event.end_date).getTime() - normalizeToLocalDate(event.start_date).getTime()) / 86400000) - 1
                  return (
                    <div className={styles.picker}>
                      <h4>Include products{filtered ? ' (current filters only)' : ''}</h4>
                      {platform.max_sale_days && length > platform.max_sale_days ? (
                        <p className={styles.warn}>These dates are longer than the {platform.max_sale_days} day maximum recommended for {platform.name}.</p>
                      ) : null}
                      {groups.length === 0 && <p className={styles.empty}>No products are set up for {platform.name}.</p>}
                      <div className={styles.groups}>
                        {groups.map(([clientId, group]) => {
                          const free = group.items.filter(i => !i.blocked).map(i => i.product.id)
                          const all = free.length > 0 && free.every(id => selected.has(id))
                          return (
                            <div key={clientId} className={styles.group}>
                              <label className={styles.groupName}><input type="checkbox" disabled={free.length === 0} checked={all} onChange={e => toggle(free, e.target.checked)} /> {group.client}</label>
                              {group.items.map(({ product, blocked }) => (
                                <label key={product.id} className={`${styles.item} ${blocked ? styles.blocked : ''}`}>
                                  <input type="checkbox" disabled={!!blocked} checked={!blocked && selected.has(product.id)} onChange={e => toggle([product.id], e.target.checked)} />
                                  <span>{product.name}</span>
                                  {blocked && <em>{blocked}</em>}
                                </label>
                              ))}
                            </div>
                          )
                        })}
                      </div>
                      <div className={styles.pickerFoot}>
                        <label>Discount % <input type="number" min={0} max={100} value={discount} placeholder="Optional" onChange={e => setDiscount(e.target.value)} /></label>
                        <button className={styles.primary} disabled={saving || chosen(groups).length === 0} onClick={() => addProducts(event, platform)}>
                          {saving ? 'Adding...' : `Add ${chosen(groups).length} sale${chosen(groups).length === 1 ? '' : 's'}`}
                        </button>
                      </div>
                    </div>
                  )
                })()}

                {canEdit && !adding && (
                  <button className={styles.link} disabled={saving} onClick={() => deletePlatformSale(event)}>Delete platform sale</button>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
