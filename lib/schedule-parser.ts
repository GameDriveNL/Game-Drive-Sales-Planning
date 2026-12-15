/**
 * Reads a platform's sale schedule pasted from an email or a spreadsheet, e.g.
 *
 *   - 12/31 - 1/7 | The Blank Slate Sale Sandbox, Open-World, Base-Building
 *   Summer Sale: June 25 to July 9
 *   Autumn Sale,2027-10-01,2027-10-08,Notes
 *
 * One sale per line. Numeric dates are read US style (month/day). A date
 * without a year gets one from the order of the list, so a list that runs from
 * December into January continues in the next year. Pure: no DOM, no network.
 */

export interface ParsedScheduleLine {
  /** 1-based line number in the pasted text */
  line: number
  raw: string
  name: string
  notes: string
  /** yyyy-MM-dd, empty when the dates could not be read */
  start_date: string
  end_date: string
  warnings: string[]
}

type DateToken = { index: number; end: number; month: number; day: number; year?: number; swapped?: boolean; slash?: boolean }

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
}

const MONTH_WORD = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?'
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)'
const YEAR = '(?:,?\\s+(20\\d{2}))?'
const DASH = '\\s*(?:-|\u2013|\u2014|\u2212|to\\b|until\\b)\\s*'

const month = (word: string) => MONTHS[word.slice(0, 3).toLowerCase()]
const fullYear = (value?: string) => (value ? (value.length === 2 ? 2000 + Number(value) : Number(value)) : undefined)

function findDates(text: string): DateToken[] {
  const found: DateToken[] = []
  const free = (start: number, end: number) => !found.some(t => start < t.end && end > t.index)
  const scan = (source: string, read: (m: RegExpExecArray) => DateToken[]) => {
    const re = new RegExp(source, 'gi')
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      if (free(m.index, m.index + m[0].length)) found.push(...read(m))
    }
  }
  const one = (m: RegExpExecArray, mo: number, day: number, year?: number, swapped?: boolean): DateToken[] =>
    [{ index: m.index, end: m.index + m[0].length, month: mo, day, year, swapped }]

  // 2027-01-07
  scan('(?<!\\d)(20\\d{2})[-/.](\\d{1,2})[-/.](\\d{1,2})(?!\\d)', m => one(m, Number(m[2]), Number(m[3]), Number(m[1])))
  // 1/7, 1/7/27, 1/7/2027 (and 31/12, which can only be day first)
  scan('(?<![\\d/])(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![\\d/])', m => {
    const a = Number(m[1]), b = Number(m[2])
    const tokens = a > 12 && b <= 12 ? one(m, b, a, fullYear(m[3]), true) : one(m, a, b, fullYear(m[3]))
    return tokens.map(t => ({ ...t, slash: true }))
  })
  // 31.12.2026: dots are day first
  scan('(?<![\\d.])(\\d{1,2})\\.(\\d{1,2})\\.(20\\d{2})(?!\\d)', m => one(m, Number(m[2]), Number(m[1]), Number(m[3])))
  // Jan 7-14: one month, two days
  scan(`\\b${MONTH_WORD}\\s*${DAY}${DASH}${DAY}(?!\\s*${MONTH_WORD})(?!/)${YEAR}`, m => {
    const end = m.index + m[0].length
    const year = fullYear(m[5])
    return [
      { index: m.index, end, month: month(m[1]), day: Number(m[2]), year },
      { index: m.index, end, month: month(m[1]), day: Number(m[3]), year }
    ]
  })
  // 7-14 Jan
  scan(`(?<![\\d/])${DAY}${DASH}${DAY}\\s+${MONTH_WORD}${YEAR}`, m => {
    const end = m.index + m[0].length
    const year = fullYear(m[4])
    return [
      { index: m.index, end, month: month(m[3]), day: Number(m[1]), year },
      { index: m.index, end, month: month(m[3]), day: Number(m[2]), year }
    ]
  })
  // Jan 7, January 7th, 2027
  scan(`\\b${MONTH_WORD}\\s*${DAY}${YEAR}`, m => one(m, month(m[1]), Number(m[2]), fullYear(m[3])))
  // 7 Jan, 7th of January 2027
  scan(`(?<![\\d/])${DAY}\\s+(?:of\\s+)?${MONTH_WORD}${YEAR}`, m => one(m, month(m[2]), Number(m[1]), fullYear(m[3])))

  // "31/12 - 7/1": once one date can only be day first, the others on the line are too
  if (found.some(t => t.swapped)) {
    for (const t of found) {
      if (t.slash && !t.swapped && t.day <= 12) [t.month, t.day, t.swapped] = [t.day, t.month, true]
    }
  }

  return found.sort((a, b) => a.index - b.index)
}

const utc = (year: number, mo: number, day: number) => Date.UTC(year, mo - 1, day)
const exists = (year: number, mo: number, day: number) =>
  mo >= 1 && mo <= 12 && day >= 1 && day <= new Date(utc(year, mo + 1, 0)).getUTCDate()
const iso = (year: number, mo: number, day: number) => new Date(utc(year, mo, day)).toISOString().slice(0, 10)

const trimText = (text: string) =>
  text.replace(/^[\s|:;,\-\u2013\u2014\u2212"'()[\]*]+|[\s|:;,\-\u2013\u2014\u2212"'([*]+$/g, '').replace(/\s+/g, ' ')

/** Splits one CSV or TSV line into cells, honouring double quotes */
function cells(text: string, delimiter: string): string[] {
  const out: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { current += '"'; i++ } else quoted = !quoted
    } else if (c === delimiter && !quoted) {
      out.push(current); current = ''
    } else {
      current += c
    }
  }
  out.push(current)
  return out.map(cell => cell.trim())
}

function nameAndNotes(text: string, dates: DateToken[]): { name: string; notes: string } {
  // Spreadsheet rows: the dates sit in cells of their own, the first other cell is the name
  const delimiter = text.includes('\t') ? '\t' : text.includes(';') ? ';' : text.includes(',') ? ',' : null
  if (delimiter) {
    const all = cells(text, delimiter)
    const isDateCell = (cell: string) => {
      const inCell = findDates(cell)
      return inCell.length > 0 && trimText(cell.slice(0, inCell[0].index) + cell.slice(inCell[inCell.length - 1].end)) === ''
    }
    if (all.filter(isDateCell).length >= 2) {
      const rest = all.filter(cell => cell && !isDateCell(cell) && !/^\d+\s*(days?)?$/i.test(cell))
      return { name: rest[0] || '', notes: rest.slice(1).join(', ') }
    }
  }

  let rest = text
  if (dates.length >= 2) {
    const [a, b] = dates
    rest = `${text.slice(0, a.index)} | ${text.slice(b.end)}`
  }
  rest = trimText(rest.replace(/\b(from|runs?|between)\s*\|/i, '|'))

  // "Name | tags" or a tab between the two
  const parts = rest.split(/\s*[|\t]\s*/).map(trimText).filter(Boolean)
  if (parts.length > 1) return { name: parts[0], notes: parts.slice(1).join(', ') }
  rest = parts[0] || ''

  // Emails often run the name and its genre tags together: "Neon Nights Sale Cyberpunk, Synthwave"
  const tagged = rest.match(/^(.*?\b(?:sale|fest|festival)\b)\s*[:\-\u2013\u2014]?\s+(.+,.+)$/i)
  if (tagged) return { name: trimText(tagged[1]), notes: trimText(tagged[2]) }
  return { name: rest, notes: '' }
}

/**
 * @param year year of the first date in the list, for dates written without one
 */
export function parseSchedule(text: string, year: number): ParsedScheduleLine[] {
  const rows: ParsedScheduleLine[] = []
  let currentYear = year
  let previousStart: number | null = null

  text.split(/\r\n|\r|\n/).forEach((original, i) => {
    const raw = original.trim()
    if (!raw) return
    // Bullets and list numbers: "- ", "* ", "• ", "3. "
    const line = raw.replace(/^(?:[-*\u2022\u25cf\u25e6\u2013\u2014]+\s*|\d{1,2}[.)]\s+)/, '')
    if (!line) return
    const dates = findDates(line)

    // A spreadsheet's header row
    if (dates.length === 0 && /\b(start|from)\b/i.test(line) && /\b(end|to|until)\b/i.test(line)) return

    const { name, notes } = nameAndNotes(line, dates)
    const row: ParsedScheduleLine = {
      line: i + 1, raw,
      name: (dates.length >= 2 ? name : trimText(line)).slice(0, 200),
      notes: dates.length >= 2 ? notes.slice(0, 1000) : '',
      start_date: '', end_date: '', warnings: []
    }
    rows.push(row)

    if (dates.length < 2) {
      row.warnings.push(dates.length === 1 ? 'Only one date found. Add the other date by hand.' : 'No dates found in this line.')
      return
    }
    if (dates.length > 2) row.warnings.push('More than two dates found, the first two were used.')

    const [a, b] = dates
    if (a.swapped || b.swapped) row.warnings.push('Read as day/month, please check the dates.')

    let startYear = a.year ?? currentYear
    if (a.year === undefined) {
      // A jump back of more than half a year means the list has passed New Year
      if (previousStart !== null && utc(startYear, a.month, a.day) < previousStart - 182 * 86400000) startYear++
      // Only an end year was written: "Dec 31 - Jan 7, 2027"
      if (b.year !== undefined) startYear = utc(b.year, a.month, a.day) > utc(b.year, b.month, b.day) ? b.year - 1 : b.year
    }
    let endYear = b.year ?? startYear
    if (b.year === undefined && utc(endYear, b.month, b.day) < utc(startYear, a.month, a.day)) endYear++

    if (!exists(startYear, a.month, a.day) || !exists(endYear, b.month, b.day)) {
      row.warnings.push('One of the dates does not exist. Please correct it.')
      return
    }

    row.start_date = iso(startYear, a.month, a.day)
    row.end_date = iso(endYear, b.month, b.day)
    currentYear = startYear
    previousStart = utc(startYear, a.month, a.day)
    if (!row.name) row.warnings.push('No sale name found. Type one in.')
  })

  return rows
}

/**
 * Year to suggest for a list: this year, unless its first date would then be
 * more than two months in the past (a January schedule pasted in December).
 */
export function suggestYear(text: string, today: Date): number {
  const year = today.getFullYear()
  const first = parseSchedule(text, year).find(row => row.start_date)
  if (!first) return year
  const now = utc(year, today.getMonth() + 1, today.getDate())
  return Date.parse(first.start_date) < now - 60 * 86400000 ? year + 1 : year
}
