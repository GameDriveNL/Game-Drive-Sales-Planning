'use client'

import { useState, useEffect } from 'react'
import { createClientComponentClient } from '@supabase/auth-helpers-nextjs'
import { useAuth } from '@/lib/auth-context'

type Platform = { id: string; label: string }
type CustomSize = { id: string; platform: string; label: string; width: number; height: number }

// Saved per account in the same table as the Analytics dashboard layout
const PAGE_KEY = 'banner-preview'

const input = {
  padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '13px', color: '#1e293b', outline: 'none', backgroundColor: 'white',
} as const
const label = { fontSize: '12px', fontWeight: 600, color: '#475569', display: 'block', marginBottom: '6px' } as const
const smallBtn = {
  padding: '6px 12px', backgroundColor: 'white', color: '#475569', border: '1px solid #e2e8f0',
  borderRadius: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer',
} as const

export default function CustomSizes({ imgSrc, platforms, activePlatform, onPlatformChange }: {
  imgSrc: string
  platforms: readonly Platform[]
  activePlatform: string
  onPlatformChange: (id: string) => void
}) {
  const [supabase] = useState(() => createClientComponentClient())
  const { profile } = useAuth()
  const [sizes, setSizes] = useState<CustomSize[]>([])
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // null = form closed, '' = adding, otherwise the id being edited
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState({ platform: '', label: '', width: '', height: '' })

  useEffect(() => {
    if (!profile?.id) return
    let stale = false
    const load = async () => {
      const { data, error: loadError } = await supabase
        .from('user_dashboard_layouts')
        .select('widgets')
        .eq('user_id', profile.id)
        .eq('page', PAGE_KEY)
        .maybeSingle()
      if (stale) return
      if (loadError) {
        setError('Your saved sizes could not be loaded. Refresh the page to try again.')
        return
      }
      if (Array.isArray(data?.widgets)) setSizes(data.widgets as CustomSize[])
      setLoaded(true)
    }
    load()
    return () => { stale = true }
  }, [supabase, profile?.id])

  const persist = async (next: CustomSize[]) => {
    if (!profile?.id) return false
    const previous = sizes
    setSizes(next)
    setSaving(true)
    setError('')
    const { error: saveError } = await supabase.from('user_dashboard_layouts').upsert(
      { user_id: profile.id, page: PAGE_KEY, widgets: next, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,page' }
    )
    setSaving(false)
    if (saveError) {
      setSizes(previous)
      setError('That change could not be saved. Please try again.')
      return false
    }
    return true
  }

  const openAdd = () => {
    setError('')
    setForm({ platform: activePlatform, label: '', width: '', height: '' })
    setEditingId('')
  }

  const openEdit = (size: CustomSize) => {
    setError('')
    setForm({ platform: size.platform, label: size.label, width: String(size.width), height: String(size.height) })
    setEditingId(size.id)
  }

  const submit = async () => {
    if (saving || editingId === null) return
    const width = Number(form.width)
    const height = Number(form.height)
    if (!form.label.trim()) {
      setError('Give the size a name, for example Main capsule.')
      return
    }
    if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 10000)) {
      setError('Width and height need to be whole numbers of pixels between 1 and 10000.')
      return
    }
    const size: CustomSize = {
      id: editingId || crypto.randomUUID(),
      platform: form.platform, label: form.label.trim(), width, height,
    }
    const next = editingId ? sizes.map(s => s.id === editingId ? size : s) : [...sizes, size]
    if (await persist(next)) {
      setEditingId(null)
      onPlatformChange(size.platform)
    }
  }

  const remove = async (size: CustomSize) => {
    if (saving || !window.confirm(`Remove the size "${size.label}"?`)) return
    if (await persist(sizes.filter(s => s.id !== size.id)) && editingId === size.id) setEditingId(null)
  }

  const platformLabel = platforms.find(p => p.id === activePlatform)?.label
  const visible = sizes.filter(s => s.platform === activePlatform)

  return (
    <div style={{ marginTop: '20px', backgroundColor: 'white', borderRadius: '12px', padding: '28px', boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
        <div>
          <h2 style={{ fontSize: '15px', fontWeight: 700, color: '#1e293b', margin: '0 0 4px' }}>Your sizes for {platformLabel}</h2>
          <p style={{ fontSize: '12px', color: '#64748b', margin: 0 }}>Add any size you need and see your image cropped to it. Your sizes are saved to your account.</p>
        </div>
        {editingId === null && (
          <button onClick={openAdd} disabled={!loaded}
            style={{ padding: '9px 18px', backgroundColor: '#b8232f', color: 'white', border: 'none', borderRadius: '8px', fontSize: '13px', fontWeight: 600, cursor: loaded ? 'pointer' : 'default', opacity: loaded ? 1 : 0.5, flexShrink: 0 }}>
            Add size
          </button>
        )}
      </div>

      {editingId !== null && (
        <form onSubmit={e => { e.preventDefault(); submit() }}
          style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end', padding: '16px', backgroundColor: '#f8fafc', borderRadius: '10px', marginBottom: '16px' }}>
          <div>
            <label style={label} htmlFor="size-platform">Platform</label>
            <select id="size-platform" value={form.platform} onChange={e => setForm(f => ({ ...f, platform: e.target.value }))} style={input}>
              {platforms.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <div style={{ flex: 1, minWidth: '180px' }}>
            <label style={label} htmlFor="size-label">Name</label>
            <input id="size-label" value={form.label} maxLength={80} placeholder="Main capsule" autoFocus
              onChange={e => setForm(f => ({ ...f, label: e.target.value }))} style={{ ...input, width: '100%' }} />
          </div>
          <div>
            <label style={label} htmlFor="size-width">Width (px)</label>
            <input id="size-width" type="number" value={form.width} placeholder="616"
              onChange={e => setForm(f => ({ ...f, width: e.target.value }))} style={{ ...input, width: '110px' }} />
          </div>
          <div>
            <label style={label} htmlFor="size-height">Height (px)</label>
            <input id="size-height" type="number" value={form.height} placeholder="353"
              onChange={e => setForm(f => ({ ...f, height: e.target.value }))} style={{ ...input, width: '110px' }} />
          </div>
          <button type="submit" disabled={saving}
            style={{ padding: '9px 18px', backgroundColor: '#b8232f', color: 'white', border: 'none', borderRadius: '8px', fontSize: '13px', fontWeight: 600, cursor: 'pointer', opacity: saving ? 0.6 : 1 }}>
            {saving ? 'Saving...' : editingId ? 'Save changes' : 'Save size'}
          </button>
          <button type="button" onClick={() => { setEditingId(null); setError('') }} style={{ ...smallBtn, padding: '9px 14px' }}>Cancel</button>
        </form>
      )}

      {error && <div style={{ fontSize: '12px', color: '#dc2626', marginBottom: '12px' }}>{error}</div>}

      {visible.length === 0 ? (
        loaded && <p style={{ fontSize: '13px', color: '#94a3b8', margin: 0 }}>You have not added any sizes for {platformLabel} yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
          {visible.map(size => (
            <div key={size.id}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                <h3 style={{ fontSize: '13px', fontWeight: 600, color: '#64748b', margin: 0, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  {size.label} ({size.width}×{size.height})
                </h3>
                <button onClick={() => openEdit(size)} disabled={saving} style={smallBtn}>Edit</button>
                <button onClick={() => remove(size)} disabled={saving} style={smallBtn}>Remove</button>
              </div>
              {/* Actual size when it fits, scaled down when it does not */}
              <img src={imgSrc} alt={size.label}
                style={{ display: 'block', width: '100%', maxWidth: `${size.width}px`, aspectRatio: `${size.width} / ${size.height}`, objectFit: 'cover', borderRadius: '4px', backgroundColor: '#f1f5f9' }} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
