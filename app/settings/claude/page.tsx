'use client'

import { useCallback, useEffect, useState } from 'react'
import { DAILY_ROUTINE, ROUTINE_STUB } from '@/lib/mcp/guide'
import { useAuth } from '@/lib/auth-context'
import styles from './claude.module.css'

interface Connection { id: string; person: string; client_name: string; created_at: string; last_used_at: string | null }
interface Activity { id: number; person: string; tool: string; ok: boolean; created_at: string }

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet'

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      className={styles.copy}
      onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) })}
    >
      {done ? 'Copied' : 'Copy'}
    </button>
  )
}

export default function ClaudeSettingsPage() {
  const { isSuperAdmin } = useAuth()
  const [link, setLink] = useState('')
  const [connections, setConnections] = useState<Connection[]>([])
  const [activity, setActivity] = useState<Activity[]>([])
  const [routine, setRoutine] = useState<{ at?: string; summary?: string } | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const res = await fetch('/api/mcp-connections')
    const data = await res.json().catch(() => null)
    if (!res.ok || !data) { setError(data?.error || 'Could not load your connections.'); return }
    setError('')
    setConnections(data.connections)
    setActivity(data.activity)
    setRoutine(data.routine || null)
  }, [])

  useEffect(() => {
    setLink(`${window.location.origin}/api/mcp`)
    load()
  }, [load])

  async function disconnect(c: Connection) {
    if (!window.confirm(`Disconnect ${c.client_name}${c.person ? ` for ${c.person}` : ''}?`)) return
    const res = await fetch(`/api/mcp-connections?id=${c.id}`, { method: 'DELETE' })
    if (!res.ok) { setError('Could not disconnect. Please try again.'); return }
    load()
  }

  return (
    <div className={styles.page}>
      <section className={styles.card}>
        <h2>Work in GameDrive from Claude</h2>
        <ol className={styles.steps}>
          <li>Copy this link.
            <div className={styles.linkRow}><code>{link}</code><Copy text={link} /></div>
          </li>
          <li>Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">claude.ai/customize/connectors</a>, click <strong>+ Add</strong>, then <strong>Add custom connector</strong>.</li>
          <li>Paste the link, click <strong>Continue</strong>, then <strong>Add</strong>.</li>
          <li>Click <strong>Connect</strong>. GameDrive opens. Sign in as yourself and click <strong>Allow</strong>.</li>
          <li>Start a chat and ask: <em>What can you do in GameDrive?</em></li>
        </ol>
        <p className={styles.note}>On a Claude Team plan an owner adds it once for everyone, at <a href="https://claude.ai/admin-settings/connectors" target="_blank" rel="noreferrer">claude.ai/admin-settings/connectors</a> (<strong>Add</strong>, <strong>Custom</strong>, <strong>Web</strong>). Everyone else only does the Connect step.</p>
      </section>

      <section className={styles.card}>
        <h2>Things to ask it</h2>
        <ul className={styles.examples}>
          <li>Plan Steam sales for [game] for next spring, without breaking any cooldowns.</li>
          <li>Write the monthly report for [client], sales and press.</li>
          <li>Show me the coverage waiting for review for [game] and tell me what you would approve.</li>
          <li>Here are 12 links a journalist sent me. Add them to [game].</li>
          <li>Build a list of German outlets that have covered our puzzle games.</li>
          <li>Which of our clients had the best month, and why?</li>
        </ul>
      </section>

      <section className={styles.card}>
        <h2>Let Claude do the daily scoring and press search</h2>
        <p className={routine?.at && Date.now() - Date.parse(routine.at) < 36 * 3600 * 1000 ? styles.statusOk : styles.status}>
          {routine?.at
            ? <><strong>Last ran {when(routine.at)}.</strong> {routine.summary}</>
            : <><strong>Has not run yet.</strong> This line fills in when the routine finishes its first run.</>}
        </p>
        <ol className={styles.steps}>
          <li>Connect Claude first (above), with an account that works on all clients.</li>
          <li>Open <a href="https://claude.ai/code/routines" target="_blank" rel="noreferrer">claude.ai/code/routines</a>. Click <strong>New</strong> (top right), then <strong>Set up manually</strong>.</li>
          <li>Name it <em>GameDrive daily coverage</em>.</li>
          <li>Copy this into <strong>Instructions</strong>. It only tells Claude to read its instructions from GameDrive, so when we improve them you have nothing to paste again.
            <div className={styles.routine}><pre>{ROUTINE_STUB}</pre><Copy text={ROUTINE_STUB} /></div>
          </li>
          <li>Next to <strong>Trigger</strong> pick <strong>Schedule</strong>, <strong>Daily</strong> and <strong>7:00 AM</strong>. Leave <strong>Repository</strong> on <strong>None</strong>.</li>
          <li>Open <strong>Advanced settings</strong>. Under <strong>Connectors</strong>, click the <strong>X</strong> next to everything except <strong>GameDrive</strong>. Claude adds all of your connectors by default, and this task reads web pages all day, so it should not be able to touch your email or anything else.</li>
          <li>Click <strong>Create</strong>, open the task and click <strong>Run now</strong>. Do this first run by hand before you rely on the schedule. It takes about 15 minutes.</li>
          <li>Check the line at the top of this box. It should say it ran just now and how many pieces it scored. If it still says it has not run, open the run in Claude. If it stopped to ask permission for a GameDrive tool, allow it, then click <strong>Run now</strong> again.</li>
        </ol>
        <details className={styles.more}>
          <summary>What the routine does</summary>
          <pre>{DAILY_ROUTINE}</pre>
        </details>
        <p className={styles.note}>While it runs each day, GameDrive pauses its own Gemini scoring and Tavily search. If it stops for 36 hours, they switch back on by themselves.</p>
      </section>

      <section className={styles.card}>
        <h2>{isSuperAdmin ? 'Connected people' : 'Your connections'}</h2>
        {error && <p className={styles.error}>{error}</p>}
        {connections.length === 0 ? <p className={styles.empty}>Nothing connected yet.</p> : (
          <ul className={styles.rows}>
            {connections.map(c => (
              <li key={c.id}>
                <span><strong>{c.person || c.client_name}</strong> {c.person && c.client_name} · last used {when(c.last_used_at)}</span>
                <button onClick={() => disconnect(c)}>Disconnect</button>
              </li>
            ))}
          </ul>
        )}
        {activity.length > 0 && (
          <>
            <h3>Changes made from Claude</h3>
            <ul className={styles.rows}>
              {activity.map(a => (
                <li key={a.id}><span>{a.tool}{a.ok ? '' : ' (did not go through)'} · {a.person}</span><time>{when(a.created_at)}</time></li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  )
}
