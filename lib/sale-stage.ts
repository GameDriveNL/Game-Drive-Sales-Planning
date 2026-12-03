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
