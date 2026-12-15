// In-process sliding-window limiter. Adequate for a single-instance internal
// deployment; swap for Redis if the app is scaled horizontally.
const hits = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowSeconds: number): boolean {
  const now = Date.now();
  const windowStart = now - windowSeconds * 1000;
  const arr = (hits.get(key) ?? []).filter((t) => t > windowStart);
  if (arr.length >= limit) {
    hits.set(key, arr);
    return false;
  }
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 10_000) {
    for (const [k, v] of hits) if (!v.some((t) => t > windowStart)) hits.delete(k);
  }
  return true;
}
