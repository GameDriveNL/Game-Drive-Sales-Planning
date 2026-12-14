'use client'

import { useEffect, useState } from 'react'
import { useAuth } from '@/lib/auth-context'
import styles from './ScanReviewNotice.module.css'

interface PendingGame {
  id: string
  name: string
  client: string
  ended: string | null
}

// Asks now and then whether games with PR tracking off should still be scanned
export default function ScanReviewNotice() {
  const { hasAccess, loading } = useAuth()
  const canEdit = !loading && hasAccess('pr_coverage', 'edit')
  const [games, setGames] = useState<PendingGame[]>([])
  const [reaskDays, setReaskDays] = useState(60)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!canEdit) return
    fetch('/api/coverage/scan-review')
      .then(res => (res.ok ? res.json() : null))
      .then(json => {
        if (!json) return
        setGames(json.games)
        setReaskDays(json.reask_days)
      })
      .catch(() => {})
  }, [canEdit])

  const answer = async (game: PendingGame, action: 'keep' | 'stop') => {
    setError('')
    setGames(prev => prev.filter(g => g.id !== game.id))
    try {
      const res = await fetch('/api/coverage/scan-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game_id: game.id, action }),
      })
      if (!res.ok) throw new Error()
    } catch {
      setGames(prev => [...prev, game].sort((a, b) => a.name.localeCompare(b.name)))
      setError(`Could not save your answer for ${game.name}. Please try again.`)
    }
  }

  const stop = (game: PendingGame) => {
    if (window.confirm(`Stop scanning for ${game.name}? New coverage will no longer be collected. You can switch PR on again under Settings, then Clients.`)) {
      answer(game, 'stop')
    }
  }

  if (!canEdit || games.length === 0) return null

  return (
    <div className={styles.notice}>
      <div className={styles.summary}>
        <span>
          <strong>{games.length === 1 ? '1 game is' : `${games.length} games are`} still being scanned with PR tracking off.</strong>{' '}
          Should we keep scanning?
        </span>
        <button className={styles.secondary} onClick={() => setOpen(o => !o)}>{open ? 'Close' : 'Review'}</button>
      </div>

      {error && <div className={styles.error}>{error}</div>}

      {open && (
        <>
          <ul className={styles.list}>
            {games.map(game => (
              <li key={game.id} className={styles.row}>
                <span>
                  <strong>{game.name}</strong> <span className={styles.meta}>{game.client}{game.ended ? `, PR end date ${game.ended}` : ''}</span>
                </span>
                <span className={styles.actions}>
                  <button className={styles.secondary} onClick={() => answer(game, 'keep')}>Keep scanning</button>
                  <button className={styles.stop} onClick={() => stop(game)}>Stop scanning</button>
                </span>
              </li>
            ))}
          </ul>
          <div className={styles.footer}>
            <span className={styles.meta}>Games you keep are asked about again in {reaskDays} days.</span>
            <button className={styles.secondary} onClick={() => games.forEach(g => answer(g, 'keep'))}>Keep all</button>
          </div>
        </>
      )}
    </div>
  )
}
