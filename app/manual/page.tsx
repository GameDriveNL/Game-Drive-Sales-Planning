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
      { kind: 'p', text: 'Game Drive Sales Planning is the tool agency staff use to plan game sales across Steam, PlayStation, Xbox, Nintendo, and Epic, and track press coverage for client games. Most work happens in one of three places: Sales Timeline (planning sales), Analytics (performance and demos), or PR Coverage (press tracking).' },
      { kind: 'h3', text: 'Who sees what' },
      { kind: 'list', items: [
        'What you can see and change depends on your role and permissions. Only superadmins can manage users.',
        'Clients (game studios) usually get exported reports or shared coverage feeds. A superadmin can also give them a Viewer login limited to their own client, which is read only by default.',
      ]},
      { kind: 'tip', text: 'If you are new, the fastest way to learn is: pick one client, open Sales Timeline, and look at one of their games.' },
    ],
  },
  {
    id: 'getting-around',
    title: 'Getting around',
    blocks: [
      { kind: 'p', text: 'The left sidebar links each tool. Most pages have their own filters near the top. On Sales Timeline, the filters sit in a bar under the stat cards. You only see the items your permissions allow.' },
      { kind: 'p', text: 'The client and game you pick stay selected as you move between pages, and are remembered in this browser for next time. All Clients and All Games carry over too. A page that needs one client or game shows its usual default until you pick one.' },
      { kind: 'p', text: 'Date ranges work the same way on Analytics, Reports and the PR Coverage pages: 7D, 30D, 60D, 90D, 12M, All Time, or Custom for your own From and To dates. Some pages add presets of their own, such as YTD or Last Month. The PR Dashboard and PR Timeline have no All Time.' },
      { kind: 'list', items: [
        'Dashboard: high level overview for one client',
        'Sales Timeline: the interactive Gantt chart',
        'Analytics: revenue, units, regions, and the Wishlists & Demo page',
        'PR Coverage: press articles, sources, and PR reports',
        'Reports: client reports in PDF or PowerPoint',
        'Planning: campaign planning timeline. A campaign shows the sales, platform sale events and annotations that fall in its dates (choose a game to narrow them down). Click × to take one out of the campaign; the sale or event itself is not deleted',
        'Forecast: launch revenue forecast from a game\'s Steam wishlists, with its actual first 90 days of sales drawn on top where our sales data goes back to launch. You can switch the price and results between USD and EUR',
        'Social Baseline: YouTube CSV analytics',
        'Steam Tags, Banner Preview, Social Tools: store page and social helpers. In Banner Preview you can add your own preview sizes under each platform (saved to your account), or open Steam store preview to see your capsule next to competitors by App ID',
        'Feedback: report bugs and ideas',
        'Manual: this page',
        'Settings: client and system API keys, clients, platforms, product matching, and users (superadmin only)',
      ]},
    ],
  },
  {
    id: 'sales-timeline',
    title: 'Sales Timeline (Gantt)',
    blocks: [
      { kind: 'p', text: 'The main planning tool. Each row is a product on a platform. Coloured blocks are scheduled sales. Striped blocks are cooldown periods (platform rules force gaps between sales).' },
      { kind: 'list', items: [
        'Each sale shows its discount on the block, with a small icon for where it stands: a pencil for Drafted, a paper plane for Submitted, a tick for Approved, a play button for Live and a cross for Denied. A sale that is running but only Submitted shows the play button and the paper plane together. The legend above the chart repeats this.',
        'If a platform turns a sale down, open the sale, set Status to Denied and write the reason. It stays on the timeline crossed out, frees up its dates, and is left out of totals and analysis.',
        'When importing a CSV, a Status column is read too (for example Approved, Submitted or Denied).',
        'Export follows your filters and starts from the dates on screen. You can change the dates and include platform sale events.',
        'In Platform Sales you can filter by platform and type each product\'s discount and submission deadline straight into the table.',
        'Paste a schedule, in Platform Sales, adds a platform\'s sales from an email or spreadsheet in one go. You check the preview first, then create them.',
      ]},
      { kind: 'h3', text: 'Adding a client, game, or product' },
      { kind: 'steps', items: [
        'Click Manage Clients in the toolbar.',
        'Add a Client (the studio you work with).',
        'Add a Game under that client. Keep "Auto-create base game product" ticked. The Steam App ID is optional, but the wishlist sync needs it.',
        'Add other products under that game if needed: DLC, Edition/Bundle, Soundtrack, Bundle, or Demo.',
        'For every product, check the platforms it is really on.',
      ]},
      { kind: 'h3', text: 'Per product platforms' },
      { kind: 'p', text: 'The timeline shows a row for each platform assigned to a product. Always check at least one platform: a new product with none checked is given every platform. Older products with no platforms show rows for platforms that have sales, plus platforms with events while Show Platform Events is on.' },
      { kind: 'warn', text: 'If you see platform rows you do not expect (for example Nintendo on a game that is only on Steam), edit the product, check only the correct platforms, and save.' },
      { kind: 'h3', text: 'Adding and editing sales' },
      { kind: 'list', items: [
        'Click or drag across empty days on a row, or click "+ Add Sale" in the toolbar.',
        'Product, platform, start date, end date and discount are required. Sale type defaults to Custom.',
        'If the dates overlap another sale or a cooldown, you cannot save until you change them. Platform events are not checked in this window.',
        'Pick a platform the product is assigned to, otherwise the sale has no row on the timeline.',
        'Drag a sale to move or resize it. You can also copy, paste, undo and redo.',
      ]},
      { kind: 'h3', text: 'Generating a sales calendar' },
      { kind: 'p', text: 'Click the calendar button next to a product on the timeline to generate a sales plan (12 months by default). Check the selected platforms, preview the plan, then apply it. It uses the platform events stored in the tool and fills other dates with custom sales.' },
      { kind: 'h3', text: 'Cooldowns and conflicts' },
      { kind: 'p', text: 'Each platform has a cooldown length (Settings, then Platforms). A striped block follows each sale unless the platform has no cooldown, or lets seasonal and special sales skip it. The Conflicts card at the top counts launch sales that overlap a platform event. Hover it to see them and click Acknowledge if the overlap is intended.' },
      { kind: 'h3', text: 'Views' },
      { kind: 'p', text: 'Switch between Timeline, Table, Analysis, and Platform Sales above the chart.' },
      { kind: 'h3', text: 'Versions' },
      { kind: 'p', text: 'Filter to a client or product, click Versions, and save the current plan under a name. Preview shows a version and Activate opens it on the timeline. Edits made then change that version, so return to the working draft when you are done. Commit marks one version per client as the agreed one.' },
      { kind: 'h3', text: 'Import and export' },
      { kind: 'list', items: [
        'Import CSV: upload a CSV or TSV file and match its columns. Save Excel files as CSV first.',
        'Export: creates a PowerPoint of the sales. Long lists are cut off, so check the slides before sending them.',
      ]},
    ],
  },
  {
    id: 'analytics',
    title: 'Analytics',
    blocks: [
      { kind: 'p', text: 'Performance dashboard for any client. Pick a client, then optionally a product, region, platform, and date range (7D, 30D, 60D, 90D, 12M, All Time, YTD or Custom).' },
      { kind: 'h3', text: 'Where the data comes from' },
      { kind: 'list', items: [
        'Steam: after saving a key in Settings, then Client API Keys, click Auto on the key card and choose a start date and how often to sync. Sync pulls data right away.',
        'PlayStation: add the credentials, then use Sync to pull data. Do not rely on automatic PlayStation syncing yet.',
        'CSV: click Import CSV at the top of Analytics. Use it for Xbox, Nintendo and Epic.',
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
      { kind: 'p', text: 'On the revenue per product pie chart, untick the products you do not want to compare. The percentages are worked out over the products that stay ticked. Select all brings them back.' },

      { kind: 'h3', text: 'Retail keys' },
      { kind: 'p', text: 'Analytics shows one number for all retail keys activated in the dates you have selected. Click By region to split it by region and by game, or to look at one game or one region. Steam only calls some regions "Region 1", "Region 2" and so on: click Rename to give them your own names, per client. Retail keys are left out of the Proposition Comparison table unless you click show retail keys.' },

      { kind: 'h3', text: 'Wishlists & Demo page' },
      { kind: 'p', text: 'Click "Wishlists & Demo" at the top of Analytics. It has three tabs: Wishlists, Bundles, and Demo. Pick the client and game at the top of the page.' },
      { kind: 'h3', text: 'Wishlists tab' },
      { kind: 'list', items: [
        'Wishlists sync from Steam every day when a key is configured.',
        'Sync from Steam API pulls roughly the last 30 days. For older data, use Import CSV with a Steamworks wishlist export.',
        'Store page live date: enter it with the Set or Override button. The chart starts there. Without it, the chart starts at the first data.',
      ]},
      { kind: 'h3', text: 'Demo tab' },
      { kind: 'p', text: 'Shows demo to wishlist conversion for a game with a product of type Demo: how many people activated the demo, how many wishlisted the parent game in the same window, how much press coverage the game got, and the conversion rate (wishlist adds divided by activations).' },
      { kind: 'list', items: [
        'The window defaults to demo launch date until game release date (or today if unreleased). Narrow it for one event, such as a Next Fest week.',
        'Backfill historical activations fetches older Steam data, 30 dates per click. Click Continue backfill until it is complete. It needs the client\'s own Steam key.',
      ]},
      { kind: 'tip', text: 'Name the Demo product exactly as Steam names the demo. Activations are matched by that name.' },
      { kind: 'h3', text: 'Bundles tab' },
      { kind: 'p', text: 'Steam shows bundle revenue only to the bundle creator. If your client takes part in a bundle run by someone else, import the CSV from Steamworks by hand.' },
    ],
  },
  {
    id: 'pr-coverage',
    title: 'PR Coverage',
    blocks: [
      { kind: 'p', text: 'Discovers and tracks coverage for client games across RSS feeds, Google News, web search, YouTube, Twitch, Reddit and TikTok. Twitter/X and Instagram are optional paid sources and may be switched off.' },
      { kind: 'h3', text: 'Feed' },
      { kind: 'p', text: 'Your main inbox. Gemini scores new items: 80 or higher is approved automatically, below 30 is rejected, and the rest wait for review. Web search results are never approved on how well they rank for the game\'s name alone. Some creator videos are approved automatically when the game name is in the title. If everything from a creator has been rejected for that game so far, their new videos wait for review instead, and blacklisted outlets are skipped. Approved items count toward PR reports. You can also add items by hand or with Import CSV.' },
      { kind: 'h3', text: 'Sources' },
      { kind: 'p', text: 'Where coverage gets discovered. A Retroactive Search panel finds past coverage for one game. Below it are three tabs:' },
      { kind: 'list', items: [
        'RSS Feeds: outlet feeds such as PC Gamer or IGN. Add a feed URL and link it to an outlet. The tier is set on the outlet.',
        'Web Monitoring: Tavily web search, once a day for games with PR tracking on. It is set up to fit inside Tavily\'s free monthly plan and pauses itself when the plan is nearly used up.',
        'Apify Integrations: optional paid scraping, mainly TikTok, with daily limits and a budget. Creator Watch is also here: follow chosen YouTube creators, including videos without the game name in the title.',
      ]},
      { kind: 'h3', text: 'Keywords' },
      { kind: 'p', text: 'Whitelist words are the search terms (any one can match). Blacklist words hide or block unwanted results. A blacklist word attached to a game also stops matching creator videos from being added and matching items from being auto approved, which helps when another game has a similar name. Choose blacklist words carefully, because one can block results for other games too. When PR tracking is switched on for a game, keywords for its name and common variants are created for you.' },
      { kind: 'h3', text: 'Outlets' },
      { kind: 'p', text: 'Manage outlets, tiers and visitor numbers. Pin checks an outlet\'s RSS feed first. Block stops RSS, web and news scans from collecting that outlet, but some social scans do not check it yet.' },
      { kind: 'h3', text: 'Other tabs' },
      { kind: 'list', items: [
        'Dashboard: totals, reach, sentiment and top outlets, with a comparison against the same number of days immediately before the selected dates. It hides likely noise by default, so totals can differ from the Feed.',
        'PR Report: choose Full Report or Simple List, export to Excel, CSV or PDF, or create a Live Feed Link that gives the client a page of approved coverage.',
        'Timeline: coverage alongside sales.',
        'Reception: sentiment and review scores for approved coverage.',
        'Competitors: coverage of competitor games.',
      ]},
      { kind: 'h3', text: 'Setting up a new client' },
      { kind: 'steps', items: [
        'Create the client in Settings, then Clients, and tick Enable PR Coverage. It is off by default, and the client does not appear in the PR Dashboard filter until it is on.',
        'Add games under the client. For each game you want covered, switch on PR (or tick Enable PR Coverage in the game form). Scanners are set up and a search for past coverage starts.',
        'Optional: set a "PR coverage until" date. The game is covered through that date and then switched off.',
        'Open PR Coverage, then Keywords, and check the keywords. Add abbreviations and blacklist false positives.',
      ]},
      { kind: 'h3', text: 'When scans run' },
      { kind: 'p', text: 'Scans run automatically: Twitch every few minutes, YouTube every 30 minutes to 6 hours, RSS hourly, Google News every 4 hours, Reddit every 8 hours, and web search once a day at 06:00 UTC, for games with PR tracking on. YouTube search has a free limit of 100 searches a day from Google, so each game\'s main keyword is searched every 6 hours and its other keywords and languages take turns over a few days. RSS works through feeds in turns. Scoring runs every 15 minutes and can take longer when there is a backlog.' },
      { kind: 'h3', text: 'Stopping coverage and saving cost' },
      { kind: 'list', items: [
        'Switch PR off on a finished game. That stops its sources. Switching it on again brings them back.',
        'A game that shows PR off but was never switched on is still picked up by web search and RSS. The Dashboard and the PR Dashboard ask you about these games: choose Stop scanning to end it, or Keep scanning to be asked again in 60 days.',
        'Creator Watch channels of a stopped game are switched off too. Switch them back on under Sources if you resume.',
      ]},
      { kind: 'h3', text: 'Frequently asked' },
      { kind: 'list', items: [
        '"What are Correlations?" Suggested links between coverage and changes in sales or wishlists. Review them under Correlations in the Feed. Duplicates are separate: use Collapse Duplicates in the Feed.',
        '"Are there default blacklisted words?" Yes: pirate, torrent, crack, cracked, keygen, fitgirl, skidrow, codex, cd key, free download, cheats, hack. Open PR Coverage, then Keywords, and click Global Blacklist.',
      ]},
    ],
  },
  {
    id: 'annotations',
    title: 'Annotations',
    blocks: [
      { kind: 'p', text: 'Annotations mark what happened on a date (a launch, a trailer, a sale, a spike) so it shows on the Dashboard chart, the Analytics charts and in Reports. Add them from the yellow Annotations box.' },
      { kind: 'list', items: [
        'Game and Platform say what the annotation is about. Leave them on All if it applies to everything.',
        'The old annotations sheet (about 870 notes for 11 clients, back to 2015) has been imported. Show all lists every note for the client in a scrolling box. On a chart with a lot of notes only the diamonds are drawn, without the dashed lines.',
        'Influencer or outlet is optional. If you fill it in, the PR button shows that creator or outlet\'s coverage around the date.',
        'The PR button on any annotation shows the approved PR coverage from a week before to two weeks after it.',
        'Find sales spikes lists days in the last 90 with at least 2.5 times the usual revenue and no annotation yet, with any PR coverage from the days before. Click Add as annotation to keep one.',
      ]},
    ],
  },
  {
    id: 'reports',
    title: 'Reports',
    blocks: [
      { kind: 'p', text: 'The main client report builder. Pick a client, optionally a game and a date range, then click Generate Report. It builds Executive Summary, Sales, PR Coverage and Social, plus a Data Tables tab.' },
      { kind: 'h3', text: 'Workflow' },
      { kind: 'steps', items: [
        'Pick the client (and optionally one game).',
        'Pick a date range such as Last 30 Days, Last Month, Last Quarter, or Custom, then click Generate Report.',
        'Add notes in each section and click Save. Notes are not tied to the period, so check old notes before exporting.',
        'Click Export Report, untick any sections you do not want, then choose PDF (Print) or PowerPoint. Numbers and sections that are zero are left out unless you untick that option.',
      ]},
      { kind: 'p', text: 'Once a report is open, Compare with puts it next to the period before, the same dates last year, or any other dates, with the change in numbers and in percent. A report for All Games also has a Per game table. Annotations from the period are marked on the revenue and wishlist graphs and listed underneath.' },
      { kind: 'p', text: 'PlayStation, Xbox and Nintendo sales are in the report whenever the uploaded file covers the dates (upload them with Import CSV in Analytics). The Console sales box in the Sales Report tab says for each console what is included, or how far the newest upload goes, so you can see why one is missing. That box is for the team and is not in exports or share links.' },
      { kind: 'p', text: 'Audience reach counts a video or social post by its views (follower numbers are never counted) and an article by the outlet\'s monthly visitors. View counts for approved YouTube coverage are fetched automatically every two hours (new videos first, then refreshed for six months), so a report full of YouTube coverage no longer shows 0 reach. The PR Dashboard and the home Dashboard use the same numbers.' },
      { kind: 'p', text: 'Links that are not press articles do not count towards audience reach, estimated views or media value: Wikipedia and other wikis, store pages (Steam, PlayStation, Xbox and the like), game listings (Metacritic, an IGN game page), price trackers, homepages, tag pages, and links to a video or social site that came in without a view count. One such link would otherwise be credited with the whole site\'s traffic. They are still listed in reports and on public coverage links, and are left out of the top outlets tables.' },
      { kind: 'p', text: 'When you pick a game, sales include all of its Steam products: the base game, DLC, editions and soundtrack. Games are matched to their sales by Steam App ID.' },
      { kind: 'p', text: 'In the PR Coverage tab the totals count every approved piece. The list of items underneath shows the 50 newest; for the full list use PR Coverage, then PR Report.' },
      { kind: 'h3', text: 'Sharing' },
      { kind: 'p', text: 'Send the exported PDF or PowerPoint. The Share Link button does not work for people outside the tool yet.' },
    ],
  },
  {
    id: 'settings',
    title: 'Settings',
    blocks: [
      { kind: 'h3', text: 'Clients' },
      { kind: 'p', text: 'Add, edit and delete agency clients, their games and products. Switch Sales Planning and PR Coverage on or off per client. Deleting a client also removes its games, products and sales.' },
      { kind: 'h3', text: 'Client API Keys' },
      { kind: 'p', text: 'Per client Steam and PlayStation credentials. There are two ways to connect a client\'s Steam data.' },
      { kind: 'h3', text: 'Option A: the client\'s own Financial API key' },
      { kind: 'p', text: 'In Steamworks the client opens Users & Permissions, then Manage Groups, opens or creates the Financial API Group (it has no users or apps), copies that group\'s Web API key, and you paste it into Settings, then Client API Keys. PlayStation instead needs a Client ID and Client Secret, added with Add Credentials.' },
      { kind: 'warn', text: 'A Steam key only works if it comes from the Financial API Group, and its "Allowed IP addresses" list must be empty. Press Test on the key card to see why a key fails.' },
      { kind: 'h3', text: 'Option B: share apps with Game Drive\'s Steamworks account' },
      { kind: 'p', text: 'A client with Steamworks admin access can share their app\'s financial data with Game Drive\'s Steamworks account, so no client key is needed. Recommended when a client\'s own key keeps failing.' },
      { kind: 'steps', items: [
        'In the client\'s Steamworks account, open Users & Permissions, then Application Management Sharing.',
        'Share the app with Game Drive\'s Steamworks partner account and tick "share financial view rights" (view only, no edit rights).',
        'In Settings, then Clients, set the client\'s "Steam Partner ID". It routes the shared rows to the right client. If it is missing and cannot be worked out automatically, the sales are filed under Game Drive\'s account.',
      ]},
      { kind: 'h3', text: 'System API Keys' },
      { kind: 'p', text: 'Agency wide keys: Tavily (web search), Google Gemini (AI), Apify (social scrapers) and Resend (email).' },
      { kind: 'h3', text: 'Users' },
      { kind: 'p', text: 'Superadmins only. Click "+ Add User", choose a role and the clients they can see, then Generate Invite Link and send the link yourself (the app does not email it). By default editors can change data and viewers only read. Feature permissions can override this per user.' },
      { kind: 'h3', text: 'Platforms' },
      { kind: 'p', text: 'Edit each platform\'s cooldown days, colour, maximum sale days, approval requirement, and whether special sales skip cooldown. These rules drive the timeline.' },
      { kind: 'h3', text: 'Product Matching' },
      { kind: 'p', text: 'Product names from a manual PlayStation sync that match nothing are queued here. Link each to an existing product, create a new one, or ignore it. Run Backfill applies confirmed matches to existing data.' },
    ],
  },
  {
    id: 'claude',
    title: 'Using GameDrive from Claude',
    blocks: [
      { kind: 'p', text: 'You can connect GameDrive to Claude and work in it by asking: plan sales, pull a client report, review and add press coverage, build outlet lists, put something on the Feedback board. Claude acts as you, with your own permissions and clients. It cannot see API keys or manage users.' },
      { kind: 'h3', text: 'Connecting' },
      { kind: 'steps', items: [
        'Open Settings, then Claude, and copy the link at the top.',
        'Open claude.ai/customize/connectors, click + Add, then Add custom connector. On a Claude Team plan an owner adds it once for everyone in Organization settings, then Connectors.',
        'Paste the link, click Continue, then Add.',
        'Click Connect, sign in to GameDrive as yourself and click Allow.',
      ]},
      { kind: 'h3', text: 'Disconnecting' },
      { kind: 'p', text: 'Settings, then Claude, lists your connection and the changes made from Claude. Press Disconnect to cut it off. Superadmins see and can disconnect everyone.' },
      { kind: 'h3', text: 'The daily routine' },
      { kind: 'p', text: 'Claude can score new coverage and search the web for missed articles every day. Settings, then Claude, has the click by click steps and shows when it last ran. The task you create only points at instructions kept in GameDrive, so improvements reach you without pasting anything. While it runs, GameDrive pauses its own Gemini scoring and Tavily search, and switches them back on if it misses 36 hours.' },
    ],
  },
  {
    id: 'common-tasks',
    title: 'Common workflows',
    blocks: [
      { kind: 'h3', text: 'Onboarding a new client' },
      { kind: 'steps', items: [
        'Settings, then Clients: add the client. Leave Sales Planning on and switch on PR Coverage if relevant.',
        'Add their games. In the Add Game window keep "Auto-create base game product" ticked and check only the platforms the game ships on.',
        'Settings, then Client API Keys: add their Steam or PlayStation credentials.',
        'On the key card click Auto to turn on syncing, or Sync to pull now. Figures appear in Analytics, not as sales on the timeline.',
      ]},
      { kind: 'h3', text: 'Building a monthly client report' },
      { kind: 'steps', items: [
        'Reports: pick the client and Last Month, then click Generate Report.',
        'Write the Executive Summary on the Summary tab and click Save.',
        'Click Export Report, choose PDF (Print) or PowerPoint, and send it.',
      ]},
      { kind: 'h3', text: 'Tracking a Next Fest demo' },
      { kind: 'steps', items: [
        'Add a product of type Demo on the game, named exactly as Steam names the demo, with the fest start as launch date.',
        'With syncing on, new figures arrive by the next day. For older dates, use Backfill historical activations on the Demo tab.',
        'Open Analytics, then Wishlists & Demo, then Demo, and narrow the window to the fest week. The conversion rate is your headline number.',
      ]},
      { kind: 'h3', text: 'Cleaning up unwanted platform rows on the timeline' },
      { kind: 'steps', items: [
        'Open Manage Clients and click the pencil on the product.',
        'Under Platforms, check only the platforms the product is really on (at least one).',
        'Click Save Changes and reload the timeline.',
      ]},
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    blocks: [
      { kind: 'h3', text: 'Steam sync returns "403 Forbidden"' },
      { kind: 'p', text: 'Press Test on the key card. Then copy the current key from the client\'s Financial API Group, make sure its Allowed IP addresses list is empty, and add it again. If it has failed more than once, use Option B under Settings instead.' },
      { kind: 'h3', text: 'Steam sync succeeds but no data appears' },
      { kind: 'p', text: 'The most likely cause is a key that is not from the Financial API Group. Press Test, then paste the key shown on that group\'s page.' },
      { kind: 'h3', text: 'Demo tab shows 0 activations' },
      { kind: 'p', text: 'Check that the Demo product name matches Steam\'s name for the demo exactly. For older dates, click Backfill historical activations (needs the client\'s own key).' },
      { kind: 'h3', text: 'A conflict will not go away' },
      { kind: 'p', text: 'A conflict means a product\'s launch sale overlaps a platform event. Correct the launch date, or hover the Conflicts card and click Acknowledge. To remove unwanted sales, open the Table view and delete them.' },
      { kind: 'h3', text: 'An invite link does not work' },
      { kind: 'p', text: 'Go to Settings, then Users, and generate a new link. If the account is already set up, use "Forgot password?" on the sign in page.' },
      { kind: 'h3', text: 'A sales prediction shows low confidence' },
      { kind: 'p', text: 'Predictions are most reliable with at least 14 days of Steam performance data for the product and platform. Sync from Steam or import a CSV in Analytics.' },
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
