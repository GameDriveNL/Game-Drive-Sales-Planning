// Games whose PR tracking was switched off: the flag is off AND every one of
// their sources has been deactivated. A game that was never switched on keeps
// its active sources and is still scanned, so the flag alone is not enough.
interface SourceRow { game_id: string | null; is_active: boolean | null }

export async function getSwitchedOffGameIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any
): Promise<Set<string>> {
  const [{ data: games }, { data: sources }] = await Promise.all([
    db.from('games').select('id').eq('pr_tracking_enabled', false),
    db.from('coverage_sources').select('game_id, is_active').not('game_id', 'is', null),
  ])

  const hasSource = new Set<string>()
  const hasActive = new Set<string>()
  for (const s of (sources || []) as SourceRow[]) {
    if (!s.game_id) continue
    hasSource.add(s.game_id)
    if (s.is_active) hasActive.add(s.game_id)
  }

  return new Set(
    ((games || []) as { id: string }[])
      .map(g => g.id)
      .filter(id => hasSource.has(id) && !hasActive.has(id))
  )
}
