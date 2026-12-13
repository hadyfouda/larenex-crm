/**
 * PostgREST caps every response at max-rows (1000 on hosted Supabase) and `.limit(n)` cannot go
 * past it, so long lists come back silently cut. Page with `.range(from, to)` until a short page.
 * Each page query needs a deterministic order (end with a unique column such as `id`).
 * Returns `{ data, error }` like a single query, so callers keep their own error handling.
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize = 1000,
  max = 50000
): Promise<{ data: T[] | null; error: any }> {
  const rows: T[] = [];
  for (let from = 0; from < max; from += pageSize) {
    const to = Math.min(from + pageSize, max) - 1;
    const { data, error } = await page(from, to);
    if (error) return { data: null, error };
    const got = data || [];
    rows.push(...got);
    if (got.length < to - from + 1) break;
  }
  return { data: rows, error: null };
}
