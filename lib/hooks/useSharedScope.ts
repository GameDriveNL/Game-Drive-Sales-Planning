'use client'

/**
 * The client and game a person is looking at, shared by every page with a
 * client or game filter, and remembered in this browser.
 *
 * Precedence: ?client= / ?game= in the URL (which then becomes the remembered
 * value), else the remembered value, else the page's own default.
 *
 * Only an explicit choice (setClientId, setGameId, clearScope, or a URL param)
 * is remembered. What a page shows because it needs a client or game, or
 * because the remembered one is not among its options, is worked out here on
 * every render and never written back.
 *
 * "All" is '' inside this hook, whatever sentinel a page or URL uses.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs'

const STORAGE_KEY = 'gd-shared-scope'
// Where the dashboard kept its client before the selection was shared
const LEGACY_DASHBOARD_KEY = 'gd-dashboard-client'

interface Scope {
  clientId: string
  gameId: string
}

const EMPTY: Scope = { clientId: '', gameId: '' }

function normalise(value: unknown): string {
  return typeof value === 'string' && value !== 'all' ? value : ''
}

function readStored(): Scope {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === null) {
      return { clientId: normalise(window.localStorage.getItem(LEGACY_DASHBOARD_KEY)), gameId: '' }
    }
    const parsed = JSON.parse(raw) as Partial<Scope> | null
    return { clientId: normalise(parsed?.clientId), gameId: normalise(parsed?.gameId) }
  } catch {
    return EMPTY
  }
}

function writeStored(scope: Scope) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(scope))
  } catch {
    // Storage blocked or full: the filter still works on this page
  }
}

type Option = { id: string }
type GameScopeOption = { id: string; client_id?: string | null }

interface Options {
  /** The clients this page offers. null or empty while they load. */
  clients: Option[] | null
  /** The games this page offers, if it has a game filter. */
  games?: GameScopeOption[] | null
  /** For pages that load games per client: the client id `games` was loaded for. */
  gamesFor?: string | null
  /** For pages that need a client: what to show when none is remembered. */
  fallbackClient?: 'first' | 'single'
  /** For pages that need a game: show the client's first game when none is remembered. */
  fallbackGame?: 'first'
}

export interface SharedScope {
  /** False until the remembered selection has been read and checked. Wait for it before fetching. */
  ready: boolean
  /** '' means all clients */
  clientId: string
  /** '' means all games */
  gameId: string
  /** True when clientId is this page's own fallback and not the remembered choice. */
  isFallback: boolean
  /** The person picked a client. Picking a different client clears the game. */
  setClientId: (id: string) => void
  /** The person picked a game ('' for all games). */
  setGameId: (id: string) => void
  /** The person cleared the filters. */
  clearScope: () => void
}

export function useSharedScope({ clients, games, gamesFor, fallbackClient, fallbackGame }: Options): SharedScope {
  const supabase = createClientComponentClient()
  const searchParams = useSearchParams()
  const urlClient = searchParams.get('client')
  const urlGame = searchParams.get('game')

  // Starts empty on the server and on the first client render, so hydration
  // matches. localStorage is read in the effect below.
  const [chosen, setChosen] = useState<Scope>(EMPTY)
  const [ready, setReady] = useState(false)
  const chosenRef = useRef<Scope>(EMPTY)
  const readyRef = useRef(false)
  // Bumped by every new resolution and every explicit choice, so a slow check never overwrites them
  const generation = useRef(0)

  useEffect(() => {
    const fromUrl = !!urlClient || !!urlGame
    if (readyRef.current && !fromUrl) return

    const run = ++generation.current
    const stored = readStored()
    let clientId = stored.clientId
    let gameId = stored.gameId
    if (urlClient) {
      clientId = normalise(urlClient)
      if (clientId !== stored.clientId) gameId = ''
    }
    if (urlGame) {
      gameId = normalise(urlGame)
      // A link to a game alone brings that game's client with it, filled in below
      if (!urlClient) clientId = ''
    }

    const resolve = async () => {
      // Two primary key lookups at most. Row level security hides clients and
      // games this account may not see, so those come back empty too.
      const [clientRes, gameRes] = await Promise.all([
        clientId ? supabase.from('clients').select('id').eq('id', clientId).maybeSingle() : null,
        gameId ? supabase.from('games').select('id, client_id').eq('id', gameId).maybeSingle() : null,
      ])
      if (run !== generation.current) return

      let urlValid = fromUrl && !(urlGame && !urlClient && !gameRes?.data)
      if (clientId && !clientRes?.data) {
        clientId = ''
        gameId = ''
        urlValid = false
      }
      if (gameId) {
        const game = gameRes?.data as { id: string; client_id: string | null } | null | undefined
        if (!game) {
          gameId = ''
        } else if (urlGame && !urlClient) {
          clientId = game.client_id || ''
        } else if (clientId && game.client_id !== clientId) {
          gameId = ''
        }
      }

      const next = { clientId, gameId }
      if (urlValid) writeStored(next)
      chosenRef.current = next
      readyRef.current = true
      setChosen(next)
      setReady(true)
    }

    resolve().catch(() => {
      if (run !== generation.current) return
      readyRef.current = true
      setReady(true)
    })
  }, [urlClient, urlGame, supabase])

  // What this page shows: the remembered choice, narrowed to what the page offers
  let clientId = chosen.clientId
  if (clientId && clients?.length && !clients.some(c => c.id === clientId)) clientId = ''
  if (!clientId && clients?.length && ready) {
    if (fallbackClient === 'first' || (fallbackClient === 'single' && clients.length === 1)) clientId = clients[0].id
  }

  let gameId = clientId === chosen.clientId ? chosen.gameId : ''
  // A per-client games list only says something once it has loaded for this client
  const gameOptions = games && (gamesFor === undefined || gamesFor === clientId) ? games : null
  if (gameOptions && (gamesFor !== undefined || gameOptions.length > 0)) {
    const belongs = (g: GameScopeOption) => !g.client_id || g.client_id === clientId
    if (gameId && !gameOptions.some(g => g.id === gameId && (!clientId || belongs(g)))) gameId = ''
    if (!gameId && fallbackGame === 'first' && clientId && ready) gameId = gameOptions.find(belongs)?.id || ''
  }

  const shownClient = useRef(clientId)
  shownClient.current = clientId

  const commit = useCallback((next: Scope) => {
    generation.current++
    chosenRef.current = next
    readyRef.current = true
    writeStored(next)
    setChosen(next)
    setReady(true)
  }, [])

  const setClientId = useCallback((value: string) => {
    const id = normalise(value)
    const prev = chosenRef.current
    commit({ clientId: id, gameId: id === prev.clientId ? prev.gameId : '' })
  }, [commit])

  const setGameId = useCallback((value: string) => {
    const id = normalise(value)
    // Picking a game also picks the client it is shown under. Clearing the game leaves the client alone.
    commit(id ? { clientId: shownClient.current, gameId: id } : { clientId: chosenRef.current.clientId, gameId: '' })
  }, [commit])

  const clearScope = useCallback(() => commit(EMPTY), [commit])

  return {
    ready,
    clientId,
    gameId,
    isFallback: clientId !== chosen.clientId,
    setClientId,
    setGameId,
    clearScope,
  }
}
