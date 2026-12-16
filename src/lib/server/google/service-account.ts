import "server-only";
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

/**
 * Read-only Drive access as a Google service account, for the catalogue's
 * file sets. The Drive folder stays where it is; it is shared (Viewer) with
 * the service account's email, so no person's sign-in is needed and nothing
 * breaks when someone leaves.
 *
 * Key: GOOGLE_SERVICE_ACCOUNT_KEY_FILE (path to the JSON key) or
 * GOOGLE_SERVICE_ACCOUNT_KEY (the JSON itself, or base64 of it).
 */

/** Stands in for a user id wherever Drive calls take one. */
export const SERVICE_ACCOUNT = "service-account";

const SCOPE = "https://www.googleapis.com/auth/drive.readonly";

type Key = { client_email: string; private_key: string; token_uri?: string };

let cachedKey: Key | null | undefined;
let cachedToken: { token: string; expires: number } | null = null;

function loadKey(): Key | null {
  if (cachedKey !== undefined) return cachedKey;
  const file = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE?.trim();
  const inline = process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.trim();
  let raw: string | null = null;
  if (file) raw = readFileSync(file, "utf8");
  else if (inline) raw = inline.startsWith("{") ? inline : Buffer.from(inline, "base64").toString("utf8");
  if (!raw) return (cachedKey = null);
  const k = JSON.parse(raw) as Key;
  if (!k.client_email || !k.private_key) throw new Error("The service account key is missing client_email or private_key");
  return (cachedKey = k);
}

export function serviceAccountConfigured(): boolean {
  return loadKey() !== null;
}

export function serviceAccountEmail(): string | null {
  return loadKey()?.client_email ?? null;
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64url");

/** An access token for the service account, cached until shortly before it expires. */
export async function serviceAccountToken(force = false): Promise<string> {
  if (!force && cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.token;
  const key = loadKey();
  if (!key) throw new Error("No service account key configured");
  const tokenUri = key.token_uri ?? "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 }),
  )}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key.private_key);
  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${b64url(signature)}`,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Service account sign-in failed (${res.status})`);
  const t = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { token: t.access_token, expires: Date.now() + t.expires_in * 1000 };
  return t.access_token;
}
