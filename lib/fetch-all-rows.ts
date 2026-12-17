/**
 * Every row of a query. The API returns at most 1000 rows per request, silently,
 * whatever .limit() says. Give the query a stable order.
 */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
  maxRows = 100_000,
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; from < maxRows; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...((data || []) as T[]))
    if (!data || data.length < 1000) break
  }
  return rows
}
