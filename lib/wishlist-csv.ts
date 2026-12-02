/**
 * Parser for wishlist CSVs. Columns are matched by header name because the
 * Steamworks export has a "Game" column after the date:
 *   DateLocal,Game,Adds,Deletes,PurchasesAndActivations,Gifts
 * Reading it by position shifted every number one column to the right.
 */

export interface WishlistCsvRow {
  date: string
  additions: number
  deletions: number
  purchases_and_activations: number
  gifts: number
  total_wishlists: number | null
}

function splitLine(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cell += '"'; i++ }
      else quoted = !quoted
    } else if (ch === delimiter && !quoted) {
      cells.push(cell.trim()); cell = ''
    } else cell += ch
  }
  cells.push(cell.trim())
  return cells
}

const normalise = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '')

function toInt(value: string | undefined): number | null {
  if (value === undefined) return null
  const n = parseInt(value.replace(/[,\s]/g, ''), 10)
  return Number.isNaN(n) ? null : Math.abs(n)
}

export function parseWishlistCsv(text: string): { rows: WishlistCsvRow[]; error?: string } {
  let lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim())
  let delimiter = ','
  const sep = /^"?sep=(.)"?$/i.exec(lines[0]?.trim() || '')
  if (sep) { delimiter = sep[1]; lines = lines.slice(1) }

  // The header may sit below a title line or two
  const headerAt = lines.slice(0, 10).findIndex(l => {
    const cells = splitLine(l, delimiter).map(normalise)
    return cells.some(c => c.startsWith('date')) && cells.length > 1
  })

  // Without a header: Date, Additions, Deletions, Purchases, Gifts, Total
  let columns = { date: 0, additions: 1, deletions: 2, purchases: 3, gifts: 4, total: 5 }

  if (headerAt >= 0) {
    const header = splitLine(lines[headerAt], delimiter).map(normalise)
    const find = (...tests: RegExp[]) => header.findIndex(h => tests.some(t => t.test(h)))
    columns = {
      date: find(/^date/),
      additions: find(/^adds$/, /addition/, /^wishlistadds/),
      deletions: find(/delet/),
      purchases: find(/purchase/, /activation/),
      gifts: find(/gift/),
      total: find(/^total/, /outstanding/, /balance/),
    }
    if (columns.additions < 0 || columns.deletions < 0) {
      return { rows: [], error: 'Could not find the "Adds" and "Deletes" columns in this CSV. Use the wishlist export from Steamworks.' }
    }
    lines = lines.slice(headerAt + 1)
  }

  // One row per date: the table is unique on (game, date)
  const byDate = new Map<string, WishlistCsvRow>()
  for (const line of lines) {
    const cells = splitLine(line, delimiter)
    if (cells.length < 2) continue
    const date = new Date(cells[columns.date])
    if (Number.isNaN(date.getTime())) continue
    const day = date.toISOString().split('T')[0]
    byDate.set(day, {
      date: day,
      additions: toInt(cells[columns.additions]) ?? 0,
      deletions: toInt(cells[columns.deletions]) ?? 0,
      purchases_and_activations: toInt(cells[columns.purchases]) ?? 0,
      gifts: toInt(cells[columns.gifts]) ?? 0,
      total_wishlists: toInt(cells[columns.total]),
    })
  }
  return { rows: Array.from(byDate.values()) }
}
