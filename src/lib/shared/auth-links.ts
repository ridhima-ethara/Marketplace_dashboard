/**
 * Where to send someone after sign-in. Only same-origin page paths are
 * accepted, so the parameter can't be used as an open redirect or to land a
 * browser on a raw API response.
 */
export function safeReturnTo(v: string | null | undefined, fallback = "/"): string {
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

/**
 * Pages open without a session: "/" (which sends everyone to the catalogue),
 * sign-in, and the catalogue itself. Signed-out visitors can browse the
 * catalogue and open each dataset's first sample; the other samples, requests
 * and every staff page need a session (enforced again on the server).
 */
export const PUBLIC_PAGES = ["/", "/login"] as const;

export function isPublicCataloguePath(pathname: string): boolean {
  return pathname === "/catalogue" || pathname.startsWith("/catalogue/");
}

export function isProtectedPage(pathname: string): boolean {
  return !(PUBLIC_PAGES as readonly string[]).includes(pathname) && !isPublicCataloguePath(pathname);
}
