/**
 * Where to send someone after sign-in. Only same-origin page paths are
 * accepted, so the parameter can't be used as an open redirect or to land a
 * browser on a raw API response.
 */
export function safeReturnTo(v: string | null | undefined, fallback = "/pipeline"): string {
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\") || v.startsWith("/api/")) return fallback;
  if (/[\u0000-\u001f]/.test(v)) return fallback;
  return v.slice(0, 2000);
}

/** The Google sign-in page (Google Identity Services); comes back to `returnTo` once the session exists. */
export function signInHref(returnTo: string): string {
  return `/login?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`;
}

/** Request header the proxy sets with the requested path + query, for building return URLs on the server. */
export const PATH_HEADER = "x-ethara-path";

/** Page sections that require a signed-in session; everything else in the dashboard is public. */
export const PROTECTED_PAGE_PREFIXES = ["/audit", "/admin"] as const;

export function isProtectedPage(pathname: string): boolean {
  return PROTECTED_PAGE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
