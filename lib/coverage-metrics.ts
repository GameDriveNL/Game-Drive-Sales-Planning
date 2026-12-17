// Platform-specific meaningful metrics for PR coverage reporting.
// Each platform exposes different data from Apify — this maps source_metadata
// to the metrics that actually matter for evaluating PR impact.

export interface DisplayMetric {
  label: string
  value: number
  is_primary_reach: boolean  // Used in reach/view totals
}

type Meta = Record<string, unknown>

function toNum(v: unknown): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return isNaN(n) ? null : n
}

// Returns the metrics that should be shown for a given piece of coverage.
// Only returns metrics that have a value > 0 (no zero-padding or vanity nulls).
export function getDisplayMetrics(sourceType: string | null, meta: Meta | null): DisplayMetric[] {
  if (!meta || !sourceType) return []

  switch (sourceType) {
    case 'youtube':
      return [
        { label: 'Views', value: toNum(meta.views) ?? 0, is_primary_reach: true },
        { label: 'Likes', value: toNum(meta.likes) ?? 0, is_primary_reach: false },
        { label: 'Comments', value: toNum(meta.comments) ?? 0, is_primary_reach: false },
      ].filter(m => m.value > 0)

    case 'tiktok':
      return [
        { label: 'Plays', value: toNum(meta.views) ?? 0, is_primary_reach: true },
        { label: 'Likes', value: toNum(meta.likes) ?? 0, is_primary_reach: false },
        { label: 'Comments', value: toNum(meta.comments) ?? 0, is_primary_reach: false },
        { label: 'Shares', value: toNum(meta.shares) ?? 0, is_primary_reach: false },
      ].filter(m => m.value > 0)

    case 'twitter':
      return [
        { label: 'Impressions', value: toNum(meta.views) ?? 0, is_primary_reach: true },
        { label: 'Likes', value: toNum(meta.likes) ?? 0, is_primary_reach: false },
        { label: 'Retweets', value: toNum(meta.retweets) ?? 0, is_primary_reach: false },
        { label: 'Replies', value: toNum(meta.replies) ?? 0, is_primary_reach: false },
      ].filter(m => m.value > 0)

    case 'twitch':
      return [
        { label: 'VOD Views', value: toNum(meta.view_count) ?? 0, is_primary_reach: true },
      ].filter(m => m.value > 0)

    case 'reddit':
      return [
        { label: 'Upvotes', value: toNum(meta.score) ?? 0, is_primary_reach: false },
        { label: 'Comments', value: toNum(meta.num_comments) ?? 0, is_primary_reach: false },
      ].filter(m => m.value > 0)

    case 'instagram':
      return [
        { label: 'Likes', value: toNum(meta.likes) ?? 0, is_primary_reach: false },
        { label: 'Comments', value: toNum(meta.comments) ?? 0, is_primary_reach: false },
      ].filter(m => m.value > 0)

    default:
      return []
  }
}

/**
 * A YouTube video reaches its views (0 until they have been fetched), whatever its
 * channel or outlet is stored with. Null for anything else, so callers keep their own rule.
 */
export function youtubeReach(item: { source_type?: unknown; source_metadata?: unknown }): number | null {
  if (item.source_type !== 'youtube') return null
  return Number((item.source_metadata as { views?: unknown } | null)?.views) || 0
}

/**
 * Steam's own store and community pages. They stay in coverage lists, but they are not press,
 * and counting them would credit one link with all of Steam's traffic.
 */
export function isSteamPage(url: unknown): boolean {
  if (typeof url !== 'string') return false
  try {
    const host = new URL(url).hostname.toLowerCase()
    return ['steampowered.com', 'steamcommunity.com'].some(d => host === d || host.endsWith('.' + d))
  } catch {
    return false
  }
}

const SOCIAL_PLATFORMS = new Set(['youtube', 'tiktok', 'twitter', 'twitch', 'reddit', 'instagram'])

// Sites where no page is a press article: wikis, video and social platforms, stores, price and stats trackers
const NOT_PRESS_SITES = [
  'steampowered.com', 'steamcommunity.com',
  'wikipedia.org', 'fandom.com', 'pcgamingwiki.com',
  'youtube.com', 'youtu.be', 'dailymotion.com', 'vimeo.com', 'twitch.tv', 'bilibili.com',
  'tiktok.com', 'instagram.com', 'facebook.com', 'x.com', 'twitter.com', 'threads.net', 'threads.com',
  'reddit.com', 'bsky.app', 'discord.com', 'discord.gg',
  'store.playstation.com', 'store.epicgames.com', 'play.google.com', 'apps.apple.com', 'apps.microsoft.com',
  'instant-gaming.com', 'g2a.com', 'gamersgate.com', 'eneba.com', 'kinguin.net',
  'steamdb.info', 'steamcharts.com', 'steamcardexchange.net', 'gamefaqs.gamespot.com',
  'dekudeals.com', 'gg.deals', 'isthereanydeal.com', 'dlcompare.com', 'dlcompare.de', 'releases.com',
]

// Listing pages on sites that also publish articles: the game's database or store entry
const NOT_PRESS_PAGES: Array<[site: string, path: RegExp]> = [
  ['metacritic.com', /^\/game\//],
  ['opencritic.com', /^\/game\//],
  ['ign.com', /^\/(games\/|wikis\/|[^/]+\/?$)/],
  ['kotaku.com', /^\/games\/[^/]+\/?$/],
  ['eurogamer.net', /^\/games\/[^/]+\/?$/],
  ['gameinformer.com', /^\/product\//],
  ['nintendolife.com', /^\/games\//],
  ['gamepressure.com', /^\/games\/[^/]+\/[^/]+\/?$/],
  ['thinkygames.com', /^\/games\//],
  ['indiedb.com', /^\/(company|games)\/[^/]+\/?$/],
  ['gematsu.com', /^\/companies\//],
  ['xbox.com', /^\/([a-z]{2}-[a-z]{2}\/)?games\//i],
  ['humblebundle.com', /^\/store\//],
  ['gog.com', /^\/([a-z]{2}\/)?game\//],
]

/**
 * A page that isn't a press article: a wiki entry, a store or database listing, an upload
 * on a video or social platform, a tag page or a homepage. They stay in coverage lists, but
 * crediting one with its site's monthly visitors would count millions who never saw it.
 */
export function isNotPressPage(url: unknown): boolean {
  if (typeof url !== 'string') return false
  try {
    const { hostname, pathname } = new URL(url)
    const host = hostname.toLowerCase()
    const on = (site: string) => host === site || host.endsWith('.' + site)
    if (NOT_PRESS_SITES.some(on)) return true
    // news.xbox.com is a newsroom; only the store lives under xbox.com/games
    if (NOT_PRESS_PAGES.some(([site, path]) => on(site) && !host.startsWith('news.') && path.test(pathname))) return true
    return pathname === '/' || /^(\/[a-z]{2}(-[a-z]{2})?)?\/tags?\//i.test(pathname)
  } catch {
    return false
  }
}

/** Whether a piece gets no credit for its site's traffic. Social posts are counted by their views instead. */
export function hasNoSiteReach(item: { url?: unknown; source_type?: unknown }): boolean {
  if (typeof item.source_type === 'string' && SOCIAL_PLATFORMS.has(item.source_type)) return false
  return isNotPressPage(item.url)
}

/**
 * The reach to use in place of a piece's stored audience figures: for a social post its views
 * (0 where the platform gives none), as in the client report, and nothing for a page that
 * isn't press. Null for a press article, so callers keep their own rule.
 */
export function reachOverride(item: { url?: unknown; source_type?: unknown; source_metadata?: unknown }): number | null {
  if (isSteamPage(item.url)) return 0
  const type = typeof item.source_type === 'string' ? item.source_type : null
  if (type && SOCIAL_PLATFORMS.has(type)) return getPrimaryReach(type, (item.source_metadata as Meta | null) ?? null, null) ?? 0
  return isNotPressPage(item.url) ? 0 : null
}

// The single reach number used for aggregation in summary stats.
// Returns null for platforms where we only have engagement (Reddit, Instagram)
// since upvotes/likes are not the same as reach.
export function getPrimaryReach(sourceType: string | null, meta: Meta | null, outletMuv: number | null, url?: unknown): number | null {
  // 0 rather than null: callers fall back to the outlet's traffic on null
  if (isSteamPage(url)) return 0
  if (!sourceType) return isNotPressPage(url) ? 0 : outletMuv
  switch (sourceType) {
    case 'youtube':
    case 'tiktok':
    case 'twitter':
      return toNum(meta?.views) ?? null
    case 'twitch':
      return toNum(meta?.view_count) ?? null
    case 'reddit':
    case 'instagram':
      return null  // engagement metrics only, not reach
    default:
      return isNotPressPage(url) ? 0 : outletMuv  // news/rss/tavily: use Hypestat outlet traffic
  }
}
