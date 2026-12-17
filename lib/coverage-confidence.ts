/**
 * Coverage-item confidence scoring + auto-approval policy.
 *
 * Forward-poll pipelines (twitch-streams-poll, youtube-rss-poll,
 * tiktok-profile-poll) discover new items continuously. Manually reviewing
 * every one is the bottleneck — the PR agency staff was drowning in
 * pending_review items.
 *
 * The fix: score each item's confidence based on signal quality, and
 * auto-approve high-confidence ones. Manual review only kicks in for items
 * with ambiguous matches.
 *
 * Tiers:
 *   STRONG  → auto_approved   exact game-title in title, OR title+desc match
 *   GOOD    → auto_approved   primary game name in title only
 *   WEAK    → pending_review  description-only match, or alias (studio,
 *                              cross-promo) match
 *   NOISE   → reject silently (don't insert)
 *
 * Tuning: STRONG/GOOD covers the common case — most YouTube videos titled
 * "Dark Pals 100% walkthrough" match exactly and are obviously legitimate.
 * Description-only matches are the false-positive source (e.g. "Big Willie
 * Radio" had "Pine Studio" in description). Those go to manual review.
 */

export type ConfidenceTier = 'STRONG' | 'GOOD' | 'WEAK' | 'NOISE'

export interface ConfidenceInput {
  title: string
  description: string
  primaryGameName: string  // The DB game.name — most authoritative match
  aliasKeywords: string[]  // Other whitelist keywords for the game
}

export interface ConfidenceResult {
  tier: ConfidenceTier
  approvalStatus: 'auto_approved' | 'pending_review'
  reason: string
  matchedKeyword?: string
  matchLocation: 'title' | 'description' | 'title+description' | 'none'
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

function containsWord(haystack: string, needle: string): boolean {
  if (needle.length < 3) return false
  const h = normalize(haystack)
  const n = normalize(needle)
  if (n.length === 0) return false
  // Word-boundary-ish: match needle if surrounded by space or start/end
  return new RegExp(`(^| )${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(h)
}

/** True when the alias is the game's name minus its sequel number */
function isEarlierGameName(alias: string, primaryGameName: string): boolean {
  const name = normalize(primaryGameName)
  const base = name.replace(/ (\d+|ii|iii|iv)$/, '')
  return base !== name && normalize(alias) === base
}

export function scoreConfidence(input: ConfidenceInput): ConfidenceResult {
  const { title, description, primaryGameName, aliasKeywords } = input
  const titleHasPrimary = containsWord(title, primaryGameName)
  const descHasPrimary = containsWord(description, primaryGameName)

  if (titleHasPrimary && descHasPrimary) {
    return {
      tier: 'STRONG',
      approvalStatus: 'auto_approved',
      reason: 'primary game name in both title and description',
      matchedKeyword: primaryGameName,
      matchLocation: 'title+description',
    }
  }
  if (titleHasPrimary) {
    return {
      tier: 'GOOD',
      approvalStatus: 'auto_approved',
      reason: 'primary game name in title',
      matchedKeyword: primaryGameName,
      matchLocation: 'title',
    }
  }

  // Title-aliased? (Some games have a shorthand or compound title — accept
  // as GOOD if any alias appears in the title.)
  for (const alias of aliasKeywords) {
    if (alias === primaryGameName || isEarlierGameName(alias, primaryGameName)) continue
    if (containsWord(title, alias)) {
      return {
        tier: 'GOOD',
        approvalStatus: 'auto_approved',
        reason: 'game alias in title',
        matchedKeyword: alias,
        matchLocation: 'title',
      }
    }
  }

  // "Escape Simulator" as a keyword for "Escape Simulator 2" also matches the first game
  const earlier = aliasKeywords.find(alias => isEarlierGameName(alias, primaryGameName) && containsWord(title, alias))
  if (earlier) {
    return {
      tier: 'WEAK',
      approvalStatus: 'pending_review',
      reason: `title says "${earlier}" without the sequel number, could be the earlier game`,
      matchedKeyword: earlier,
      matchLocation: 'title',
    }
  }

  if (descHasPrimary) {
    return {
      tier: 'WEAK',
      approvalStatus: 'pending_review',
      reason: 'primary game name in description only — confirm manually',
      matchedKeyword: primaryGameName,
      matchLocation: 'description',
    }
  }

  // Alias-only in description (developer/studio name etc.) — weak signal
  for (const alias of aliasKeywords) {
    if (alias === primaryGameName) continue
    if (containsWord(description, alias)) {
      return {
        tier: 'WEAK',
        approvalStatus: 'pending_review',
        reason: `alias "${alias}" in description only`,
        matchedKeyword: alias,
        matchLocation: 'description',
      }
    }
  }

  return {
    tier: 'NOISE',
    approvalStatus: 'pending_review',
    reason: 'no clear match — should not have been inserted',
    matchLocation: 'none',
  }
}

/**
 * What a forward poller may do with a new post from a creator we already know.
 *
 * The pollers revisit every creator that ever matched a game, including ones
 * whose posts were all turned down. With a game named after something else
 * (Gallipoli is also a town in Italy) that let a nightlife channel get every
 * upload auto-approved, because the word was in the title.
 *
 *   skip    the outlet is blacklisted
 *   review  this creator has rejected posts for this game and no approved ones
 *   trust   anything else: the normal confidence score decides
 */
export type CreatorStanding = 'skip' | 'review' | 'trust'

export async function getCreatorStanding(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  outletDomain: string,
  gameId: string,
): Promise<CreatorStanding> {
  const { data: outlet, error } = await supabase
    .from('outlets')
    .select('id, is_blacklisted')
    .eq('domain', outletDomain)
    .maybeSingle()
  if (error) return 'review'
  if (!outlet) return 'trust'
  if (outlet.is_blacklisted) return 'skip'

  const has = async (statuses: string[]): Promise<boolean | null> => {
    const { data, error: e } = await supabase
      .from('coverage_items')
      .select('id')
      .eq('outlet_id', outlet.id)
      .eq('game_id', gameId)
      .in('approval_status', statuses)
      .limit(1)
    return e ? null : (data?.length ?? 0) > 0
  }
  const approved = await has(['auto_approved', 'manually_approved'])
  if (approved === null) return 'review'
  if (approved) return 'trust'
  const rejected = await has(['rejected'])
  return rejected === false ? 'trust' : 'review'
}

const words = (s: string) => s.toLowerCase().replace(/[\s!-\/:-@[-`{-~‐-‧]+/g, ' ').trim()

/**
 * True when the text contains one of the blacklist words set for this game in
 * PR Coverage > Keywords. Punctuation is ignored, so "Beach Invasion 1915" also
 * catches "Beach Invasion: 1915" and "Beach Invasion 1915-Gallipoli".
 *
 * Only words attached to the game are read here. The global list (hack, crack,
 * cheats and so on) is too broad to run against full video descriptions.
 */
export async function matchesGameBlacklist(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  gameId: string | null | undefined,
  text: string,
): Promise<boolean> {
  if (!gameId) return false
  const { data } = await supabase
    .from('coverage_keywords')
    .select('keyword')
    .eq('game_id', gameId)
    .eq('keyword_type', 'blacklist')
    .eq('is_active', true)
  if (!data?.length) return false
  const haystack = ` ${words(text)} `
  return (data as Array<{ keyword: string }>).some(k => {
    const needle = words(k.keyword)
    return needle.length > 0 && haystack.includes(` ${needle} `)
  })
}
