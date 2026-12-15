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

const dayMs = 86400000
const dateAt = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/**
 * Outstanding wishlists at the end of each day from `from` to `to` (inclusive,
 * YYYY-MM-DD), added up over all games. Same rule as outstandingWishlists: a
 * recorded total resets a game's level, and the movements after it are added.
 * A game counts from its first row; before that it adds nothing.
 */
export function wishlistSeries(rows: WishlistMovement[], from: string, to: string) {
  const byGame = new Map<string, WishlistMovement[]>()
  for (const row of rows) byGame.set(row.game_id, [...(byGame.get(row.game_id) || []), row])
  const games = Array.from(byGame.values()).map(list => ({
    list: list.sort((a, b) => a.date.localeCompare(b.date)),
    next: 0,
    level: 0
  }))

  const series: { date: string; total: number }[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += dayMs) {
    const date = dateAt(at)
    let total = 0
    for (const game of games) {
      while (game.next < game.list.length && game.list[game.next].date.slice(0, 10) <= date) {
        const row = game.list[game.next++]
        game.level = row.total_wishlists != null
          ? Number(row.total_wishlists)
          : Math.max(0, game.level + (row.additions || 0) - (row.deletions || 0) - (row.purchases_and_activations || 0) - (row.gifts || 0))
      }
      total += game.level
    }
    series.push({ date, total })
  }
  return series
}
