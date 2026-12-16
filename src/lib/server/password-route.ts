import "server-only";
import { NextResponse } from "next/server";
import { env } from "./env";

/** Shared bits of the email and password sign-in endpoints. */

export function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** Same-origin only: stops another site posting credentials into our sign-in (login CSRF). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set([new URL(env.appUrl).origin]);
  // Local review: the page may be open on localhost or 127.0.0.1.
  const host = req.headers.get("host");
  if (!env.isProduction && host) allowed.add(`http://${host}`);
  return allowed.has(origin);
}

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v = await req.json();
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** User-facing text for each failure. */
export const PASSWORD_ERRORS: Record<string, string> = {
  invalid: "Email or password is incorrect.",
  staff: "Ethara staff accounts are set up by an admin. Sign in with the password you were given.",
  pending: "Your account is waiting for approval. Your Ethara contact will let you know.",
  disabled: "Your access has been disabled.",
  not_authorized: "This account doesn't have access any more. Your Ethara contact can restore it.",
  exists: "An account with this email already exists. Sign in instead.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  bad_request: "Something was missing. Check the form and try again.",
};
