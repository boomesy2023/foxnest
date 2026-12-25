/**
 * Run async jobs with bounded concurrency while preserving input order.
 * Slow items never block faster ones beyond the worker limit, and results are
 * returned in the same order as `items` so UI reports stay stable.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  if (items.length === 0) return results;
  const concurrency = Math.max(1, Math.min(Math.floor(limit), items.length));
  let next = 0;

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        results[index] = await worker(items[index], index);
      }
    }),
  );
  return results;
}
