/**
 * Parser for wishlist CSVs. Columns are matched by header name because the
 * Steamworks export has a "Game" column after the date:
 *   DateLocal,Game,Adds,Deletes,PurchasesAndActivations,Gifts
 * Reading it by position shifted every number one column to the right.
 *
 * Anything that cannot be read with certainty is an error, not a guess.
 * Columns the file does not have are left out of the rows, so an import never
 * wipes numbers it knows nothing about.
 */

export interface WishlistCsvRow {
  date: string
  additions: number
  deletions: number
  purchases_and_activations?: number
  gifts?: number
  total_wishlists?: number | null
}

type Columns = { date: number; additions: number; deletions: number; purchases: number; gifts: number; total: number; game: number; region: number }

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
  let v = value.replace(/[,\s]/g, '')
  if (/^-?\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, '')  // 1.234 as written in Europe
  const n = parseInt(v, 10)
  return Number.isNaN(n) ? null : Math.abs(n)
}

function columnsFrom(cells: string[]): Columns {
  const header = cells.map(normalise)
  const find = (...tests: RegExp[]) => header.findIndex(h => tests.some(t => t.test(h)))
  return {
    date: find(/^date/, /^day$/),
    additions: find(/^adds$/, /addition/, /^wishlistadds/),
    deletions: find(/delet/),
    purchases: find(/purchase/, /activation/),
    gifts: find(/gift/),
    total: find(/^total/, /outstanding/, /balance/),
    game: find(/^game/, /^product/),
    region: find(/country/, /region/),
  }
}

const iso = (y: number, m: number, d: number): string | null => {
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? date.toISOString().slice(0, 10) : null
}

const NUMERIC = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/

/** Reads the date column. Whether 05/03 is May or March is decided by the whole file */
function dateReader(values: string[]): { read: (v: string) => string | null; error?: string } {
  let dayFirst: boolean | null = null
  const numeric = values.map(v => NUMERIC.exec(v)).filter((m): m is RegExpExecArray => !!m)
  if (numeric.length > 0) {
    const first = numeric.some(m => Number(m[1]) > 12)
    const second = numeric.some(m => Number(m[2]) > 12)
    if (first !== second) dayFirst = first
    else if (numeric.some(m => m[1] !== m[2])) {
      return { read: () => null, error: 'The dates in this file could be read as day/month or month/day. Save them as YYYY-MM-DD and import again.' }
    } else dayFirst = true
  }
  return {
    read: (v: string) => {
      let m = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})([ T].*)?$/.exec(v)
      if (m) return iso(+m[1], +m[2], +m[3])
      m = NUMERIC.exec(v)
      if (m) return dayFirst ? iso(+m[3], +m[2], +m[1]) : iso(+m[3], +m[1], +m[2])
      // Written out months, such as "Mar 5, 2026" or "5 March 2026"
      if (/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(v) && /\d{4}/.test(v) && /(^|\D)\d{1,2}(\D|$)/.test(v)) {
        const d = new Date(v)
        if (!Number.isNaN(d.getTime())) return iso(d.getFullYear(), d.getMonth() + 1, d.getDate())
      }
      return null
    }
  }
}

export function parseWishlistCsv(text: string): { rows: WishlistCsvRow[]; error?: string } {
  let lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/).filter(l => l.trim())
  if (lines.length === 0) return { rows: [] }

  let delimiter: string
  const sep = /^"?sep=([^"])"?$/i.exec(lines[0].replace(/^ +| +$/g, ''))
  if (sep) { delimiter = sep[1]; lines = lines.slice(1) }
  else {
    const sample = lines.slice(0, 10).join('\n')
    delimiter = sample.includes('\t') ? '\t' : sample.split(';').length > sample.split(',').length ? ';' : ','
  }

  // The header may sit below a title line or two
  const headerAt = lines.slice(0, 10).findIndex(l => {
    const found = columnsFrom(splitLine(l, delimiter))
    return found.date >= 0 && found.additions >= 0 && found.deletions >= 0
  })

  // Without a header: Date, Additions, Deletions, Purchases, Gifts, Total
  let columns: Columns = { date: 0, additions: 1, deletions: 2, purchases: 3, gifts: 4, total: 5, game: -1, region: -1 }

  if (headerAt >= 0) {
    columns = columnsFrom(splitLine(lines[headerAt], delimiter))
    lines = lines.slice(headerAt + 1)
  } else if (lines.length > 0 && !/\d/.test(splitLine(lines[0], delimiter)[0] || '')) {
    return { rows: [], error: 'Could not find the "Date", "Adds" and "Deletes" columns in this CSV. Use the wishlist export from Steamworks.' }
  }

  const table = lines.map(l => splitLine(l, delimiter)).filter(cells => cells.length >= 2)
  const dates = dateReader(table.map(cells => cells[columns.date] || ''))
  if (dates.error) return { rows: [], error: dates.error }
  // A headerless file only carries the columns its rows actually have
  const width = headerAt >= 0 ? Infinity : Math.max(0, ...table.map(c => c.length))
  const has = (column: number) => column >= 0 && column < width

  const games = new Set<string>()
  // One row per date: the table is unique on (game, date)
  const byDate = new Map<string, WishlistCsvRow>()
  for (const cells of table) {
    const day = dates.read(cells[columns.date] || '')
    if (!day) continue
    if (columns.game >= 0 && cells[columns.game]) games.add(cells[columns.game])
    if (games.size > 1) {
      return { rows: [], error: `This file holds more than one game (${Array.from(games).join(', ')}). Import one game at a time.` }
    }
    const row: WishlistCsvRow = {
      date: day,
      additions: toInt(cells[columns.additions]) ?? 0,
      deletions: toInt(cells[columns.deletions]) ?? 0,
      ...(has(columns.purchases) ? { purchases_and_activations: toInt(cells[columns.purchases]) ?? 0 } : {}),
      ...(has(columns.gifts) ? { gifts: toInt(cells[columns.gifts]) ?? 0 } : {}),
      ...(has(columns.total) ? { total_wishlists: toInt(cells[columns.total]) } : {}),
    }
    const earlier = byDate.get(day)
    if (earlier) {
      if (columns.region < 0) return { rows: [], error: `The date ${day} appears more than once in this file.` }
      // A per country export: the day's figure is the sum of its countries
      row.additions += earlier.additions
      row.deletions += earlier.deletions
      if (row.purchases_and_activations !== undefined) row.purchases_and_activations += earlier.purchases_and_activations || 0
      if (row.gifts !== undefined) row.gifts += earlier.gifts || 0
      if (row.total_wishlists !== undefined && (row.total_wishlists !== null || earlier.total_wishlists != null)) {
        row.total_wishlists = (row.total_wishlists || 0) + (earlier.total_wishlists || 0)
      }
    }
    byDate.set(day, row)
  }
  return { rows: Array.from(byDate.values()) }
}
