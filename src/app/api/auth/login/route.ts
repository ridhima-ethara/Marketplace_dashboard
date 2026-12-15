import { NextResponse } from "next/server";
import { env } from "@/lib/server/env";
import { getCurrentUser } from "@/lib/server/session";
import { safeReturnTo, signInHref } from "@/lib/shared/auth-links";

/**
 * Kept for old links. Signed-out visitors go to the Google sign-in page
 * (Google Identity Services); signed-in users continue to the Drive authorisation.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const returnTo = safeReturnTo(url.searchParams.get("returnTo"));
  if (!(await getCurrentUser())) return NextResponse.redirect(new URL(signInHref(returnTo), env.appUrl));
  const consent = url.searchParams.get("consent") === "1" ? "&consent=1" : "";
  return NextResponse.redirect(new URL(`/api/auth/drive?returnTo=${encodeURIComponent(returnTo)}${consent}`, env.appUrl));
}
