import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { env } from "@/lib/server/env";
import { randomToken } from "@/lib/server/crypto";
import { GIS_NONCE_COOKIE } from "@/lib/server/google/identity";

/**
 * Issues the one-time nonce for the Google Identity Services button. Google
 * embeds it in the ID token; the sign-in endpoint accepts the token only if it
 * matches this httpOnly cookie, so a token can't be replayed or injected from
 * another browser.
 */
export async function POST() {
  const nonce = randomToken(24);
  const jar = await cookies();
  jar.set(GIS_NONCE_COOKIE, nonce, { httpOnly: true, secure: env.isProduction, sameSite: "strict", path: "/api/auth/google", maxAge: 600 });
  return NextResponse.json({ nonce }, { headers: { "cache-control": "no-store" } });
}
