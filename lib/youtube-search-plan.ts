/**
 * Which YouTube searches one scheduled run makes.
 *
 * Google allows 100 search calls a day. The scan runs every 6 hours, so 16 a run is 64 a
 * day and leaves the rest for Creator Watch and searches people start by hand. Every game's
 * first keyword is searched on every run; its other keywords and the other languages take
 * turns in the remaining slots.
 */
export const SEARCHES_PER_RUN = 16
const MAX_KEYWORDS_PER_GAME = 4
const LANGUAGES = ['', 'id', 'es', 'pt', 'de', 'fr', 'ja'] // '' = no language preference
const RUN_EVERY_MS = 6 * 60 * 60 * 1000

export interface PlannedSearch<G> {
  group: G
  variant: string
  lang: string
}

function takeTurns<T>(list: T[], count: number, run: number): T[] {
  if (list.length <= count) return list
  const start = (run * count) % list.length
  return Array.from({ length: count }, (_, i) => list[(start + i) % list.length])
}

export function planSearches<G extends { variants: string[] }>(groups: G[], now: number): PlannedSearch<G>[] {
  const run = Math.floor(now / RUN_EVERY_MS)
  const main: PlannedSearch<G>[] = []
  const rest: PlannedSearch<G>[] = []
  for (const group of groups) {
    group.variants.slice(0, MAX_KEYWORDS_PER_GAME).forEach((variant, i) => {
      for (const lang of LANGUAGES) {
        (i === 0 && lang === '' ? main : rest).push({ group, variant, lang })
      }
    })
  }
  const first = takeTurns(main, SEARCHES_PER_RUN, run)
  return [...first, ...takeTurns(rest, SEARCHES_PER_RUN - first.length, run)]
}
