import { NextResponse, type NextRequest } from "next/server";
import { isProtectedPage, signInHref, PATH_HEADER } from "@/lib/shared/auth-links";

// The dashboard (overview, pipeline, companies, QC, analytics) is public.
// This is only an optimistic gate for the signed-in sections, so a visitor
// without a session cookie goes straight to Google sign-in and then back to the
// exact URL they asked for. Every page and API route still re-checks the
// session, expiry and permissions on the server (src/lib/server/session.ts,
// src/lib/server/api.ts), so this file is not the security boundary.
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
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|brand|vendor|favicon.ico).*)"],
};
