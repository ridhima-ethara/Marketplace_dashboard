import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { env } from "@/lib/server/env";
import { clientInfo } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { recordLoginEvent } from "@/lib/server/audit";
import { logger } from "@/lib/server/logger";
import { GIS_NONCE_COOKIE, landingFor, needsDriveGrant, signInWithClaims, verifyGisCredential } from "@/lib/server/google/identity";
import { safeReturnTo } from "@/lib/shared/auth-links";

const IDP = "google_identity_services";

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/**
 * Receives the ID token (credential) from the "Sign in with Google" button,
 * verifies it server-side and starts a session. Responds with where the
 * browser should go next: the requested sample, or first the one-time
 * read-only Google Drive authorisation if it hasn't been granted yet.
 */
export async function POST(req: Request) {
  // Same-origin only: the credential must come from our own sign-in page.
  const origin = req.headers.get("origin");
  if (!origin || origin !== new URL(env.appUrl).origin) return json(403, { error: "bad_origin" });
  if (!env.googleConfigured) return json(503, { error: "not_configured" });

  const { ip, userAgent } = await clientInfo();
  if (!rateLimit(`gis:${ip ?? "unknown"}`, 30, 300)) return json(429, { error: "rate_limited" });

  const jar = await cookies();
  const nonce = jar.get(GIS_NONCE_COOKIE)?.value;
  jar.delete({ name: GIS_NONCE_COOKIE, path: "/api/auth/google" }); // single use

  let body: { credential?: unknown; returnTo?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "bad_request" });
  }
  const returnTo = safeReturnTo(typeof body.returnTo === "string" ? body.returnTo : null);
  const credential = typeof body.credential === "string" && body.credential.length < 8192 ? body.credential : null;
  const base = { idp: IDP, ip, userAgent, event: "login" as const, result: "failure" as const };
  if (!credential || !nonce) {
    await recordLoginEvent({ ...base, reason: nonce ? "missing_credential" : "missing_nonce" });
    return json(400, { error: "expired" });
  }

  let claims;
  try {
    claims = await verifyGisCredential(credential, nonce);
  } catch (err) {
    logger.warn("auth.gis_verification_failed", { error: String(err) });
    await recordLoginEvent({ ...base, reason: "token_verification_failed" });
    return json(401, { error: "verification" });
  }

  const out = await signInWithClaims(claims, { returnTo, ip, userAgent, idp: IDP });
  if (!out.ok) return json(403, { error: out.reason });

  const landing = landingFor(out.role, returnTo);
  const redirect = (await needsDriveGrant(out.userId, out.role)) ? `/api/auth/drive?returnTo=${encodeURIComponent(landing)}` : landing;
  return json(200, { redirect });
}
