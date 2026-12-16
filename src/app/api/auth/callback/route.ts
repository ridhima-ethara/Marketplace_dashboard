import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { env } from "@/lib/server/env";
import { queryOne } from "@/lib/server/db";
import { exchangeCode, storeTokens, verifyIdToken, type GoogleIdClaims } from "@/lib/server/google/oauth";
import { companyFromPath, landingFor, needsDriveGrant, signInWithClaims } from "@/lib/server/google/identity";
import { recordLoginEvent } from "@/lib/server/audit";
import { clientInfo, getCurrentUser } from "@/lib/server/session";
import { recordAudit } from "@/lib/server/audit";
import { logger } from "@/lib/server/logger";
import { safeReturnTo, signInHref } from "@/lib/shared/auth-links";

const DRIVE_FLOW_COOKIE = "ethara_oauth";

/**
 * Return leg of the Google Drive authorisation (not sign-in: sign-in uses
 * Google Identity Services). Exchanges the code server-side, checks Drive was
 * granted by the same Google account that is signed in, and stores the tokens
 * encrypted. Nothing from Google is passed on to the browser.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const jar = await cookies();
  const raw = jar.get(DRIVE_FLOW_COOKIE)?.value;
  jar.delete({ name: DRIVE_FLOW_COOKIE, path: "/api/auth" });

  let flow: { mode?: "signin"; state: string; nonce: string; codeVerifier: string; returnTo: string; userId?: string };
  try {
    flow = JSON.parse(raw ?? "");
  } catch {
    return NextResponse.redirect(new URL("/catalogue", env.appUrl));
  }
  const returnTo = safeReturnTo(flow.returnTo);
  const back = (q: string) => NextResponse.redirect(new URL(`${returnTo}${returnTo.includes("?") ? "&" : "?"}${q}`, env.appUrl));

  if (flow.mode === "signin") return completeSignIn(url, flow, returnTo);

  const user = await getCurrentUser();
  if (!user || user.id !== flow.userId) return NextResponse.redirect(new URL(signInHref(returnTo), env.appUrl));
  if (!flow.state || flow.state !== url.searchParams.get("state")) return back("drive=expired");

  const err = url.searchParams.get("error");
  if (err) {
    // Silent attempt needed the consent screen: ask again with it.
    if (/^(interaction_required|login_required|consent_required|account_selection_required)$/.test(err))
      return NextResponse.redirect(new URL(`/api/auth/drive?consent=1&returnTo=${encodeURIComponent(returnTo)}`, env.appUrl));
    return back("drive=cancelled");
  }
  const code = url.searchParams.get("code");
  if (!code) return back("drive=expired");

  let claims: GoogleIdClaims;
  let tokens;
  try {
    tokens = await exchangeCode(code, flow.codeVerifier);
    claims = await verifyIdToken(tokens.id_token, flow.nonce);
  } catch (e) {
    logger.warn("auth.drive_token_verification_failed", { error: String(e) });
    return back("drive=failed");
  }

  const { ip } = await clientInfo();
  const row = await queryOne<{ idp_subject: string | null }>(`SELECT idp_subject FROM users WHERE id = $1`, [user.id]);
  const companyId = companyFromPath(returnTo);
  if (!claims.sub || claims.sub !== row?.idp_subject) {
    await recordAudit(
      { userId: user.id, email: user.email, sessionId: user.sessionId, ip },
      { action: "drive.connected", result: "denied", leadId: companyId, metadata: { reason: "different_google_account" } },
    );
    return back("drive=wrong_account");
  }
  if (!tokens.scope.includes("drive.readonly")) return back("drive=not_granted");

  await storeTokens(user.id, tokens);
  await recordAudit(
    { userId: user.id, email: user.email, sessionId: user.sessionId, ip },
    { action: "drive.connected", result: "success", leadId: companyId, metadata: { scope: "drive.readonly", requested: returnTo } },
  );
  return NextResponse.redirect(new URL(returnTo, env.appUrl));
}

/** Sign-in leg of the redirect flow: verify Google's ID token, create the session, keep the Drive grant. */
async function completeSignIn(url: URL, flow: { state: string; nonce: string; codeVerifier: string }, returnTo: string) {
  const { ip, userAgent } = await clientInfo();
  const base = { idp: "google", ip, userAgent, event: "login" as const, result: "failure" as const };
  const fail = (reason: string) => NextResponse.redirect(new URL(`/login?error=${reason}&returnTo=${encodeURIComponent(returnTo)}`, env.appUrl));
  if (!flow.state || flow.state !== url.searchParams.get("state")) {
    await recordLoginEvent({ ...base, reason: "state_mismatch" });
    return fail("expired");
  }
  if (url.searchParams.get("error")) {
    await recordLoginEvent({ ...base, reason: `idp_error:${url.searchParams.get("error")}` });
    return fail("cancelled");
  }
  const code = url.searchParams.get("code");
  if (!code) return fail("expired");
  let claims: GoogleIdClaims;
  let tokens;
  try {
    tokens = await exchangeCode(code, flow.codeVerifier);
    claims = await verifyIdToken(tokens.id_token, flow.nonce);
  } catch (e) {
    logger.warn("auth.token_verification_failed", { error: String(e) });
    await recordLoginEvent({ ...base, reason: "token_verification_failed" });
    return fail("verification");
  }
  const out = await signInWithClaims(claims, { returnTo, ip, userAgent, idp: "google" });
  if (!out.ok) return fail(out.reason);
  if (tokens.scope.includes("drive.readonly")) await storeTokens(out.userId, tokens);
  const landing = landingFor(out.role, returnTo);
  if (await needsDriveGrant(out.userId, out.role))
    return NextResponse.redirect(new URL(`/api/auth/drive?returnTo=${encodeURIComponent(landing)}`, env.appUrl));
  return NextResponse.redirect(new URL(landing, env.appUrl));
}
