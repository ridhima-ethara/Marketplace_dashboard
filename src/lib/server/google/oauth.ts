import "server-only";
import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { env } from "../env";
import { query, queryOne } from "../db";
import { decrypt, encrypt } from "../crypto";

/**
 * Scopes for the separate Google Drive authorisation (sign-in itself uses
 * Google Identity Services, see identity.ts). openid/email let the callback
 * confirm Drive was granted by the same Google account that signed in.
 */
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  // Read-only Drive access: lists sample folders and reads file content and
  // the source sheet (the Sheets API accepts drive.readonly for reads).
  "https://www.googleapis.com/auth/drive.readonly",
];

/** Sign-in only: identity, no Drive. Used for everyone, including external buyers. */
export const SIGNIN_SCOPES = ["openid", "email", "profile"];

const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

export function redirectUri() {
  return `${env.appUrl}/api/auth/callback`;
}

export function pkceChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function buildAuthUrl(p: {
  state: string;
  nonce: string;
  codeVerifier: string;
  forceConsent: boolean;
  loginHint?: string;
  selectAccount?: boolean;
  /** "signin" asks for identity only (no Drive, no Workspace hint), so external buyers can use it. */
  purpose?: "signin" | "drive";
}) {
  const drive = p.purpose !== "signin";
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", env.googleClientId);
  u.searchParams.set("redirect_uri", redirectUri());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", (drive ? GOOGLE_SCOPES : SIGNIN_SCOPES).join(" "));
  u.searchParams.set("state", p.state);
  u.searchParams.set("nonce", p.nonce);
  u.searchParams.set("code_challenge", pkceChallenge(p.codeVerifier));
  u.searchParams.set("code_challenge_method", "S256");
  if (drive) {
    u.searchParams.set("access_type", "offline");
    u.searchParams.set("include_granted_scopes", "true");
    // Consent is needed whenever no refresh token is held yet, so Drive keeps working across sessions.
    u.searchParams.set("prompt", [p.selectAccount && "select_account", p.forceConsent ? "consent" : "none"].filter(Boolean).join(" "));
    // Hint only — the domain is enforced server-side after token verification.
    if (env.allowedEmailDomains.length === 1) u.searchParams.set("hd", env.allowedEmailDomains[0]);
  } else if (p.selectAccount) {
    u.searchParams.set("prompt", "select_account");
  }
  if (p.loginHint) u.searchParams.set("login_hint", p.loginHint);
  return u.toString();
}

export type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
  id_token: string;
};

export async function exchangeCode(code: string, codeVerifier: string): Promise<TokenResponse> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      code_verifier: codeVerifier,
      client_id: env.googleClientId,
      client_secret: env.googleClientSecret,
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`token exchange failed (${res.status})`);
  return (await res.json()) as TokenResponse;
}

export type GoogleIdClaims = JWTPayload & {
  email?: string;
  email_verified?: boolean;
  hd?: string;
  name?: string;
  picture?: string;
  nonce?: string;
};

export async function verifyIdToken(idToken: string, nonce: string): Promise<GoogleIdClaims> {
  const { payload } = await jwtVerify(idToken, JWKS, {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: env.googleClientId,
  });
  const claims = payload as GoogleIdClaims;
  if (claims.nonce !== nonce) throw new Error("nonce mismatch");
  return claims;
}

export async function storeTokens(userId: string, t: TokenResponse) {
  await query(
    `INSERT INTO oauth_tokens (user_id, scopes, access_token_enc, refresh_token_enc, expires_at)
     VALUES ($1,$2,$3,$4, now() + make_interval(secs => $5))
     ON CONFLICT (user_id) DO UPDATE SET
       scopes = EXCLUDED.scopes,
       access_token_enc = EXCLUDED.access_token_enc,
       refresh_token_enc = COALESCE(EXCLUDED.refresh_token_enc, oauth_tokens.refresh_token_enc),
       expires_at = EXCLUDED.expires_at,
       updated_at = now()`,
    [userId, t.scope, encrypt(t.access_token), t.refresh_token ? encrypt(t.refresh_token) : null, t.expires_in],
  );
}

export class GoogleReauthRequired extends Error {
  code = "google_reauth_required";
}

/** Returns a valid Drive access token for the user, refreshing if needed. Server-side only. */
export async function getGoogleAccessToken(userId: string, forceRefresh = false): Promise<string> {
  const row = await queryOne<{ access_token_enc: string; refresh_token_enc: string | null; expires_at: Date; scopes: string }>(
    `SELECT access_token_enc, refresh_token_enc, expires_at, scopes FROM oauth_tokens WHERE user_id = $1`,
    [userId],
  );
  if (!row) throw new GoogleReauthRequired("No Google authorisation on file");
  if (!row.scopes.includes("drive.readonly")) throw new GoogleReauthRequired("Drive access was not granted");
  if (!forceRefresh && row.expires_at.getTime() - Date.now() > 60_000) return decrypt(row.access_token_enc);
  if (!row.refresh_token_enc) throw new GoogleReauthRequired("Google session expired");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.googleClientId,
      client_secret: env.googleClientSecret,
      refresh_token: decrypt(row.refresh_token_enc),
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new GoogleReauthRequired("Google refresh failed");
  const t = (await res.json()) as { access_token: string; expires_in: number; scope?: string };
  await query(
    `UPDATE oauth_tokens SET access_token_enc = $2, expires_at = now() + make_interval(secs => $3),
       scopes = COALESCE($4, scopes), updated_at = now() WHERE user_id = $1`,
    [userId, encrypt(t.access_token), t.expires_in, t.scope ?? null],
  );
  return t.access_token;
}

export async function revokeGoogleTokens(userId: string) {
  await query(`DELETE FROM oauth_tokens WHERE user_id = $1`, [userId]);
}
