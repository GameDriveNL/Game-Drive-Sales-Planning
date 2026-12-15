'use client'

import { useState, useEffect, useRef } from 'react'
import { format, addDays, differenceInDays } from 'date-fns'
import { Sale, Platform, Product, Game, Client, SaleWithDetails } from '@/lib/types'
import { validateSale } from '@/lib/validation'
import { normalizeToLocalDate, calculateCooldownEnd } from '@/lib/dateUtils'

// B3/B4: use normalizeToLocalDate everywhere so dates stay in the user's
// local timezone instead of shifting to UTC midnight (which causes the
// "7PM CEST off-by-one" symptom)
const parseISO = normalizeToLocalDate
import SalePredictionPanel from './SalePredictionPanel'
import { flagsForStatus, statusForFlags, isDenied } from '@/lib/sale-stage'
import styles from './AddSaleModal.module.css'

interface EditSaleModalProps {
  sale: SaleWithDetails
  products: (Product & { game: Game & { client: Client } })[]
  platforms: Platform[]
  existingSales: SaleWithDetails[]
  onSave: (saleId: string, updates: Partial<Sale>) => Promise<void>
  onDelete: (saleId: string) => Promise<void>
  onDuplicate?: (sale: SaleWithDetails) => void
  onClose: () => void
}

type SaleType = 'custom' | 'seasonal' | 'festival' | 'special'
type SaleStatus = 'planned' | 'submitted' | 'confirmed' | 'live' | 'ended'

export default function EditSaleModal({
  sale,
  products,
  platforms,
  existingSales,
  onSave,
  onDelete,
  onDuplicate,
  onClose
}: EditSaleModalProps) {
  const [productId, setProductId] = useState(sale.product_id)
  const [platformId, setPlatformId] = useState(sale.platform_id)
  const [startDate, setStartDate] = useState(sale.start_date)
  const [duration, setDuration] = useState(
    differenceInDays(parseISO(sale.end_date), parseISO(sale.start_date))
  )
  const [endDate, setEndDate] = useState(sale.end_date)
  const [discountPercentage, setDiscountPercentage] = useState(sale.discount_percentage || 50)
  const [saleName, setSaleName] = useState(sale.sale_name || '')
  const [saleType, setSaleType] = useState<SaleType>(sale.sale_type || 'custom')
  const [status, setStatus] = useState<SaleStatus>(sale.status || 'planned')
  const [goalType, setGoalType] = useState<'acquisition' | 'visibility' | 'event' | 'revenue' | ''>(
    sale.goal_type || ''
  )
  const [notes, setNotes] = useState(sale.notes || '')
  // New fields matching client's Excel workflow
  const [isCampaign, setIsCampaign] = useState(sale.is_campaign || false)
  const [isSubmitted, setIsSubmitted] = useState(sale.is_submitted || false)
  const [isConfirmed, setIsConfirmed] = useState(sale.is_confirmed || false)
  const [comment, setComment] = useState(sale.comment || '')
  // Denied by the platform. Kept apart from status, so undoing a denial restores the old stage
  const [denied, setDenied] = useState(isDenied(sale))
  
  const [saving, setSaving] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [durationWarning, setDurationWarning] = useState<string | null>(null)
  const [discountWarning, setDiscountWarning] = useState<string | null>(null)

  const selectedPlatform = platforms.find(p => p.id === platformId)
  const isSteamPlatform = selectedPlatform?.name?.toLowerCase().includes('steam') ?? false

  // Calculate cooldown end date
  const cooldownEndDate = endDate && selectedPlatform
    ? format(calculateCooldownEnd(parseISO(endDate), selectedPlatform.cooldown_days), 'yyyy-MM-dd')
    : ''

  // Find previous sale end date for this product/platform
  const prevSaleEndDate = (() => {
    if (!productId || !platformId || !startDate) return sale.prev_sale_end_date || null
    const relevantSales = existingSales.filter(s => 
      s.product_id === productId && 
      s.platform_id === platformId &&
      s.end_date < startDate &&
      s.id !== sale.id
    ).sort((a, b) => new Date(b.end_date).getTime() - new Date(a.end_date).getTime())
    return relevantSales.length > 0 ? relevantSales[0].end_date : null
  })()

  // Handle start date change - keep duration, update end date
  const handleStartDateChange = (newStartDate: string) => {
    setStartDate(newStartDate)
    if (newStartDate) {
      const newEndDate = format(addDays(parseISO(newStartDate), duration), 'yyyy-MM-dd')
      setEndDate(newEndDate)
    }
  }

  // Handle duration change - update end date
  const handleDurationChange = (newDuration: number) => {
    const clampedDuration = Math.max(1, newDuration)
    setDuration(clampedDuration)
    if (startDate) {
      const newEndDate = format(addDays(parseISO(startDate), clampedDuration), 'yyyy-MM-dd')
      setEndDate(newEndDate)
    }
  }

  // Handle end date change - update duration
  const handleEndDateChange = (newEndDate: string) => {
    setEndDate(newEndDate)
    if (startDate && newEndDate) {
      const newDuration = differenceInDays(parseISO(newEndDate), parseISO(startDate))
      setDuration(Math.max(1, newDuration))
    }
  }

  // Check duration warning (soft limit)
  // Compare using exclusive day count (matching Excel =DAYS() formula / platform conventions)
  // e.g. Jan 15 to Jan 28 = DAYS() returns 13, our inclusive duration = 14
  useEffect(() => {
    const exclusiveDays = duration - 1
    if (selectedPlatform && exclusiveDays > selectedPlatform.max_sale_days) {
      setDurationWarning(`Exceeds platform recommendation of ${selectedPlatform.max_sale_days} days (${duration} days inclusive, ${exclusiveDays} days Excel-style)`)
    } else {
      setDurationWarning(null)
    }
  }, [selectedPlatform, duration])
  
  // Check discount warnings (historical max + platform bounds)
  useEffect(() => {
    const warnings: string[] = []

    // Historical max discount for this product+platform (exclude current sale)
    if (productId && platformId) {
      const historicalSales = existingSales.filter(s =>
        s.product_id === productId &&
        s.platform_id === platformId &&
        s.id !== sale.id &&
        s.discount_percentage != null
      )
      if (historicalSales.length > 0) {
        const maxHistorical = Math.max(...historicalSales.map(s => s.discount_percentage || 0))
        if (discountPercentage > maxHistorical) {
          warnings.push(`Highest discount ever for this product/platform was ${maxHistorical}%`)
        }
      }
    }

    // Platform min/max discount bounds
    if (selectedPlatform) {
      if (selectedPlatform.min_discount_percent && discountPercentage < selectedPlatform.min_discount_percent) {
        warnings.push(`Below ${selectedPlatform.name} minimum of ${selectedPlatform.min_discount_percent}%`)
      }
      if (selectedPlatform.max_discount_percent && discountPercentage > selectedPlatform.max_discount_percent) {
        warnings.push(`Exceeds ${selectedPlatform.name} maximum of ${selectedPlatform.max_discount_percent}%`)
      }
    }

    setDiscountWarning(warnings.length > 0 ? warnings.join(' · ') : null)
  }, [productId, platformId, discountPercentage, existingSales, selectedPlatform, sale.id])

  // Validate on change
  useEffect(() => {
    if (!productId || !platformId || !startDate || !endDate || denied) {
      setValidationError(null)
      return
    }

    const platform = platforms.find(p => p.id === platformId)
    if (!platform) return

    const validation = validateSale(
      {
        product_id: productId,
        platform_id: platformId,
        start_date: startDate,
        end_date: endDate,
        sale_type: saleType
      },
      existingSales,
      platform,
      sale.id // Exclude current sale from validation
    )
    
    setValidationError(validation.valid ? null : validation.message || 'Conflicts with existing sale or cooldown')
  }, [productId, platformId, startDate, endDate, saleType, denied, existingSales, platforms, sale.id])
  
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    
    if (validationError) return
    if (!productId || !platformId || !startDate) return
    
    setSaving(true)
    
    try {
      await onSave(sale.id, {
        product_id: productId,
        platform_id: platformId,
        start_date: startDate,
        end_date: endDate,
        discount_percentage: discountPercentage,
        sale_name: saleName || 'Custom Sale',
        sale_type: saleType,
        status: status,
        goal_type: goalType || undefined,
        notes: notes || undefined,
        is_campaign: isCampaign,
        is_submitted: isSubmitted,
        is_confirmed: isConfirmed,
        // An emptied comment has to be sent, or the old one would stay
        comment: comment || (sale.comment ? '' : undefined),
        // Only sent when changed, so other submission states are left alone
        ...(denied !== isDenied(sale) ? { submission_status: denied ? 'rejected' : 'draft' } : {}),
        prev_sale_end_date: prevSaleEndDate || undefined
      })
      dirtyRef.current = false
      onClose()
    } catch (err) {
      console.error('Error saving sale:', err)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!confirm('Are you sure you want to delete this sale?')) return
    
    try {
      await onDelete(sale.id)
      onClose()
    } catch (err) {
      console.error('Error deleting sale:', err)
    }
  }

  const handleDuplicate = () => {
    if (onDuplicate) {
      onClose()
      onDuplicate(sale)
    }
  }
  
  // Group products by game for easier selection
  const groupedProducts = products.reduce((acc, product) => {
    const gameName = product.game?.name || 'Unknown Game'
    if (!acc[gameName]) {
      acc[gameName] = []
    }
    acc[gameName].push(product)
    return acc
  }, {} as Record<string, typeof products>)

  // B8/B9: modal close guards
  const overlayMouseDownRef = useRef(false)
  const dirtyRef = useRef(false)
  const [showDiscardBar, setShowDiscardBar] = useState(false)

  const handleClose = () => {
    if (dirtyRef.current) {
      setShowDiscardBar(true) // show inline discard confirmation instead of native dialog
      return
    }
    onClose()
  }

  const handleDiscardConfirm = () => {
    dirtyRef.current = false
    setShowDiscardBar(false)
    onClose()
  }

  return (
    <div
      className={styles.overlay}
      onMouseDown={e => { overlayMouseDownRef.current = e.target === e.currentTarget }}
      onMouseUp={e => {
        if (overlayMouseDownRef.current && e.target === e.currentTarget) handleClose()
        overlayMouseDownRef.current = false
      }}
    >
      <div className={styles.modal} onMouseDown={e => e.stopPropagation()}>
        <div className={styles.header}>
          <h2>Edit Sale</h2>
          <button className={styles.closeBtn} onClick={handleClose}>×</button>
        </div>

        <form onSubmit={handleSubmit} onChange={() => { dirtyRef.current = true }} className={styles.form}>
          {validationError && (
            <div className={styles.error}>
              <span>⚠️ {validationError}</span>
            </div>
          )}
          
          {durationWarning && (
            <div className={styles.warning}>
              <span>⚠️ {durationWarning}</span>
            </div>
          )}
          
          <div className={styles.row}>
            <div className={styles.field}>
              <label>Product *</label>
              <select 
                value={productId} 
                onChange={e => setProductId(e.target.value)}
                required
              >
                <option value="">Select a product...</option>
                {Object.entries(groupedProducts).map(([gameName, prods]) => (
                  <optgroup key={gameName} label={gameName}>
                    {prods.map(product => (
                      <option key={product.id} value={product.id}>
                        {product.name} ({product.product_type})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            
            <div className={styles.field}>
              <label>Platform *</label>
              <select 
                value={platformId} 
                onChange={e => setPlatformId(e.target.value)}
                required
              >
                <option value="">Select a platform...</option>
                {platforms.map(platform => (
                  <option key={platform.id} value={platform.id}>
                    {platform.name} ({platform.cooldown_days}d cooldown)
                  </option>
                ))}
              </select>
            </div>
          </div>
          
          <div className={styles.row}>
            <div className={styles.field}>
              <label>Start Date *</label>
              <input
                type="date"
                value={startDate}
                onChange={e => handleStartDateChange(e.target.value)}
                min="2020-01-01"
                max="2035-12-31"
                required
              />
            </div>
            
            <div className={styles.field}>
              <label>Duration (days)</label>
              <input 
                type="number" 
                value={duration}
                onChange={e => handleDurationChange(parseInt(e.target.value) || 1)}
                min={1}
              />
              {selectedPlatform && (
                <span className={styles.hint}>Recommended: {selectedPlatform.max_sale_days} days max</span>
              )}
            </div>
            
            <div className={styles.field}>
              <label>End Date *</label>
              <input
                type="date"
                value={endDate}
                onChange={e => handleEndDateChange(e.target.value)}
                min={startDate}
                max="2035-12-31"
                required
              />
            </div>
          </div>

          {/* End Date is the real-world day the discount turns off (accounts for the 7PM CEST changeover) — feedback card 3deb3317 */}
          {startDate && endDate && (
            <div style={{ display: 'block', marginTop: '-6px', marginBottom: '10px', fontSize: '12px', color: '#64748b' }}>
              🟢 Live {format(parseISO(startDate), 'd MMM')} – {format(parseISO(endDate), 'd MMM yyyy')} ({duration} day{duration === 1 ? '' : 's'}, discount turns off {format(parseISO(endDate), 'd MMM')})
            </div>
          )}

          <div className={styles.row}>
            <div className={styles.field}>
              <label>Discount % *</label>
              <input 
                type="number" 
                value={discountPercentage}
                onChange={e => {
                  const v = parseInt(e.target.value)
                  setDiscountPercentage(isNaN(v) ? 0 : Math.min(v, 95))
                }}
                onBlur={() => {
                  if (discountPercentage < 5) setDiscountPercentage(5)
                }}
                min={5}
                max={95}
                required
              />
              <span className={styles.hint}>5% - 95%</span>
              {discountWarning && (
                <span className={styles.hint} style={{ color: '#b45309', fontWeight: 600 }}>⚠️ {discountWarning}</span>
              )}
            </div>

            <div className={styles.field}>
              <label>Sale Name</label>
              <input
                type="text"
                value={saleName}
                onChange={e => setSaleName(e.target.value)}
                placeholder="Custom Sale"
              />
            </div>
            
            <div className={styles.field}>
              <label>Sale Type</label>
              <select 
                value={saleType} 
                onChange={e => setSaleType(e.target.value as SaleType)}
              >
                <option value="custom">Custom / Regular</option>
                <option value="seasonal">Seasonal (Steam)</option>
                <option value="festival">Festival</option>
                <option value="special">Special Event</option>
              </select>
              {(saleType === 'seasonal' || saleType === 'special') && selectedPlatform?.special_sales_no_cooldown && (
                <span className={styles.hint}>✓ No cooldown for this sale type</span>
              )}
            </div>
          </div>

          {/* AI Prediction Panel */}
          {productId && platformId && (
            <SalePredictionPanel
              productId={productId}
              platformId={platformId}
              clientId={sale.product?.game?.client?.id || ''}
              discountPercentage={discountPercentage}
              durationDays={duration}
              startDate={startDate}
              goalType={goalType || undefined}
            />
          )}

          <div className={styles.row}>
            <div className={styles.field}>
              <label>Status</label>
              <select
                value={denied ? 'denied' : status}
                onChange={e => {
                  if (e.target.value === 'denied') { setDenied(true); return }
                  setDenied(false)
                  const next = e.target.value as SaleStatus
                  const flags = flagsForStatus(next)
                  setStatus(next)
                  if (flags.is_submitted !== undefined) setIsSubmitted(flags.is_submitted)
                  if (flags.is_confirmed !== undefined) setIsConfirmed(flags.is_confirmed)
                }}
              >
                <option value="planned">Drafted</option>
                <option value="submitted">Submitted</option>
                <option value="confirmed">Approved</option>
                <option value="live">Live</option>
                <option value="ended">Ended</option>
                {!sale.id.startsWith('snapshot-') && <option value="denied">Denied</option>}
              </select>
              {denied && (
                <span className={styles.hint}>Shown crossed out. No cooldown, and left out of totals and analysis.</span>
              )}
            </div>

            <div className={styles.field}>
              <label>Goal</label>
              <select 
                value={goalType} 
                onChange={e => setGoalType(e.target.value as typeof goalType)}
              >
                <option value="">Select goal...</option>
                <option value="acquisition">Acquisition</option>
                <option value="visibility">Visibility</option>
                <option value="event">Event</option>
                <option value="revenue">Revenue</option>
              </select>
            </div>
            
            <div className={styles.field}>
              <label>Cooldown Until</label>
              <input
                type="text"
                value={cooldownEndDate ? format(parseISO(cooldownEndDate), 'dd/MM/yyyy') : '-'}
                disabled
                className={styles.disabled}
              />
              {isSteamPlatform && cooldownEndDate && (
                <div style={{ fontSize: '11px', color: '#ca8a04', marginTop: '4px', lineHeight: 1.4 }}>
                  Steam sales change over at <strong>7PM CEST</strong>. Next sale eligible from 7PM on this date.
                </div>
              )}
            </div>
          </div>

          <div className={styles.row}>
            <div className={styles.field}>
              <label>Prev. Sale Ends</label>
              <input 
                type="text" 
                value={prevSaleEndDate ? format(parseISO(prevSaleEndDate), 'dd/MM/yyyy') : '-'}
                disabled
                className={styles.disabled}
              />
            </div>
          </div>

          {/* Checkboxes row */}
          <div className={styles.checkboxRow}>
            <label className={styles.checkboxLabel}>
              <input 
                type="checkbox" 
                checked={isCampaign}
                onChange={e => setIsCampaign(e.target.checked)}
              />
              <span>Campaign?</span>
            </label>
            
            <label className={styles.checkboxLabel}>
              <input 
                type="checkbox" 
                checked={isSubmitted}
                onChange={e => {
                  setIsSubmitted(e.target.checked)
                  setStatus(s => statusForFlags(s, e.target.checked, isConfirmed))
                }}
              />
              <span>Submitted?</span>
            </label>
            
            <label className={styles.checkboxLabel}>
              <input 
                type="checkbox" 
                checked={isConfirmed}
                onChange={e => {
                  setIsConfirmed(e.target.checked)
                  setStatus(s => statusForFlags(s, isSubmitted, e.target.checked))
                }}
              />
              <span>Confirmed?</span>
            </label>
          </div>
          
          <div className={styles.field + ' ' + styles.fullWidth}>
            <label>{denied ? 'Reason it was denied' : 'Comment'}</label>
            <textarea 
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder={denied ? 'Why was this sale denied or skipped?' : 'Any comments about this sale...'}
              rows={2}
            />
          </div>

          <div className={styles.field + ' ' + styles.fullWidth}>
            <label>Internal Notes</label>
            <textarea 
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Internal notes (not exported)..."
              rows={2}
            />
          </div>
          
          {showDiscardBar && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 16px', background: '#fef9c3', borderRadius: '8px', marginBottom: '8px', border: '1px solid #fde68a' }}>
              <span style={{ fontSize: '13px', color: '#92400e', flex: 1 }}>You have unsaved changes. Discard them?</span>
              <button type="button" style={{ padding: '4px 12px', fontSize: '12px', border: '1px solid #d1d5db', borderRadius: '6px', background: '#fff', cursor: 'pointer' }} onClick={() => setShowDiscardBar(false)}>Keep editing</button>
              <button type="button" style={{ padding: '4px 12px', fontSize: '12px', border: 'none', borderRadius: '6px', background: '#ef4444', color: '#fff', cursor: 'pointer', fontWeight: 600 }} onClick={handleDiscardConfirm}>Discard</button>
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.deleteBtn}
              onClick={handleDelete}
            >
              Delete
            </button>
            {onDuplicate && (
              <button
                type="button"
                className={styles.duplicateBtn}
                onClick={handleDuplicate}
              >
                Duplicate
              </button>
            )}
            <button type="button" className={styles.cancelBtn} onClick={handleClose}>
              Cancel
            </button>
            <button
              type="submit"
              className={styles.saveBtn}
              disabled={saving || !!validationError || !productId || !platformId}
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
