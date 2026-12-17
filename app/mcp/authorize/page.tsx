'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useAuth } from '@/lib/auth-context'
import styles from './authorize.module.css'

function Consent() {
  const params = useSearchParams()
  const { profile } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function allow() {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/mcp-connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: params.get('client_id'),
          redirect_uri: params.get('redirect_uri'),
          code_challenge: params.get('code_challenge'),
          code_challenge_method: params.get('code_challenge_method'),
          state: params.get('state'),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.redirect) throw new Error(data.error || 'Could not connect. Please try again.')
      window.location.assign(data.redirect)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect. Please try again.')
      setBusy(false)
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <h1>Connect Claude to GameDrive</h1>
        {profile?.email && <p className={styles.who}>Signed in as {profile.email}</p>}
        <p>Claude will be able to see and do what you can see and do here: sales calendars, analytics, PR coverage and feedback.</p>
        <p>It cannot see API keys or manage users. You can disconnect it any time in Settings &gt; Claude.</p>
        {error && <p className={styles.error}>{error}</p>}
        <div className={styles.buttons}>
          <button className={styles.cancel} onClick={() => window.location.assign('/')} disabled={busy}>Cancel</button>
          <button className={styles.allow} onClick={allow} disabled={busy}>{busy ? 'Connecting…' : 'Allow'}</button>
        </div>
      </div>
    </div>
  )
}

export default function AuthorizePage() {
  return (
    <Suspense fallback={null}>
      <Consent />
    </Suspense>
  )
}
