/**
 * Excel and CSV export of the sales schedule, used by the Export dialog on the
 * Sales Timeline page. The sale columns match the client's own spreadsheet.
 */
import * as XLSX from 'xlsx'
import { differenceInDays, format } from 'date-fns'
import { calculateCooldownEnd, normalizeToLocalDate } from './dateUtils'
import { isDenied, stageLabel } from './sale-stage'
import type { Platform, PlatformEvent, SaleWithDetails } from './types'

const day = (date: string) => format(normalizeToLocalDate(date), 'dd/MM/yyyy')

// end_date is start_date + duration (card 3deb3317), not duration - 1
const length = (start: string, end: string) => differenceInDays(normalizeToLocalDate(end), normalizeToLocalDate(start))

const HEADERS = [
  'Start date', 'End date', 'Days', 'Platform', 'Cooldown', 'Sale Name',
  'Product', 'Game', 'Client', 'Campaign?', 'Goal', 'Discount %', 'Status',
  'Submitted?', 'Confirmed?', 'Comment', 'Cooldown Until', 'Prev. Sale Stops Date'
]

function saleRows(sales: SaleWithDetails[], platforms: Platform[]): (string | number)[][] {
  return [...sales]
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
    .map(sale => {
      const platform = platforms.find(p => p.id === sale.platform_id)
      return [
        day(sale.start_date),
        day(sale.end_date),
        length(sale.start_date, sale.end_date),
        platform?.name || '',
        platform?.cooldown_days || 0,
        sale.sale_name || 'Custom',
        sale.product?.name || '',
        sale.product?.game?.name || '',
        sale.product?.game?.client?.name || '',
        sale.is_campaign ? 'Yes' : '',
        sale.goal_type || '',
        sale.discount_percentage ? `${sale.discount_percentage}%` : '',
        stageLabel(sale),
        sale.is_submitted ? 'Yes' : '',
        sale.is_confirmed ? 'Yes' : '',
        sale.comment || sale.notes || '',
        isDenied(sale) || !platform || platform.cooldown_days === 0
          ? '-'
          : format(calculateCooldownEnd(sale.end_date, platform.cooldown_days), 'dd/MM/yyyy'),
        sale.prev_sale_end_date ? day(sale.prev_sale_end_date) : ''
      ]
    })
}

const sortedEvents = (events: PlatformEvent[]) =>
  [...events].sort((a, b) => a.start_date.localeCompare(b.start_date))

export function exportSalesXlsx(sales: SaleWithDetails[], platforms: Platform[], events: PlatformEvent[], filename: string) {
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([HEADERS, ...saleRows(sales, platforms)])
  ws['!cols'] = [12, 12, 6, 15, 10, 25, 25, 20, 15, 10, 12, 12, 11, 10, 10, 30, 14, 18].map(wch => ({ wch }))
  XLSX.utils.book_append_sheet(wb, ws, 'Sales Schedule')

  if (events.length > 0) {
    const eventSheet = XLSX.utils.aoa_to_sheet([
      ['Start date', 'End date', 'Days', 'Platform', 'Platform sale', 'Notes'],
      ...sortedEvents(events).map(e => [
        day(e.start_date), day(e.end_date), length(e.start_date, e.end_date),
        platforms.find(p => p.id === e.platform_id)?.name || '', e.name, e.notes || ''
      ])
    ])
    eventSheet['!cols'] = [12, 12, 6, 18, 35, 45].map(wch => ({ wch }))
    XLSX.utils.book_append_sheet(wb, eventSheet, 'Platform Events')
  }

  XLSX.writeFile(wb, filename)
}

export function exportSalesCsv(sales: SaleWithDetails[], platforms: Platform[], events: PlatformEvent[], filename: string) {
  // One table: platform events follow the sales, marked in the Product column
  const eventRows = sortedEvents(events).map(e => [
    day(e.start_date), day(e.end_date), length(e.start_date, e.end_date),
    platforms.find(p => p.id === e.platform_id)?.name || '', '', e.name,
    'Platform event', '', '', '', '', '', '', '', '', e.notes || '', '', ''
  ])
  const csv = [HEADERS, ...saleRows(sales, platforms), ...eventRows]
    .map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n')

  // The byte order mark makes Excel read accents and symbols correctly
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
