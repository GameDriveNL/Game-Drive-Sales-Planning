/**
 * Steam sells retail keys as their own products and puts the region in the product name, e.g.
 * "We Were Here Too - Retail (ROW)", "shapez 2 (Retail Region 4 - China)", "Verdun Retail".
 * Some leave the word out and are just "shapez 2 (Region 2)".
 * This reads the game and the region back out of the name.
 */
export interface RetailProduct {
  game: string
  /** Stable key, used to store a client's own name for the region */
  regionKey: string
  /** What to call the region until the client names it */
  regionLabel: string
}

export const NO_REGION = 'No region'

const KNOWN: Record<string, string> = {
  row: 'Rest of world',
  china: 'China',
  'ru-cis': 'Russia / CIS',
  'cis ru': 'Russia / CIS',
  'ru cis': 'Russia / CIS',
  cis: 'Russia / CIS',
  latam: 'Latin America',
  sea: 'Southeast Asia',
}

export function parseRetailProduct(name: string): RetailProduct | null {
  if (!/\bretail\b|\(region\s*\d+\)\s*$/i.test(name)) return null
  const brackets = name.match(/\(([^()]*)\)\s*$/)
  const inside = brackets ? brackets[1] : ''
  const before = brackets ? name.slice(0, brackets.index) : name
  const game = before.replace(/[\s–-]*\bretail\b[\s–-]*$/i, '').trim() || name
  const region = inside.replace(/\bretail\b/i, '').replace(/^[\s–-]+|[\s–-]+$/g, '')
  if (!region) return { game, regionKey: NO_REGION, regionLabel: NO_REGION }

  const numbered = region.match(/^region\s*(\d+)(?:\s*[–-]\s*(.+))?$/i)
  if (numbered) {
    const key = `Region ${numbered[1]}`
    return { game, regionKey: key, regionLabel: numbered[2] ? `${key} (${numbered[2].trim()})` : key }
  }
  const known = KNOWN[region.toLowerCase()]
  return { game, regionKey: known || region, regionLabel: known || region }
}
