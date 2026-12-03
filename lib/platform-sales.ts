/**
 * Which product sales take part in a platform sale. Sales are only linked by
 * platform and dates, and neighbouring sales often share a changeover day, so a
 * shared day alone is not enough: more than half of the shorter of the two
 * periods has to overlap.
 */
type Period = { platform_id: string; start_date: string; end_date: string }

const dayNumber = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86400000

export function takesPart(sale: Period, event: Period): boolean {
  if (sale.platform_id !== event.platform_id) return false
  const saleStart = dayNumber(sale.start_date)
  const saleEnd = dayNumber(sale.end_date)
  const eventStart = dayNumber(event.start_date)
  const eventEnd = dayNumber(event.end_date)
  // Both end days count
  const shared = Math.min(saleEnd, eventEnd) - Math.max(saleStart, eventStart) + 1
  const shorter = Math.min(saleEnd - saleStart, eventEnd - eventStart) + 1
  const longer = Math.max(saleEnd - saleStart, eventEnd - eventStart) + 1
  // A one day period on the first or last day of a longer one is a changeover too
  if (shorter === 1 && longer > 1) {
    const [single, from, to] = saleStart === saleEnd ? [saleStart, eventStart, eventEnd] : [eventStart, saleStart, saleEnd]
    // A sale that starts that day and ends the next is the one day sale itself
    return (single > from && single < to) || (single === from && to === from + 1)
  }
  return shared > shorter / 2
}
