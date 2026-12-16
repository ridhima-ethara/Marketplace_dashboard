import { NextResponse, type NextRequest } from "next/server";
import { isProtectedPage, signInHref, PATH_HEADER } from "@/lib/shared/auth-links";

// Every page except "/", /login and the catalogue needs a session. This is
// only an optimistic gate, so a
// visitor without a session cookie goes straight to sign-in and then back to
// the exact URL they asked for. Every page and API route still re-checks the
// session, expiry and permissions on the server (src/lib/server/session.ts,
// src/lib/server/api.ts), so this file is not the security boundary.
/**
 * Content Security Policy with a per-request nonce. Next.js reads the nonce
 * from the request header and stamps it on its own scripts; anything those
 * scripts load (page chunks, the Google button, the DICOM and STEP decoders)
 * is allowed through 'strict-dynamic'. Injected markup can't run script.
 */
function contentSecurityPolicy(nonce: string): string {
  const dev = process.env.NODE_ENV !== "production";
  const gsi = "https://accounts.google.com/gsi/";
  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline' ${gsi}style`,
    `img-src 'self' data: blob: https://lh3.googleusercontent.com`,
    `font-src 'self' data:`,
    `media-src 'self' blob:`,
    `connect-src 'self' ${gsi}${dev ? " ws: wss:" : ""}`,
    `frame-src ${gsi}`,
    `worker-src 'self' blob:`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const signedOut = !req.cookies.has("ethara_session");
  if (signedOut && !pathname.startsWith("/api/") && isProtectedPage(pathname)) {
    return NextResponse.redirect(new URL(signInHref(pathname + search), req.url));
  }
  // A shared link straight to a sample folder/file on a company page.
  const sp = req.nextUrl.searchParams;
  if (signedOut && pathname.startsWith("/companies/") && (sp.has("file") || sp.has("folder"))) {
    return NextResponse.redirect(new URL(signInHref(`${pathname}${search}`), req.url));
  }
  // Let server components build an accurate return URL if they need to send
  // someone to sign in.
  const headers = new Headers(req.headers);
  headers.set(PATH_HEADER, pathname + search);
  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce);
  headers.set("content-security-policy", csp);
  headers.set("x-nonce", nonce); // for the few inline scripts we write ourselves
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|brand|vendor|favicon.ico|robots.txt).*)"],
};
