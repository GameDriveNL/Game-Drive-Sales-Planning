'use client'

import { useState } from 'react'
import { format, parseISO, differenceInDays, startOfMonth, endOfMonth, addMonths, getMonth, getYear, isBefore, isAfter } from 'date-fns'
import PptxGenJS from 'pptxgenjs'
import { SaleWithDetails, Platform, PlatformEvent, Product, Game, Client } from '@/lib/types'
import { CalendarVariation } from '@/lib/sale-calendar-generator'
import { isValidPlanningDate } from '@/lib/dateUtils'
import { isDenied } from '@/lib/sale-stage'
import { exportSalesCsv, exportSalesXlsx } from '@/lib/sales-export'
import styles from './TimelineExportModal.module.css'

export type ExportFormat = 'pptx' | 'xlsx' | 'csv'

/** Both ends included, as yyyy-MM-dd */
export interface ExportRange { from: string; to: string }

interface TimelineExportModalProps {
  onClose: () => void
  /** Already narrowed by the page's client, game, product and platform filters */
  sales: SaleWithDetails[]
  products: (Product & { game: Game & { client: Client } })[]
  platforms: Platform[]
  /** Platform sale events of the platforms selected on the page */
  platformEvents: PlatformEvent[]
  initialFormat: ExportFormat
  /** The dates on screen in the timeline */
  timelineRange: ExportRange
  defaultIncludeEvents: boolean
  /** The page filters in words, so it is clear what the file will contain */
  filterSummary: string
  // Optional: calendar variations from auto-generate
  calendarVariations?: CalendarVariation[]
}

type ViewMode = 'table' | 'timeline'

type ExportSale = (SaleWithDetails | CalendarVariation['sales'][0]) & { eventName?: string }

const FORMAT_LABELS: Record<ExportFormat, string> = { pptx: 'PowerPoint', xlsx: 'Excel', csv: 'CSV' }

function chunk<T>(items: T[], size: number): T[][] {
  const pages: T[][] = []
  for (let i = 0; i < items.length; i += size) pages.push(items.slice(i, i + size))
  return pages
}

interface VariationSelection {
  current: boolean
  maximizeSales: boolean
  eventsOnly: boolean
}

export default function TimelineExportModal({
  onClose,
  sales,
  products,
  platforms,
  platformEvents,
  initialFormat,
  timelineRange,
  defaultIncludeEvents,
  filterSummary,
  calendarVariations = []
}: TimelineExportModalProps) {
  const [exportFormat, setExportFormat] = useState<ExportFormat>(initialFormat)
  const [range, setRange] = useState<ExportRange>(timelineRange)
  const [includeEvents, setIncludeEvents] = useState(defaultIncludeEvents)
  const [viewMode, setViewMode] = useState<ViewMode>('table')
  const [isExporting, setIsExporting] = useState(false)
  const [selectedVariations, setSelectedVariations] = useState<VariationSelection>({
    current: true,
    maximizeSales: false,
    eventsOnly: false
  })
  
  const rangeValid = isValidPlanningDate(range.from) && isValidPlanningDate(range.to) && range.from <= range.to
  const inRange = (item: { start_date: string; end_date: string }) =>
    rangeValid && item.start_date.slice(0, 10) <= range.to && item.end_date.slice(0, 10) >= range.from

  const periodStart = rangeValid ? parseISO(range.from) : new Date()
  const periodEnd = rangeValid ? parseISO(range.to) : new Date()
  
  // Every month the range touches gets its own slides
  const months: Date[] = []
  let current = startOfMonth(periodStart)
  while (current <= periodEnd) {
    months.push(current)
    current = addMonths(current, 1)
  }

  const eventsInRange = includeEvents ? platformEvents.filter(inRange) : []
  const eventRows: ExportSale[] = eventsInRange.map(event => ({
    id: event.id,
    product_id: 'platform-event',
    platform_id: event.platform_id,
    start_date: event.start_date,
    end_date: event.end_date,
    eventName: event.name
  } as unknown as ExportSale))

  const setAllDates = () => {
    const items = [...sales, ...(includeEvents ? platformEvents : [])]
    if (items.length === 0) return
    setRange({
      from: items.reduce((min, i) => (i.start_date < min ? i.start_date : min), items[0].start_date).slice(0, 10),
      to: items.reduce((max, i) => (i.end_date > max ? i.end_date : max), items[0].end_date).slice(0, 10)
    })
  }
  
  // Find variations (may or may not exist)
  const maximizeSalesVariation = calendarVariations.find(v => v.name === 'Maximize Sales')
  const eventsOnlyVariation = calendarVariations.find(v => v.name === 'Events Only')
  
  // Get selected datasets
  const getSelectedDatasets = () => {
    const datasets: { name: string; sales: SaleWithDetails[] | CalendarVariation['sales'] }[] = []
    
    if (selectedVariations.current) {
      // Denied sales never run, so they stay off the slides. Excel and CSV list them with their status.
      datasets.push({ name: 'Current Calendar', sales: sales.filter(s => inRange(s) && (exportFormat !== 'pptx' || !isDenied(s))) })
    }
    if (selectedVariations.maximizeSales && maximizeSalesVariation) {
      datasets.push({ name: 'Maximize Sales', sales: maximizeSalesVariation.sales as unknown as SaleWithDetails[] })
    }
    if (selectedVariations.eventsOnly && eventsOnlyVariation) {
      datasets.push({ name: 'Events Only', sales: eventsOnlyVariation.sales as unknown as SaleWithDetails[] })
    }
    
    return datasets
  }
  
  // Get platform name and color from sale
  const getPlatformInfo = (sale: ExportSale) => {
    if ('platform' in sale && sale.platform) {
      return { id: sale.platform_id, name: sale.platform.name, color: sale.platform.color_hex }
    }
    if ('platform_name' in sale) {
      return { id: sale.platform_id, name: sale.platform_name, color: sale.platform_color }
    }
    const platform = platforms.find(p => p.id === sale.platform_id)
    return { id: sale.platform_id, name: platform?.name || 'Unknown', color: platform?.color_hex || '#666666' }
  }
  
  // Get product name from sale
  const getProductName = (sale: ExportSale) => {
    if (sale.eventName) return 'Platform event'
    if ('product' in sale && sale.product) {
      return sale.product.name
    }
    const product = products.find(p => p.id === sale.product_id)
    return product?.name || 'Unknown'
  }
  
  const getSaleName = (sale: ExportSale) => sale.eventName || sale.sale_name || 'Custom Sale'

  const handleExport = async () => {
    if (!rangeValid) {
      alert('Please choose a valid date range')
      return
    }
    if (exportFormat !== 'pptx') {
      const rows = sales.filter(inRange)
      if (rows.length === 0 && eventsInRange.length === 0) {
        alert('There are no sales in these dates. Widen the date range or change the filters.')
        return
      }
      const filename = `sales_schedule_${range.from}_to_${range.to}.${exportFormat}`
      if (exportFormat === 'xlsx') exportSalesXlsx(rows, platforms, eventsInRange, filename)
      else exportSalesCsv(rows, platforms, eventsInRange, filename)
      return
    }
    await handleExportPPTX()
  }

  const handleExportPPTX = async () => {
    const datasets = getSelectedDatasets()
    if (datasets.length === 0) {
      alert('Please select at least one calendar variation to export')
      return
    }

    // Guard: warn if there is nothing to put on the slides
    const totalSalesCount = datasets.reduce((sum, d) => sum + d.sales.length, 0)
    if (totalSalesCount === 0 && eventRows.length === 0) {
      alert('There are no sales in these dates. Widen the date range or select a different variation.')
      return
    }

    setIsExporting(true)
    
    try {
      const pptx = new PptxGenJS()
      pptx.layout = 'LAYOUT_16x9'
      pptx.title = `Game Drive Sales Calendar ${format(periodStart, 'yyyy')}`
      pptx.author = 'Game Drive Sales Planning Tool'
      
      // Define colors
      const primaryColor = '1f2937'
      const headerBg = '3b82f6'
      const lightGray = 'f9fafb'
      const borderColor = 'e5e7eb'
      
      for (const dataset of datasets) {
        // Title slide for this variation
        const titleSlide = pptx.addSlide()
        titleSlide.addText('Game Drive', {
          x: 0.5, y: 0.3, w: 3, h: 0.5,
          fontSize: 18, fontFace: 'Arial', color: primaryColor, bold: true
        })
        titleSlide.addText('SALES PLANNING', {
          x: 0.5, y: 0.7, w: 3, h: 0.3,
          fontSize: 9, fontFace: 'Arial', color: '6b7280', charSpacing: 2
        })
        titleSlide.addText(`Sales Calendar ${format(periodStart, 'yyyy')}`, {
          x: 0.5, y: 2.2, w: 9, h: 0.8,
          fontSize: 36, fontFace: 'Arial', color: primaryColor, bold: true
        })
        titleSlide.addText(dataset.name, {
          x: 0.5, y: 3.0, w: 9, h: 0.5,
          fontSize: 24, fontFace: 'Arial', color: headerBg
        })
        titleSlide.addText(`${format(periodStart, 'MMM d, yyyy')} to ${format(periodEnd, 'MMM d, yyyy')}`, {
          x: 0.5, y: 3.5, w: 9, h: 0.4,
          fontSize: 14, fontFace: 'Arial', color: '6b7280'
        })
        titleSlide.addText(`Generated ${format(new Date(), 'MMM d, yyyy')}`, {
          x: 7.5, y: 4.8, w: 2, h: 0.3,
          fontSize: 10, fontFace: 'Arial', color: '9ca3af', align: 'right'
        })
        
        // Generate slides for each month
        for (const month of months) {
          const monthStart = startOfMonth(month)
          const monthEnd = endOfMonth(month)
          
          // Get sales that OVERLAP with this month (not just start in it)
          const monthItems = [...(dataset.sales as ExportSale[]), ...eventRows].filter(s => {
            const saleStart = parseISO(s.start_date)
            const saleEnd = parseISO(s.end_date)
            // Sale overlaps with month if: sale starts before month ends AND sale ends after month starts
            return !isAfter(saleStart, monthEnd) && !isBefore(saleEnd, monthStart)
          }).sort((a, b) => new Date(a.start_date).getTime() - new Date(b.start_date).getTime())
          
          if (monthItems.length === 0) continue

          const eventCount = monthItems.filter(s => s.eventName).length
          const salesCount = monthItems.length - eventCount
          // Long months continue on a next slide, so nothing is cut off
          const rowKeyFor = (s: ExportSale) => s.eventName ? `event_${s.platform_id}` : `${s.product_id}_${s.platform_id}`
          const pages = viewMode === 'table'
            ? chunk(monthItems, 10)
            : chunk(Array.from(new Set(monthItems.map(rowKeyFor))), 10).map(keys => monthItems.filter(s => keys.includes(rowKeyFor(s))))

          for (const [pageIndex, monthSales] of Array.from(pages.entries())) {
          const slide = pptx.addSlide()
          
          // Header
          slide.addText('Game Drive', {
            x: 0.3, y: 0.2, w: 2, h: 0.3,
            fontSize: 11, fontFace: 'Arial', color: primaryColor, bold: true
          })
          slide.addText(dataset.name, {
            x: 7, y: 0.2, w: 2.5, h: 0.3,
            fontSize: 10, fontFace: 'Arial', color: '6b7280', align: 'right'
          })
          
          // Month title
          slide.addText(`${format(month, 'MMMM yyyy')}${pages.length > 1 ? ` (${pageIndex + 1}/${pages.length})` : ''}`, {
            x: 0.3, y: 0.6, w: 6, h: 0.5,
            fontSize: 24, fontFace: 'Arial', color: primaryColor, bold: true
          })
          slide.addText(`${salesCount} sale${salesCount === 1 ? '' : 's'}${eventCount > 0 ? `, ${eventCount} platform event${eventCount === 1 ? '' : 's'}` : ''}`, {
            x: 6.5, y: 0.7, w: 3, h: 0.3,
            fontSize: 12, fontFace: 'Arial', color: '6b7280', align: 'right'
          })
          
          // Divider line
          slide.addShape('rect', {
            x: 0.3, y: 1.15, w: 9.2, h: 0.03, fill: { color: headerBg }
          })
          
          if (viewMode === 'table') {
            // TABLE VIEW
            const tableData: PptxGenJS.TableRow[] = [
              // Header row
              [
                { text: 'Product', options: { fill: { color: headerBg }, color: 'ffffff', bold: true, fontSize: 10, fontFace: 'Arial' } },
                { text: 'Sale name', options: { fill: { color: headerBg }, color: 'ffffff', bold: true, fontSize: 10, fontFace: 'Arial' } },
                { text: 'Platform', options: { fill: { color: headerBg }, color: 'ffffff', bold: true, fontSize: 10, fontFace: 'Arial' } },
                { text: 'Start', options: { fill: { color: headerBg }, color: 'ffffff', bold: true, fontSize: 10, fontFace: 'Arial' } },
                { text: 'End', options: { fill: { color: headerBg }, color: 'ffffff', bold: true, fontSize: 10, fontFace: 'Arial' } },
                { text: 'Days', options: { fill: { color: headerBg }, color: 'ffffff', bold: true, fontSize: 10, fontFace: 'Arial', align: 'center' } },
                { text: 'Discount', options: { fill: { color: headerBg }, color: 'ffffff', bold: true, fontSize: 10, fontFace: 'Arial', align: 'center' } }
              ]
            ]
            
            for (const sale of monthSales) {
              // end_date is start_date + duration (feedback card 3deb3317), not
              // duration - 1, so the nominal day count is the raw difference.
              const days = differenceInDays(parseISO(sale.end_date), parseISO(sale.start_date))
              const platformInfo = getPlatformInfo(sale)
              const productName = getProductName(sale)
              
              tableData.push([
                { text: productName, options: { fontSize: 9, fontFace: 'Arial', color: primaryColor } },
                { text: getSaleName(sale), options: { fontSize: 9, fontFace: 'Arial', color: primaryColor } },
                { text: platformInfo.name, options: { fontSize: 9, fontFace: 'Arial', color: platformInfo.color.replace('#', ''), bold: true } },
                { text: format(parseISO(sale.start_date), 'MMM d'), options: { fontSize: 9, fontFace: 'Arial', color: '4b5563' } },
                { text: format(parseISO(sale.end_date), 'MMM d'), options: { fontSize: 9, fontFace: 'Arial', color: '4b5563' } },
                { text: String(days), options: { fontSize: 9, fontFace: 'Arial', color: primaryColor, align: 'center' } },
                { text: sale.discount_percentage ? `${sale.discount_percentage}%` : '', options: { fontSize: 10, fontFace: 'Arial', color: '059669', bold: true, align: 'center' } }
              ])
            }
            
            slide.addTable(tableData, {
              x: 0.3, y: 1.3, w: 9.2,
              colW: [2.0, 2.3, 1.5, 0.85, 0.85, 0.7, 1.0],
              border: { pt: 0.5, color: borderColor },
              fontFace: 'Arial',
              autoPage: false
            })
          } else {
            // TIMELINE VIEW - Group by Product + Platform (separate rows)
            const daysInMonth = new Date(getYear(month), getMonth(month) + 1, 0).getDate()
            const timelineWidth = 9.2
            const labelWidth = 2.2
            const chartWidth = timelineWidth - labelWidth
            const dayWidth = chartWidth / daysInMonth
            const timelineX = 0.3
            const chartX = timelineX + labelWidth
            const timelineY = 1.4
            
            // Day headers
            for (let day = 1; day <= daysInMonth; day += 3) {
              slide.addText(String(day), {
                x: chartX + (day - 1) * dayWidth,
                y: timelineY - 0.25,
                w: dayWidth * 3,
                h: 0.2,
                fontSize: 7,
                fontFace: 'Arial',
                color: '9ca3af',
                align: 'left'
              })
            }
            
            // Group sales by product+platform combination for separate rows
            const salesByRow: { [key: string]: { productName: string; platformInfo: { name: string; color: string }; sales: typeof monthSales } } = {}
            for (const sale of monthSales) {
              const productName = getProductName(sale)
              const platformInfo = getPlatformInfo(sale)
              const rowKey = rowKeyFor(sale)
              
              if (!salesByRow[rowKey]) {
                salesByRow[rowKey] = {
                  productName,
                  platformInfo: { name: platformInfo.name, color: platformInfo.color },
                  sales: []
                }
              }
              salesByRow[rowKey].sales.push(sale)
            }
            
            const rowHeight = 0.32
            const rowsToShow = Object.values(salesByRow)
            const gridHeight = rowsToShow.length * rowHeight
            
            // Timeline grid background
            slide.addShape('rect', {
              x: chartX, y: timelineY, w: chartWidth, h: gridHeight,
              fill: { color: lightGray },
              line: { color: borderColor, pt: 0.5 }
            })
            
            // Week dividers
            for (let day = 7; day < daysInMonth; day += 7) {
              slide.addShape('rect', {
                x: chartX + day * dayWidth, y: timelineY, w: 0.01, h: gridHeight,
                fill: { color: 'cccccc' }
              })
            }
            
            // Draw rows
            let rowIndex = 0
            for (const row of rowsToShow) {
              const rowY = timelineY + rowIndex * rowHeight
              
              // Row background (alternating)
              if (rowIndex % 2 === 1) {
                slide.addShape('rect', {
                  x: chartX, y: rowY, w: chartWidth, h: rowHeight,
                  fill: { color: 'f3f4f6' }
                })
              }
              
              // Product + Platform label
              const labelText = `${row.productName.substring(0, 12)}${row.productName.length > 12 ? '…' : ''}`
              slide.addText(labelText, {
                x: timelineX, y: rowY, w: labelWidth - 0.6, h: rowHeight,
                fontSize: 7, fontFace: 'Arial', color: primaryColor, valign: 'middle'
              })
              
              // Platform badge
              slide.addShape('roundRect', {
                x: timelineX + labelWidth - 0.55, y: rowY + 0.06, w: 0.5, h: rowHeight - 0.12,
                fill: { color: row.platformInfo.color.replace('#', '') },
                rectRadius: 0.02
              })
              slide.addText(row.platformInfo.name.substring(0, 2).toUpperCase(), {
                x: timelineX + labelWidth - 0.55, y: rowY + 0.06, w: 0.5, h: rowHeight - 0.12,
                fontSize: 6, fontFace: 'Arial', color: 'ffffff', bold: true,
                align: 'center', valign: 'middle'
              })
              
              // Sale blocks for this row
              for (const sale of row.sales) {
                const saleStart = parseISO(sale.start_date)
                const saleEnd = parseISO(sale.end_date)
                
                // Clip sale to month boundaries
                const visibleStart = isBefore(saleStart, monthStart) ? monthStart : saleStart
                const visibleEnd = isAfter(saleEnd, monthEnd) ? monthEnd : saleEnd
                
                const startDay = visibleStart.getDate()
                const endDay = visibleEnd.getDate()
                const visibleDays = endDay - startDay + 1
                
                // Skip very small slivers (less than 2 days visible)
                if (visibleDays < 2) continue
                
                const blockX = chartX + (startDay - 1) * dayWidth
                const blockW = visibleDays * dayWidth
                const blockY = rowY + 0.04
                const blockH = rowHeight - 0.08
                
                // Sale block with rounded corners; platform events are drawn lighter
                slide.addShape('roundRect', {
                  x: blockX, y: blockY, w: Math.max(blockW, 0.1), h: blockH,
                  fill: { color: row.platformInfo.color.replace('#', ''), transparency: sale.eventName ? 45 : 0 },
                  rectRadius: 0.02
                })
                
                // Sale name and discount on the block, as far as there is room
                const discount = sale.discount_percentage ? `${sale.discount_percentage}%` : ''
                const label = blockW > 1 ? [getSaleName(sale), discount].filter(Boolean).join(' ') : discount
                if (label && blockW > 0.4) {
                  slide.addText(label, {
                    x: blockX, y: blockY, w: blockW, h: blockH,
                    fontSize: 6, fontFace: 'Arial', color: 'ffffff', bold: true,
                    align: 'center', valign: 'middle'
                  })
                }
              }
              
              rowIndex++
            }
          }
          
          // Footer
          slide.addText('Generated by Game Drive Sales Planning Tool', {
            x: 0.3, y: 5.0, w: 6, h: 0.2,
            fontSize: 8, fontFace: 'Arial', color: '9ca3af', italic: true
          })
          }
        }
      }
      
      // Save the file
      const fileName = `GameDrive_Sales_Calendar_${format(new Date(), 'yyyy-MM-dd_HH-mm')}.pptx`
      await pptx.writeFile({ fileName })
      
    } catch (err) {
      console.error('Export failed:', err)
      alert('Export failed. Please try again.')
    } finally {
      setIsExporting(false)
    }
  }
  
  const selectedCount = Object.values(selectedVariations).filter(Boolean).length
  const selectedDatasets = getSelectedDatasets()
  const totalSelectedSales = selectedDatasets.reduce((sum, d) => sum + d.sales.length, 0)

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <div className={styles.header}>
          <h2>Export sales</h2>
          <button className={styles.closeBtn} onClick={onClose}>×</button>
        </div>
        
        <div className={styles.exportOptions}>
          <div className={styles.optionGroup}>
            <label className={styles.optionLabel}>File type</label>
            <div className={styles.viewToggle}>
              {(Object.keys(FORMAT_LABELS) as ExportFormat[]).map(f => (
                <button
                  key={f}
                  className={`${styles.viewBtn} ${exportFormat === f ? styles.viewBtnActive : ''}`}
                  onClick={() => setExportFormat(f)}
                >
                  {FORMAT_LABELS[f]}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.optionGroup}>
            <label className={styles.optionLabel}>Dates</label>
            <div className={styles.dateInputs}>
              <label>From
                <input type="date" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} />
              </label>
              <label>To
                <input type="date" value={range.to} min={range.from || undefined} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} />
              </label>
            </div>
            <div className={styles.rangePresets}>
              <button type="button" onClick={() => setRange(timelineRange)}>Dates shown in the timeline</button>
              <button type="button" onClick={setAllDates}>All dates</button>
            </div>
            <p className={styles.optionHint}>
              {rangeValid ? 'Sales that run on any day in this range are included.' : 'Choose a start date and an end date on or after it.'}
            </p>
          </div>

          <div className={styles.optionGroup}>
            <label className={styles.optionLabel}>Contents</label>
            <label className={styles.checkbox}>
              <input type="checkbox" checked={includeEvents} onChange={e => setIncludeEvents(e.target.checked)} />
              <span className={styles.checkboxLabel}>
                <strong>Include platform sale events</strong>
                <span className={styles.checkboxMeta}>
                  {includeEvents
                    ? `${eventsInRange.length} event${eventsInRange.length === 1 ? '' : 's'} on the selected platforms in these dates`
                    : 'For example the Steam seasonal sales'}
                </span>
              </span>
            </label>
            <p className={styles.optionHint}>Filters applied: {filterSummary}</p>
          </div>

          {exportFormat === 'pptx' && <>
          {/* View Mode Selection */}
          <div className={styles.optionGroup}>
            <label className={styles.optionLabel}>View Mode</label>
            <div className={styles.viewToggle}>
              <button 
                className={`${styles.viewBtn} ${viewMode === 'table' ? styles.viewBtnActive : ''}`}
                onClick={() => setViewMode('table')}
              >
                📊 Table View
              </button>
              <button 
                className={`${styles.viewBtn} ${viewMode === 'timeline' ? styles.viewBtnActive : ''}`}
                onClick={() => setViewMode('timeline')}
              >
                📅 Timeline View
              </button>
            </div>
            <p className={styles.optionHint}>
              {viewMode === 'table' 
                ? 'Clean table with Product, Platform, Dates, and Discount columns'
                : 'Visual Gantt-style timeline with colored sale blocks'
              }
            </p>
          </div>
          
          {/* Calendar Variation Selection */}
          <div className={styles.optionGroup}>
            <label className={styles.optionLabel}>Calendar Variations to Export</label>
            <div className={styles.checkboxGroup}>
              {/* Current Calendar - always available */}
              <label className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={selectedVariations.current}
                  onChange={(e) => setSelectedVariations(prev => ({ ...prev, current: e.target.checked }))}
                />
                <span className={styles.checkboxLabel}>
                  <strong>Current Calendar</strong>
                  <span className={styles.checkboxMeta}>{sales.filter(s => inRange(s) && !isDenied(s)).length} sales</span>
                </span>
              </label>

              {/* Maximize Sales */}
              <label className={`${styles.checkbox} ${!maximizeSalesVariation ? styles.checkboxDisabled : ''}`}>
                <input
                  type="checkbox"
                  checked={selectedVariations.maximizeSales}
                  disabled={!maximizeSalesVariation}
                  onChange={(e) => setSelectedVariations(prev => ({ ...prev, maximizeSales: e.target.checked }))}
                />
                <span className={styles.checkboxLabel}>
                  <strong>Maximize Sales</strong>
                  <span className={styles.checkboxMeta}>
                    {maximizeSalesVariation
                      ? `${maximizeSalesVariation.stats.totalSales} sales • ${maximizeSalesVariation.stats.percentageOnSale}% on sale`
                      : 'Generate calendar first'
                    }
                  </span>
                </span>
              </label>

              {/* Events Only */}
              <label className={`${styles.checkbox} ${!eventsOnlyVariation ? styles.checkboxDisabled : ''}`}>
                <input
                  type="checkbox"
                  checked={selectedVariations.eventsOnly}
                  disabled={!eventsOnlyVariation}
                  onChange={(e) => setSelectedVariations(prev => ({ ...prev, eventsOnly: e.target.checked }))}
                />
                <span className={styles.checkboxLabel}>
                  <strong>Events Only</strong>
                  <span className={styles.checkboxMeta}>
                    {eventsOnlyVariation
                      ? `${eventsOnlyVariation.stats.totalSales} sales • ${eventsOnlyVariation.stats.percentageOnSale}% on sale`
                      : 'Generate calendar first'
                    }
                  </span>
                </span>
              </label>
            </div>
          </div>
          
          </>}

          <div className={styles.exportInfo}>
            {exportFormat === 'pptx' && (
              <div className={styles.infoItem}>
                <span className={styles.infoIcon}>📄</span>
                <span>Slides per month with sales, {selectedCount} variation{selectedCount !== 1 ? 's' : ''} selected</span>
              </div>
            )}
            <div className={styles.infoItem}>
              <span className={styles.infoIcon}>📅</span>
              <span>{rangeValid ? `${format(periodStart, 'MMM d, yyyy')} to ${format(periodEnd, 'MMM d, yyyy')}` : 'No valid dates chosen'}</span>
            </div>
          </div>

          {/* Empty sales warning */}
          {rangeValid && (exportFormat !== 'pptx' || selectedCount > 0) && (exportFormat === 'pptx' ? totalSelectedSales : sales.filter(inRange).length) === 0 && (
            <div style={{ padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', color: '#dc2626', fontSize: '13px', marginTop: '12px' }}>
              There are <strong>0 sales</strong> in these dates with the current filters. Widen the dates or change the filters.
            </div>
          )}
        </div>
        
        <div className={styles.footer}>
          <button className={styles.cancelBtn} onClick={onClose}>
            Cancel
          </button>
          <button 
            className={styles.exportBtn}
            onClick={handleExport}
            disabled={isExporting || !rangeValid || (exportFormat === 'pptx' && selectedCount === 0)}
          >
            {isExporting ? '⏳ Generating...' : `📥 Export ${FORMAT_LABELS[exportFormat]}`}
          </button>
        </div>
      </div>
    </div>
  )
}
