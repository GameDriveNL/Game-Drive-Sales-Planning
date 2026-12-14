'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Sidebar } from '../components/Sidebar'

// Comprehensive in-app manual. Single page, anchor-linked TOC. Aimed at PR/marketing
// users (not engineers): focused on workflows, not implementation. Keep terse.

interface Section {
  id: string
  title: string
  blocks: Array<
    | { kind: 'p'; text: string }
    | { kind: 'h3'; text: string }
    | { kind: 'list'; items: string[] }
    | { kind: 'steps'; items: string[] }
    | { kind: 'tip'; text: string }
    | { kind: 'warn'; text: string }
  >
}

const SECTIONS: Section[] = [
  {
    id: 'overview',
    title: 'Overview',
    blocks: [
      { kind: 'p', text: 'Game Drive Sales Planning is the tool agency staff use to plan game sales across Steam, PlayStation, Xbox, Nintendo, and Epic, and track press coverage for client games. Most work happens in one of three places: Sales Timeline (planning sales), Analytics (performance + demos), or PR Coverage (press tracking).' },
      { kind: 'h3', text: 'Who uses what' },
      { kind: 'list', items: [
        'Agency staff (you): all features. Plan sales, run reports, manage clients.',
        'Clients (game studios): typically only see their own data via shared reports or read-only views — they do not log in to manage their own products.',
      ]},
      { kind: 'tip', text: 'If you are new, the fastest way to learn is: pick one client → open Sales Timeline → look at one of their games. The interactive Gantt covers ~80% of daily work.' },
    ],
  },
  {
    id: 'getting-around',
    title: 'Getting around',
    blocks: [
      { kind: 'p', text: 'Left sidebar links each major tool. Top-right of most pages has filters (Client / Game / Product). Sign out is at the bottom of the sidebar.' },
      { kind: 'list', items: [
        'Dashboard — high-level client overview',
        'Sales Timeline — the interactive Gantt chart',
        'Analytics — revenue, units, regions, and the Wishlists & Demo sub-page',
        'PR Coverage — incoming press articles, sources, and reports',
        'Reports — assemble client-ready PDF / PPTX reports',
        'Manual — this page',
        'Settings — clients, API keys, users, platforms',
      ]},
    ],
  },
  {
    id: 'sales-timeline',
    title: 'Sales Timeline (Gantt)',
    blocks: [
      { kind: 'p', text: 'The main tool. Each row in the timeline is a (product × platform) lane. Coloured blocks are scheduled sales. Diagonal stripes are cooldown periods (platform rules force gaps between sales).' },

      { kind: 'h3', text: 'Adding a client, game, or product' },
      { kind: 'steps', items: [
        'Click Manage Clients in the toolbar.',
        'Add a Client (the studio you work with).',
        'Add a Game under that client. Steam App ID is optional but required for wishlist/sales syncs to work.',
        'Add Products under that game (Base Game, DLC, Soundtrack, Edition, Demo, Bundle).',
        'When you add a product, check only the platforms it is actually on. This is critical — see "Per-product platforms" below.',
      ]},

      { kind: 'h3', text: 'Per-product platforms' },
      { kind: 'p', text: 'Each product has its own list of platforms it ships on. Set this correctly per product. The timeline will only show rows for platforms you assigned. If you leave it empty for legacy products, the timeline falls back to "show every platform that has historical sales", which can include leftover test data.' },
      { kind: 'warn', text: 'If you see platform rows you do not expect (e.g. Nintendo on a Steam-only game), open the product, check only the correct platforms, save. The unwanted rows disappear on reload.' },

      { kind: 'h3', text: 'Adding sales' },
      { kind: 'list', items: [
        'Click any empty slot on the timeline to open the Add Sale modal.',
        'Or click "+ Add Sale" in the toolbar.',
        'Discount, sale type (custom / seasonal / festival / special), and platform are required.',
        'If the dates overlap a cooldown or a platform event, the modal warns you. You can override if you have permission.',
      ]},

      { kind: 'h3', text: 'Auto-generated sales calendar' },
      { kind: 'p', text: 'When you add a product, the system can auto-generate a 12-month sales plan from the launch date. It picks reasonable platform-specific cadences (Steam summer sale, lunar new year, etc.). Use this as a starting point, then tweak.' },

      { kind: 'h3', text: 'Cooldowns and conflicts' },
      { kind: 'p', text: 'Each platform has a cooldown_days setting (Settings → Platforms). The chart greys-out the cooldown window after every sale. The "Conflicts" stat card at the top shows launch-sale overlaps with platform events (e.g. your launch sale overlaps Steam Summer Sale).' },

      { kind: 'h3', text: 'Versions (committed snapshots)' },
      { kind: 'p', text: 'Click Versions in the toolbar to save the current sales plan as a named snapshot. Useful for "Q1 plan v1", "client-approved version", etc. You can switch between versions to compare. The "working draft" is whatever you are currently editing.' },

      { kind: 'h3', text: 'Import / Export' },
      { kind: 'list', items: [
        'Import CSV — drop a sales CSV (matches the client\'s Excel format).',
        'Export — produces an Excel workbook with the current timeline, suitable for sending to a client.',
      ]},
    ],
  },
  {
    id: 'analytics',
    title: 'Analytics',
    blocks: [
      { kind: 'p', text: 'Performance dashboard for any client. Pick a client and (optionally) a product, region, platform, and date range. Widgets show revenue, units, region breakdown, growth, and a country world map.' },

      { kind: 'h3', text: 'Where the data comes from' },
      { kind: 'list', items: [
        'Steam Financial API — auto-syncs daily once a client\'s publisher key is configured (Settings → Client API Keys).',
        'PlayStation API — similarly automated when a key is set.',
        'CSV import — Settings → Import CSV. Useful for Xbox / Nintendo / Epic, which do not expose APIs.',
      ]},

      { kind: 'h3', text: 'Dashboard Builder (edit mode)' },
      { kind: 'p', text: 'You can arrange the Analytics widgets to suit you. Click "Dashboard Builder" at the top right of Analytics to enter edit mode. It only changes the Analytics page; the Dashboard page has a fixed layout.' },
      { kind: 'list', items: [
        'Drag a widget onto another to reorder. Stat cards move among stat cards, charts among charts.',
        'The pencil changes a widget\'s title, type or metric. The X removes it. Add Widget creates a new one.',
        'The size buttons on a chart switch between half and full width, and normal and tall.',
        'Reset brings back the default layout.',
        'Save Layout keeps your changes on your account, so they follow you to other computers. Cancel discards them.',
        'The Steam Wishlists and Proposition Comparison sections further down are fixed and are not part of the builder.',
      ]},

      { kind: 'h3', text: 'Wishlists & Demo (sub-page)' },
      { kind: 'p', text: 'Top-right of Analytics → "Wishlists & Demo". Has three tabs: Wishlists, Bundles, Demo. All three are scoped to one game at a time — pick the client and game at the top of the page.' },

      { kind: 'h3', text: 'Wishlists tab' },
      { kind: 'list', items: [
        'Auto-syncs from Steam Partner API when configured.',
        'Sync from Steam API button pulls the last ~90 days. Click again for older data.',
        'Import CSV — drop a Steamworks wishlist export when no API key is available.',
        'Store page live date — when set, the chart anchors its x-axis here. Steam autofills it when you sync wishlists, but you can override manually. Use the Set / Override button next to the date.',
      ]},

      { kind: 'h3', text: 'Demo tab' },
      { kind: 'p', text: 'Shows demo → wishlist conversion for any game that has a product with type "Demo". For each demo: how many people activated it, how many people put the parent game on their wish list during the same window, how much press coverage the game got, and the conversion rate (wishlist adds ÷ activations).' },
      { kind: 'list', items: [
        'Window picker defaults to "demo launch date → game release date (or today if unreleased)". Narrow it for event-specific demos (e.g. one Next Fest week).',
        'Backfill historical activations — until 12 May 2026 the Steam sync threw away demo install counts. Click this button to re-fetch historical data from Steam. Processes 30 dates per click; click again to continue. Activations show up afterwards.',
      ]},
      { kind: 'tip', text: 'For the Demo tab to work, the demo product must exist in the system (Manage Clients → add a product with type Demo on the parent game). Use the demo\'s separate Steam app ID as the Steam Product ID.' },

      { kind: 'h3', text: 'Bundles tab' },
      { kind: 'p', text: 'Steam shows bundle revenue only to the bundle creator. If your client participates in a third-party bundle, you have to import the CSV manually from Steamworks. The page tells you when this applies.' },
    ],
  },
  {
    id: 'pr-coverage',
    title: 'PR Coverage',
    blocks: [
      { kind: 'p', text: 'Automatically discovers and tracks press coverage for client games across RSS feeds, web search, YouTube, Twitch, Reddit, Twitter/X, TikTok, and Instagram. The Feed is your main inbox.' },

      { kind: 'h3', text: 'Feed' },
      { kind: 'p', text: 'Every new piece of press coverage shows up here. Filter by client, game, tier, type. Each item has a relevance score (Gemini AI) and an approval status. Manually approved or auto-approved items count toward client reports.' },

      { kind: 'h3', text: 'Sources' },
      { kind: 'p', text: 'Where coverage gets discovered. Three tabs:' },
      { kind: 'list', items: [
        'RSS — outlet feeds (PC Gamer, IGN, etc.). Add a feed URL, pick a tier.',
        'Tavily — web search across the open web. Costs ~$20-40/month at typical volume.',
        'Apify — YouTube, Twitch, Reddit, Twitter, TikTok, Instagram via one provider. Costs ~$30-65/month.',
      ]},

      { kind: 'h3', text: 'Keywords' },
      { kind: 'p', text: 'Per game, define whitelist keywords (must include) and blacklist keywords (must exclude). When a game gets PR tracking enabled, the system auto-creates a whitelist keyword for the game name. Add common abbreviations and exclude common false-positive terms.' },

      { kind: 'h3', text: 'Dashboard' },
      { kind: 'p', text: 'High-level "how is coverage going" summary. Total pieces, audience reach, sentiment, top outlets, coverage by tier. Useful for client reviews.' },

      { kind: 'h3', text: 'Coverage Reports' },
      { kind: 'p', text: 'The PR-side report builder (separate from the main Reports tab). Generates campaign reports for specific game launches or campaigns.' },

      { kind: 'h3', text: 'New-client PR workflow (Q1)' },
      { kind: 'steps', items: [
        'Sign the new client → create them in Settings → Clients. PR tracking is OFF by default for clients.',
        'Add games (Settings → Games). For each game you want covered, toggle "PR tracking enabled" on the game card. The system auto-enrolls the game in every scraper AND fires a 90-day retroactive Tavily backfill so the Feed populates immediately.',
        'Optional: set a "PR coverage until" date on the game. A daily cron disables PR tracking automatically when that date passes — useful for campaign-bound coverage.',
        'Open PR Coverage → Keywords. Confirm the auto-created whitelist keyword (the game name). Add common abbreviations and exclude false-positive terms.',
        'Tavily runs at 06:00 and 18:00 UTC, RSS hourly, YouTube/Twitch/etc daily. Coverage normally appears within the next scan cycle plus enrichment (~15 min after).',
        'When you want to wind down: either flip PR tracking off on the game (immediate) or rely on the pr_coverage_until end-date.',
      ]},

      { kind: 'h3', text: 'Reducing scraper cost' },
      { kind: 'list', items: [
        'Disable PR tracking on completed campaigns rather than leaving it running forever.',
        'Add common false-positive words to global blacklist keywords (pirate, torrent, crack — already seeded).',
        'Pin trusted outlets as Priority (★) so the scraper prioritizes them; block junk outlets.',
      ]},

      { kind: 'h3', text: 'Frequently asked' },
      { kind: 'list', items: [
        '"What are PR Correlations?" Cross-platform duplicate detection — when the same article was syndicated to multiple outlets, the correlation_detect cron clusters them so the report doesn\'t double-count.',
        '"Are there default blacklisted words?" Yes — pirate, torrent, crack, cracked, keygen, fitgirl, skidrow, codex, cd key, free download, cheats, hack. See PR Coverage → Keywords (filter: blacklist).',
        '"Why is the AI prediction saying low confidence?" The predictor needs ≥14 days of Steam performance data per product/platform. Without a Steam sync, it can\'t compute statistics. Run a Steam sync first.',
      ]},
    ],
  },
  {
    id: 'reports',
    title: 'Reports',
    blocks: [
      { kind: 'p', text: 'The main client report builder. Pick a client, optionally a game, choose a date range, and the report assembles four sections automatically: Executive Summary, Sales, PR Coverage, Social.' },

      { kind: 'h3', text: 'Workflow' },
      { kind: 'steps', items: [
        'Pick the client (and optionally one game to scope all sections).',
        'Pick a date range — Last 30 Days, Last Quarter, custom, etc.',
        'Edit the annotations in each section to add context. Annotations save automatically and persist across exports.',
        'Toggle off any sections you do not want in the export.',
        'Click Export PDF or Export PPTX.',
      ]},

      { kind: 'h3', text: 'Sharing' },
      { kind: 'p', text: 'Reports can be shared via a public link (Share button). Anyone with the link sees a read-only version. The link can be revoked at any time.' },
    ],
  },
  {
    id: 'settings',
    title: 'Settings',
    blocks: [
      { kind: 'h3', text: 'Clients' },
      { kind: 'p', text: 'Add, edit, and disable agency clients. Toggle Sales Planning / PR Tracking per client to control which features apply.' },

      { kind: 'h3', text: 'Client API Keys' },
      { kind: 'p', text: 'Per-client Steam Partner API keys and PlayStation API keys. Without these, the corresponding analytics will not auto-sync. There are two ways to connect a client\'s Steam data — pick whichever is easier for that client.' },

      { kind: 'h3', text: 'Option A — client\'s own Financial API key' },
      { kind: 'p', text: 'The client creates a Financial API Key in Steamworks (Partner site → Manage Groups → Financial API Group), assigns their app(s) to that group, copies the key, and pastes it into Settings → Client API Keys. Same idea for PlayStation.' },
      { kind: 'warn', text: 'A Steam key only works if it was created inside a "Financial API Group" with the relevant apps assigned, and its "Allowed IP addresses" list must be left empty — never ask a client to whitelist an IP. If sync returns "403 Forbidden", the most common cause is the key not being from a Financial API Group at all, or having been regenerated/revoked on Steam\'s side without us being told. Use the Test button next to the key (or the sync error text) — it tells you which of these it is rather than a bare 403.' },

      { kind: 'h3', text: 'Option B — share apps with Game Drive\'s Steamworks account (recommended when a client\'s own key keeps failing)' },
      { kind: 'p', text: 'Game Drive has its own Steamworks partner account (used for our internal game, "Sprint City"). A client with Steamworks admin access can share their app\'s financial data with that account directly, and we pull their sales through our own key — no client-side key needed at all, and nothing that can silently expire or get revoked on their end.' },
      { kind: 'steps', items: [
        'In the client\'s Steamworks account: Application Management → find the app → Manage Sharing (or "Sharing Install/Editing Rights", depending on the Steamworks UI version).',
        'Add Game Drive\'s Steamworks partner account as a collaborator, and tick "share financial view rights" (view-only is enough — do not grant edit rights).',
        'In Settings → Clients, set that client\'s "Steam Partner ID" to their Steamworks partnerid. This is what routes the shared rows to the right client once they come in through Game Drive\'s key — without it, the sales land under the wrong client or get skipped.',
        'No key entry needed for this client — the sync uses Game Drive\'s own key and picks up every client that has shared view rights with it.',
      ]},
      { kind: 'tip', text: 'This is the fix we used for Total Mayhem Games and BlackMill Games after both clients\' own Steam keys kept dying for reasons Steam never explained clearly (403s that looked like an IP problem but weren\'t). If a client\'s key has failed more than once with no clear cause, move them to Option B instead of chasing another re-issued key.' },
      { kind: 'warn', text: 'Never suggest whitelisting an IP address to fix a Steam 403 — Vercel\'s outbound IP is dynamic, so an IP allowlist cannot work and was never the actual problem in any case we\'ve hit. Treat any 403 as either "wrong key type" or "key dead on Steam\'s side," not an IP issue.' },

      { kind: 'h3', text: 'System API Keys' },
      { kind: 'p', text: 'Agency-wide keys: Tavily (web search), Google Gemini (AI scoring), Apify (social scrapers), Discord webhooks (notifications). Configure these once, then PR Coverage can run.' },

      { kind: 'h3', text: 'Users & Permissions' },
      { kind: 'p', text: 'Invite teammates, assign roles (superadmin / editor / viewer), and (for non-superadmins) pick which clients they can see. Editors can modify data; viewers only read.' },

      { kind: 'h3', text: 'Platforms' },
      { kind: 'p', text: 'Edit the cooldown days, approval requirements, and discount limits for each platform. These rules drive the cooldown logic in the timeline. Generally set once and rarely changed.' },

      { kind: 'h3', text: 'Product Matching' },
      { kind: 'p', text: 'When CSV imports or API syncs report a product name that does not exist in your database, the system queues it here for resolution. You either confirm "this is my existing product X", "create a new product", or "ignore". Review periodically.' },
    ],
  },
  {
    id: 'common-tasks',
    title: 'Common workflows',
    blocks: [
      { kind: 'h3', text: 'Onboarding a new client' },
      { kind: 'steps', items: [
        'Settings → Clients → Add the client. Toggle on Sales Planning and (if relevant) PR Tracking.',
        'Settings → Client API Keys → Add their Steam / PlayStation key.',
        'Sales Timeline → Manage Clients → Add their games. Use the real Steam App ID.',
        'For each game, add the Base Game product. Check only the platforms the game actually ships on.',
        'Wait for the first auto-sync (or trigger manually) to pull in their existing sales + wishlist data.',
      ]},

      { kind: 'h3', text: 'Building a monthly client report' },
      { kind: 'steps', items: [
        'Reports → pick client → "Last Month" preset.',
        'Skim each section, write an executive summary annotation.',
        'Export PDF, send to the client.',
      ]},

      { kind: 'h3', text: 'Tracking a Next Fest demo' },
      { kind: 'steps', items: [
        'Add a product of type Demo on the game, with the demo\'s Steam app ID and launch date set to the fest start.',
        'Wait a day for the next sales sync.',
        'Click Backfill historical activations on the Demo tab to pull retroactive Steam data.',
        'Open Analytics → Wishlists & Demo → Demo tab → narrow the window to the fest week. The conversion rate is your headline number.',
      ]},

      { kind: 'h3', text: 'Cleaning up unwanted platform rows on the timeline' },
      { kind: 'steps', items: [
        'Open Manage Clients → find the product.',
        'In the Available Platforms section, check only the platforms the product is actually on.',
        'Save. Reload the timeline. Unwanted rows disappear.',
      ]},
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    blocks: [
      { kind: 'h3', text: 'Steam sync returns "403 Forbidden"' },
      { kind: 'p', text: 'The API key is dead, revoked, or was not created from a Financial API Group. First try: the client issues a new key from Steamworks → Manage Groups → Financial API Group (with their app IDs assigned) and pastes it into Settings → Client API Keys. If a key for the same client has already failed once before, skip straight to Option B under Settings → Client API Keys instead of asking for a third key — see that section for why.' },

      { kind: 'h3', text: 'Steam sync succeeds but no data appears' },
      { kind: 'p', text: 'The key connected but Steam has no financial data to return. Most likely cause: the Financial API Group has no apps assigned. The client needs to add their apps in Steamworks.' },

      { kind: 'h3', text: 'Demo tab shows 0 activations even after a sync' },
      { kind: 'p', text: 'Historical demo activation data is not auto-backfilled. Click "Backfill historical activations" on the Demo tab. The first click pulls 30 of the most recent dates; click again to continue further back.' },

      { kind: 'h3', text: 'Conflict count includes a sale I never created' },
      { kind: 'p', text: 'Auto-generated calendars sometimes create sales on every platform regardless of whether the product ships there. Either delete the bogus sale (Sales Table → find it → delete) or, better, set the product\'s per-product platforms correctly so future generation respects that.' },

      { kind: 'h3', text: 'Login link in invitation email goes to a missing page' },
      { kind: 'p', text: 'Older invites pointed at an invalid URL. Re-send the invite from Settings → Users (the modern invites work).' },
    ],
  },
]

// --- Search -----------------------------------------------------------------
// Live filter: a section is shown when every typed word appears somewhere in it
// (title or body, any order, case-insensitive). Matches are highlighted.

function sectionText(s: Section): string[] {
  const parts: string[] = [s.title]
  for (const b of s.blocks) {
    if (b.kind === 'list' || b.kind === 'steps') parts.push(...b.items)
    else parts.push(b.text)
  }
  return parts
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// A typed word matches where a word STARTS ("wish" finds "wishlist", but "app" does
// not light up inside "disappear"). Terms that begin with a symbol match anywhere.
function termPattern(term: string): string {
  return (/^\w/.test(term) ? '\\b' : '') + escapeRegExp(term)
}

function highlight(text: string, re: RegExp | null): React.ReactNode {
  if (!re) return text
  // split() with a capture group returns the matches at the odd indexes
  return text.split(re).map((part, i) =>
    i % 2 === 1
      ? <mark key={i} style={{ backgroundColor: '#fde68a', color: 'inherit', borderRadius: '2px', padding: '0 1px' }}>{part}</mark>
      : part
  )
}

export default function ManualPage() {
  const [activeId, setActiveId] = useState<string>(SECTIONS[0].id)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query])
  const re = useMemo(
    () => (terms.length ? new RegExp(`(${terms.map(termPattern).join('|')})`, 'gi') : null),
    [terms]
  )
  const results = useMemo(
    () =>
      SECTIONS.map(section => {
        if (!re) return { section, show: true, count: 0 }
        const text = sectionText(section).join('\n')
        const show = terms.every(t => new RegExp(termPattern(t), 'i').test(text))
        return { section, show, count: show ? (text.split(re).length - 1) / 2 : 0 }
      }).filter(r => r.show),
    [re, terms]
  )
  const visibleKey = results.map(r => r.section.id).join('|')
  const totalMatches = results.reduce((n, r) => n + r.count, 0)
  const hl = (text: string) => highlight(text, re)

  // "/" or Ctrl/Cmd+K jumps to the search box from anywhere on the page
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
      if ((e.key === '/' && !typing) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Results reflow as you type, so start from the top of them
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return }
    window.scrollTo({ top: 0 })
  }, [query])

  // Highlight the current section in the sticky TOC as the user scrolls
  useEffect(() => {
    const obs = new IntersectionObserver(
      entries => {
        const visible = entries.filter(e => e.isIntersecting)
        if (visible.length > 0) setActiveId(visible[0].target.id)
      },
      { rootMargin: '-20% 0px -70% 0px', threshold: 0 }
    )
    visibleKey.split('|').filter(Boolean).forEach(id => {
      const el = document.getElementById(id)
      if (el) obs.observe(el)
    })
    return () => obs.disconnect()
  }, [visibleKey])

  const card: React.CSSProperties = {
    backgroundColor: 'white',
    borderRadius: '12px',
    padding: '32px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
    marginBottom: '16px',
  }

  return (
    <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
      <Sidebar />
      <div style={{ flex: 1, padding: '32px', overflow: 'auto' }}>
        <div style={{ maxWidth: '1100px', margin: '0 auto', display: 'flex', gap: '32px' }}>
          {/* Sticky TOC */}
          <nav style={{
            width: '220px', flexShrink: 0,
            position: 'sticky', top: '32px', alignSelf: 'flex-start',
            backgroundColor: 'white', borderRadius: '12px', padding: '20px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
            maxHeight: 'calc(100vh - 64px)', overflowY: 'auto',
          }}>
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() } }}
              placeholder="Search the manual  ( / )"
              aria-label="Search the manual"
              style={{
                width: '100%', boxSizing: 'border-box', padding: '8px 10px', marginBottom: '6px',
                fontSize: '13px', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px',
                outline: 'none', backgroundColor: '#f8fafc',
              }}
            />
            <div style={{ fontSize: '11px', color: '#94a3b8', minHeight: '16px', marginBottom: '8px' }}>
              {terms.length === 0
                ? ''
                : results.length === 0
                  ? 'No matches'
                  : `${totalMatches} match${totalMatches === 1 ? '' : 'es'} in ${results.length} section${results.length === 1 ? '' : 's'}`}
            </div>
            <div style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '10px' }}>
              {terms.length === 0 ? 'Contents' : 'Matching sections'}
            </div>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {results.map(({ section: s, count }) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    style={{
                      display: 'block',
                      padding: '6px 10px',
                      fontSize: '13px',
                      color: activeId === s.id ? '#2563eb' : '#475569',
                      backgroundColor: activeId === s.id ? '#eff6ff' : 'transparent',
                      borderRadius: '6px',
                      textDecoration: 'none',
                      fontWeight: activeId === s.id ? 600 : 400,
                      marginBottom: '2px',
                    }}
                  >
                    {s.title}{terms.length > 0 && <span style={{ color: '#94a3b8', fontWeight: 400 }}> ({count})</span>}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          {/* Content */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <header style={{ marginBottom: '24px' }}>
              <h1 style={{ fontSize: '32px', fontWeight: 700, color: '#0f172a', margin: '0 0 6px 0' }}>
                Manual
              </h1>
              <p style={{ fontSize: '14px', color: '#64748b', margin: 0 }}>
                Everything you need to know to use Game Drive. Skim the contents on the left or scroll through.
              </p>
            </header>

            {terms.length > 0 && results.length === 0 && (
              <div style={{ ...card, textAlign: 'center', color: '#64748b', fontSize: '14px' }}>
                Nothing in the manual matches <strong>&ldquo;{query.trim()}&rdquo;</strong>. Try fewer or different words, or{' '}
                <button onClick={() => setQuery('')} style={{ background: 'none', border: 'none', color: '#2563eb', cursor: 'pointer', fontSize: '14px', padding: 0, textDecoration: 'underline' }}>clear the search</button>.
              </div>
            )}

            {results.map(({ section }) => (
              <section key={section.id} id={section.id} style={card}>
                <h2 style={{ fontSize: '24px', fontWeight: 700, color: '#0f172a', margin: '0 0 16px 0' }}>
                  {hl(section.title)}
                </h2>
                {section.blocks.map((b, i) => {
                  if (b.kind === 'p') {
                    return <p key={i} style={{ fontSize: '14px', lineHeight: 1.6, color: '#334155', margin: '0 0 12px 0' }}>{hl(b.text)}</p>
                  }
                  if (b.kind === 'h3') {
                    return <h3 key={i} style={{ fontSize: '16px', fontWeight: 600, color: '#0f172a', margin: '20px 0 8px 0' }}>{hl(b.text)}</h3>
                  }
                  if (b.kind === 'list') {
                    return (
                      <ul key={i} style={{ paddingLeft: '20px', margin: '0 0 12px 0' }}>
                        {b.items.map((item, j) => (
                          <li key={j} style={{ fontSize: '14px', lineHeight: 1.6, color: '#334155', margin: '0 0 4px 0' }}>{hl(item)}</li>
                        ))}
                      </ul>
                    )
                  }
                  if (b.kind === 'steps') {
                    return (
                      <ol key={i} style={{ paddingLeft: '24px', margin: '0 0 12px 0' }}>
                        {b.items.map((item, j) => (
                          <li key={j} style={{ fontSize: '14px', lineHeight: 1.6, color: '#334155', margin: '0 0 6px 0' }}>{hl(item)}</li>
                        ))}
                      </ol>
                    )
                  }
                  if (b.kind === 'tip') {
                    return (
                      <div key={i} style={{
                        padding: '10px 14px',
                        backgroundColor: '#eff6ff',
                        borderLeft: '3px solid #2563eb',
                        borderRadius: '4px',
                        fontSize: '13px',
                        color: '#1e40af',
                        margin: '8px 0 12px 0',
                      }}>
                        <strong>Tip.</strong> {hl(b.text)}
                      </div>
                    )
                  }
                  if (b.kind === 'warn') {
                    return (
                      <div key={i} style={{
                        padding: '10px 14px',
                        backgroundColor: '#fef3c7',
                        borderLeft: '3px solid #d97706',
                        borderRadius: '4px',
                        fontSize: '13px',
                        color: '#92400e',
                        margin: '8px 0 12px 0',
                      }}>
                        <strong>Heads up.</strong> {hl(b.text)}
                      </div>
                    )
                  }
                  return null
                })}
              </section>
            ))}

            <footer style={{ textAlign: 'center', padding: '24px 0', fontSize: '12px', color: '#94a3b8' }}>
              Something missing or unclear? Tell Josh and it goes in the next revision.
            </footer>
          </div>
        </div>
      </div>
    </div>
  )
}
