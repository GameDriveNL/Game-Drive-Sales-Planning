/**
 * Outstanding wishlists over any number of games. Steam supplies daily
 * movements; a running total exists only where someone entered one. Per game
 * the newest recorded total is carried forward with the later movements, and
 * without one the movements themselves are added up.
 */
export interface WishlistMovement {
  game_id: string
  date: string
  additions: number | null
  deletions: number | null
  purchases_and_activations: number | null
  gifts: number | null
  total_wishlists: number | null
}

export function outstandingWishlists(rows: WishlistMovement[]) {
  const byGame = new Map<string, WishlistMovement[]>()
  for (const row of rows) byGame.set(row.game_id, [...(byGame.get(row.game_id) || []), row])

  let total = 0
  let calculated = false
  let since: string | null = null
  byGame.forEach(list => {
    list.sort((a, b) => b.date.localeCompare(a.date))
    const recordedAt = list.findIndex(r => r.total_wishlists != null)
    const later = recordedAt < 0 ? list : list.slice(0, recordedAt)
    const change = later.reduce((sum, r) =>
      sum + (r.additions || 0) - (r.deletions || 0) - (r.purchases_and_activations || 0) - (r.gifts || 0), 0)
    total += Math.max(0, (recordedAt < 0 ? 0 : Number(list[recordedAt].total_wishlists)) + change)
    if (recordedAt !== 0) calculated = true
    if (recordedAt < 0) {
      const first = list[list.length - 1].date
      if (!since || first < since) since = first
    }
  })
  return { total, calculated, since: since as string | null }
}
