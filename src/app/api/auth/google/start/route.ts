import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { env } from "@/lib/server/env";
import { randomToken } from "@/lib/server/crypto";
import { buildAuthUrl } from "@/lib/server/google/oauth";
import { rateLimit } from "@/lib/server/rate-limit";
import { clientInfo, getCurrentUser } from "@/lib/server/session";
import { safeReturnTo } from "@/lib/shared/auth-links";

/**
 * "Continue with Google" via Google's OAuth 2.0 / OpenID Connect redirect
 * (authorisation code + PKCE + nonce). Asks for identity only (openid, email,
 * profile), so external buyers see a plain sign-in screen; staff are sent on
 * to the separate read-only Drive authorisation afterwards if they need it.
 * The callback verifies Google's ID token on the server. Works with the
 * registered redirect URI alone, so it doesn't depend on the JavaScript-origin
 * setting the Google Identity Services button needs.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const returnTo = safeReturnTo(url.searchParams.get("returnTo"));
  if (await getCurrentUser()) return NextResponse.redirect(new URL(returnTo, env.appUrl));
  if (!env.googleConfigured) return NextResponse.redirect(new URL(`/login?error=not_configured&returnTo=${encodeURIComponent(returnTo)}`, env.appUrl));
  const { ip } = await clientInfo();
  if (!rateLimit(`login:${ip ?? "unknown"}`, 30, 300))
    return NextResponse.redirect(new URL(`/login?error=rate_limited&returnTo=${encodeURIComponent(returnTo)}`, env.appUrl));

  const state = randomToken(24);
  const nonce = randomToken(24);
  const codeVerifier = randomToken(48);
  const jar = await cookies();
  jar.set("ethara_oauth", JSON.stringify({ mode: "signin", state, nonce, codeVerifier, returnTo }), {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/api/auth",
    maxAge: 600,
  });
  return NextResponse.redirect(buildAuthUrl({ state, nonce, codeVerifier, forceConsent: false, selectAccount: true, purpose: "signin" }));
}
