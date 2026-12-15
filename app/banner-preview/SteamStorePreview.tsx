'use client'

import { useState } from 'react'

type Item =
  | { key: 'own' }
  | { key: string; name: string; srcs: string[]; storeUrl: string }

function parseAppId(input: string): string | null {
  const value = input.trim()
  if (/^\d+$/.test(value)) return value
  const match = value.match(/(?:store\.steampowered\.com|steamdb\.info)\/(?:agecheck\/)?app\/(\d+)/i)
  return match ? match[1] : null
}

// Tries each image address in turn, then shows a placeholder
function Capsule({ srcs, name }: { srcs: string[]; name: string }) {
  const [index, setIndex] = useState(0)
  const box = { width: '100%', aspectRatio: '460 / 215', display: 'block', borderRadius: '3px' } as const
  if (index >= srcs.length) {
    return (
      <div style={{ ...box, backgroundColor: '#2a475e', color: '#8f98a0', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '4px' }}>
        Image not available
      </div>
    )
  }
  return (
    <img
      src={srcs[index]}
      alt={name}
      onError={() => setIndex(index + 1)}
      style={{ ...box, objectFit: 'cover' }}
    />
  )
}

const font = 'Arial, sans-serif'
const smallBtn = {
  padding: '7px 12px', backgroundColor: 'white', color: '#475569', border: '1px solid #e2e8f0',
  borderRadius: '8px', fontSize: '12px', fontWeight: 600,
} as const
const input = {
  padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '13px', color: '#1e293b', outline: 'none',
} as const
const label = { fontSize: '12px', fontWeight: 600, color: '#475569', display: 'block', marginBottom: '6px' } as const

export default function SteamStorePreview({ imgSrc }: { imgSrc: string }) {
  const [items, setItems] = useState<Item[]>([{ key: 'own' }])
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [title, setTitle] = useState('Your Game Title')
  const [genre, setGenre] = useState('Action')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [highlight, setHighlight] = useState(true)

  const ownIndex = items.findIndex(i => i.key === 'own')

  const moveOwn = (to: number) => {
    setItems(prev => {
      const next = prev.filter(i => i.key !== 'own')
      next.splice(Math.max(0, Math.min(to, next.length)), 0, { key: 'own' })
      return next
    })
  }

  const addGame = async () => {
    if (adding || !query.trim()) return
    setError('')
    const appId = parseAppId(query)
    if (!appId) {
      setError('Enter a Steam App ID (for example 1030300) or a store link (https://store.steampowered.com/app/1030300/).')
      return
    }
    if (items.some(i => i.key === appId)) {
      setError('That game is already in the list.')
      return
    }
    setAdding(true)
    const cdn = `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg`
    let name = `Steam app ${appId}`
    let srcs = [cdn]
    try {
      const res = await fetch(`/api/banner-preview/steam-app?appid=${appId}`)
      if (res.ok) {
        const data = await res.json()
        if (data.found === false) {
          setError('Steam has no public store page for that App ID.')
          setAdding(false)
          return
        }
        if (data.name) name = data.name
        if (data.image) srcs = [data.image, cdn]
      }
    } catch { /* the plain capsule address still works for most games */ }
    setItems(prev => prev.some(i => i.key === appId)
      ? prev
      : [...prev, { key: appId, name, srcs, storeUrl: `https://store.steampowered.com/app/${appId}/` }])
    setQuery('')
    setAdding(false)
  }

  const remove = (key: string) => setItems(prev => prev.filter(i => i.key !== key))

  const competitors = items.length - 1
  const list = view === 'list'

  return (
    <div>
      <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '12px' }}>
        <div style={{ flex: 1, minWidth: '280px' }}>
          <label style={label} htmlFor="steam-competitor">Add a competitor (Steam App ID or store link)</label>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input
              id="steam-competitor"
              placeholder="https://store.steampowered.com/app/1030300/"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addGame()}
              style={{ ...input, flex: 1, minWidth: 0 }}
            />
            <button
              onClick={addGame}
              disabled={adding}
              style={{ padding: '9px 18px', backgroundColor: '#b8232f', color: 'white', border: 'none', borderRadius: '8px', fontSize: '13px', fontWeight: 600, cursor: adding ? 'default' : 'pointer', opacity: adding ? 0.6 : 1 }}
            >
              {adding ? 'Adding...' : 'Add game'}
            </button>
          </div>
        </div>
        <div>
          <label style={label} htmlFor="steam-own-title">Your game title</label>
          <input id="steam-own-title" value={title} onChange={e => setTitle(e.target.value)} style={{ ...input, width: '190px' }} />
        </div>
        <div>
          <label style={label} htmlFor="steam-genre">Genre</label>
          <input id="steam-genre" value={genre} onChange={e => setGenre(e.target.value)} style={{ ...input, width: '130px' }} />
        </div>
      </div>
      {error && <div style={{ fontSize: '12px', color: '#dc2626', marginBottom: '12px' }}>{error}</div>}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '16px' }}>
        {(['grid', 'list'] as const).map(v => (
          <button key={v} onClick={() => setView(v)}
            style={{ ...smallBtn, cursor: 'pointer', ...(view === v ? { color: '#b8232f', borderColor: '#b8232f' } : {}) }}>
            {v === 'grid' ? 'Grid' : 'List'}
          </button>
        ))}
        <span style={{ fontSize: '12px', color: '#475569', fontWeight: 600, marginLeft: '8px' }}>Your capsule:</span>
        <button onClick={() => moveOwn(ownIndex - 1)} disabled={ownIndex === 0}
          style={{ ...smallBtn, opacity: ownIndex === 0 ? 0.4 : 1, cursor: ownIndex === 0 ? 'default' : 'pointer' }}>
          Move earlier
        </button>
        <button onClick={() => moveOwn(ownIndex + 1)} disabled={ownIndex === competitors}
          style={{ ...smallBtn, opacity: ownIndex === competitors ? 0.4 : 1, cursor: ownIndex === competitors ? 'default' : 'pointer' }}>
          Move later
        </button>
        <select value={ownIndex} onChange={e => moveOwn(Number(e.target.value))} aria-label="Position of your capsule"
          style={{ ...smallBtn, fontWeight: 500 }}>
          {items.map((_, i) => <option key={i} value={i}>Position {i + 1} of {items.length}</option>)}
        </select>
        <label style={{ fontSize: '12px', color: '#475569', display: 'flex', gap: '6px', alignItems: 'center', marginLeft: '8px', cursor: 'pointer' }}>
          <input type="checkbox" checked={highlight} onChange={e => setHighlight(e.target.checked)} />
          Outline my game
        </label>
      </div>

      <div style={{ backgroundColor: '#1b2838', borderRadius: '8px', padding: '20px', fontFamily: font }}>
        <div style={{ fontSize: '20px', color: 'white', marginBottom: '10px' }}>{genre.trim() ? `Browse ${genre} games` : 'Browse games'}</div>
        <div style={{ display: 'flex', gap: '2px', marginBottom: '14px', borderBottom: '1px solid #2a475e' }}>
          {['New & Trending', 'Top Sellers', 'Top Rated', 'Popular Upcoming'].map((t, i) => (
            <span key={t} style={{ fontSize: '12px', padding: '7px 12px', color: i === 0 ? 'white' : '#8f98a0', backgroundColor: i === 0 ? '#2a475e' : 'transparent', borderRadius: '3px 3px 0 0' }}>{t}</span>
          ))}
        </div>
        <div style={list
          ? { display: 'flex', flexDirection: 'column', gap: '6px' }
          : { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '14px 12px' }}>
          {items.map(item => {
            const own = !('name' in item)
            const name = 'name' in item ? item.name : title
            return (
              <div key={item.key} style={{
                position: 'relative',
                display: 'flex',
                flexDirection: list ? 'row' : 'column',
                alignItems: list ? 'center' : 'stretch',
                gap: list ? '12px' : '6px',
                backgroundColor: '#16202d',
                borderRadius: '4px',
                padding: list ? '6px 40px 6px 6px' : '6px',
                outline: own && highlight ? '2px solid #66c0f4' : 'none',
              }}>
                <div style={{ width: list ? '184px' : '100%', flexShrink: 0 }}>
                  {'name' in item
                    ? <Capsule srcs={item.srcs} name={name} />
                    : <img src={imgSrc} alt="Your capsule" style={{ width: '100%', aspectRatio: '460 / 215', objectFit: 'cover', display: 'block', borderRadius: '3px' }} />}
                </div>
                <div style={{ minWidth: 0 }}>
                  {'name' in item ? (
                    <a href={item.storeUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '13px', color: '#c6d4df', textDecoration: 'none' }}>{name}</a>
                  ) : (
                    <span style={{ fontSize: '13px', color: '#c6d4df' }}>{name}</span>
                  )}
                  {list && genre.trim() && (
                    <div style={{ marginTop: '5px' }}>
                      <span style={{ fontSize: '10px', color: '#66c0f4', border: '1px solid #2a475e', borderRadius: '2px', padding: '1px 5px' }}>{genre}</span>
                    </div>
                  )}
                </div>
                {!own && (
                  <button
                    onClick={() => remove(item.key)}
                    title={`Remove ${name}`}
                    aria-label={`Remove ${name}`}
                    style={{ position: 'absolute', top: list ? '50%' : '10px', right: '10px', transform: list ? 'translateY(-50%)' : 'none', width: '22px', height: '22px', borderRadius: '50%', backgroundColor: 'rgba(0,0,0,0.7)', color: 'white', border: 'none', cursor: 'pointer', fontSize: '14px', lineHeight: '22px', textAlign: 'center', padding: 0 }}
                  >
                    ×
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {competitors === 0 && (
          <div style={{ fontSize: '12px', color: '#8f98a0', marginTop: '14px' }}>Add competitor games above to see your capsule next to theirs.</div>
        )}
      </div>
    </div>
  )
}
