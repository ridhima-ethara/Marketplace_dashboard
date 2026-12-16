import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { env } from "@/lib/server/env";
import { randomToken } from "@/lib/server/crypto";
import { buildAuthUrl } from "@/lib/server/google/oauth";
import { hasDriveAccess } from "@/lib/server/google/identity";
import { rateLimit } from "@/lib/server/rate-limit";
import { clientInfo, getCurrentUser } from "@/lib/server/session";
import { safeReturnTo, signInHref } from "@/lib/shared/auth-links";

const DRIVE_FLOW_COOKIE = "ethara_oauth";

/**
 * Google Drive API authorisation, separate from sign-in. A signed-in user
 * grants read-only Drive access once (authorisation code + PKCE). Tokens are
 * exchanged and stored encrypted on the server and never reach the browser.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const returnTo = safeReturnTo(url.searchParams.get("returnTo"));
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL(signInHref(returnTo), env.appUrl));
  if (!env.googleConfigured) return NextResponse.redirect(new URL(returnTo, env.appUrl));
  // Buyers never get Drive access: catalogue samples are served from Ethara's own storage.
  if (user.role === "buyer") return NextResponse.redirect(new URL("/catalogue", env.appUrl));

  const { ip } = await clientInfo();
  if (!rateLimit(`drive-auth:${ip ?? "unknown"}`, 30, 300)) return NextResponse.redirect(new URL(returnTo, env.appUrl));

  const state = randomToken(24);
  const nonce = randomToken(24);
  const codeVerifier = randomToken(48);
  const jar = await cookies();
  jar.set(DRIVE_FLOW_COOKIE, JSON.stringify({ state, nonce, codeVerifier, returnTo, userId: user.id }), {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/api/auth",
    maxAge: 600,
  });
  const forceConsent = url.searchParams.get("consent") === "1" || !(await hasDriveAccess(user.id));
  return NextResponse.redirect(buildAuthUrl({ state, nonce, codeVerifier, forceConsent, loginHint: user.email }));
}
