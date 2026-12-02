/**
 * Which of these URLs are already in coverage_items?
 *
 * coverage_items.url is unique across all games, so this is the exact dedup
 * check, answered from the url index. Pulling every stored URL up front does
 * not work: PostgREST caps a response at 1000 rows, so the list is silently
 * truncated and the scanners then retry thousands of known URLs a day.
 */
const CHUNK = 60

export async function findExistingUrls(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  urls: string[],
): Promise<Set<string>> {
  const unique = Array.from(new Set(urls))
  const found = new Set<string>()
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await supabase
      .from('coverage_items')
      .select('url')
      .in('url', unique.slice(i, i + CHUNK))
    // Fail loudly: treating an error as "nothing exists" would retry them all
    if (error) throw new Error(`existing URL lookup failed: ${error.message}`)
    for (const row of (data || []) as Array<{ url: string }>) found.add(row.url)
  }
  return found
}
