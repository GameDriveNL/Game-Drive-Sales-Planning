/**
 * A sale's stage can be set two ways: the Status field and the Submitted? and
 * Confirmed? checkboxes. The timeline badge reads both, so every control has to
 * write both or a stage could never be lowered again.
 */
import type { Sale } from './types'

type SaleStatus = Sale['status']

type Flags = { is_submitted?: boolean; is_confirmed?: boolean }

/** The checkboxes that go with a status; Live and Ended leave them alone */
export function flagsForStatus(status: SaleStatus): Flags {
  if (status === 'planned') return { is_submitted: false, is_confirmed: false }
  if (status === 'submitted') return { is_submitted: true, is_confirmed: false }
  if (status === 'confirmed') return { is_submitted: true, is_confirmed: true }
  return {}
}

/** The status that goes with the checkboxes; Live and Ended are kept */
export function statusForFlags(status: SaleStatus, submitted: boolean, confirmed: boolean): SaleStatus {
  if (status === 'live' || status === 'ended') return status
  return confirmed ? 'confirmed' : submitted ? 'submitted' : 'planned'
}

/**
 * A denied sale stays on record with its reason (in `comment`), but it never
 * ran: it blocks no dates, starts no cooldown and is left out of totals.
 */
export function isDenied(sale: { submission_status?: string | null }): boolean {
  return sale.submission_status === 'rejected'
}

export function stageLabel(sale: Pick<Sale, 'status' | 'is_submitted' | 'is_confirmed' | 'submission_status'>): string {
  if (isDenied(sale)) return 'Denied'
  if (sale.status === 'live') return 'Live'
  if (sale.status === 'ended') return 'Ended'
  if (sale.is_confirmed || sale.status === 'confirmed') return 'Approved'
  if (sale.is_submitted || sale.status === 'submitted') return 'Submitted'
  return 'Drafted'
}

export type ImportedStage = {
  status: SaleStatus
  is_submitted: boolean
  is_confirmed: boolean
  submission_status: 'draft' | 'rejected'
}

// First match wins, so "not approved" and "pending approval" are read before "approved"
const STATUS_WORDS: [RegExp, ImportedStage][] = [
  [/\b(denied|deny|declined?|rejected|reject|refused|cancel+ed|skipped|geweigerd|afgewezen)\b|\bnot (approved|accepted)\b/,
    { status: 'submitted', is_submitted: true, is_confirmed: false, submission_status: 'rejected' }],
  [/\b(not (yet )?submitted|unsubmitted|to (be )?submit(ted)?|to submit|needs? submitting|draft(ed)?|plan(ned)?|idea|tbd|to ?do)\b/,
    { status: 'planned', is_submitted: false, is_confirmed: false, submission_status: 'draft' }],
  [/\b(pending|awaiting|waiting|in review|review|submitted|sent|requested|unconfirmed|not (yet )?confirmed)\b/,
    { status: 'submitted', is_submitted: true, is_confirmed: false, submission_status: 'draft' }],
  [/\b(approved|confirmed|accepted|scheduled|booked|locked)\b/,
    { status: 'confirmed', is_submitted: true, is_confirmed: true, submission_status: 'draft' }],
  [/\b(live|running|active|ongoing)\b/,
    { status: 'live', is_submitted: true, is_confirmed: true, submission_status: 'draft' }],
  [/\b(ended|finished|completed?|done|past|over)\b/,
    { status: 'ended', is_submitted: true, is_confirmed: true, submission_status: 'draft' }],
]

/** Reads the free text of a spreadsheet's Status column. Null when no word is recognised. */
export function stageFromText(value: string): ImportedStage | null {
  const text = value.toLowerCase().replace(/[^a-z]+/g, ' ').trim()
  if (!text) return null
  for (const [words, stage] of STATUS_WORDS) {
    if (words.test(text)) return { ...stage }
  }
  return null
}
