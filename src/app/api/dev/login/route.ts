import { NextResponse } from "next/server";
import { clientInfo } from "@/lib/server/session";
import { landingFor, signInVerified } from "@/lib/server/google/identity";
import { devLoginEmail, devLoginEnabled } from "@/lib/server/dev-login";
import { safeReturnTo } from "@/lib/shared/auth-links";

/** Local review sign-in (see src/lib/server/dev-login.ts). 404 anywhere else. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  // req.url is rebuilt as localhost under `next dev`, so check the Host the
  // browser actually sent (also blocks DNS rebinding). `npm run dev` binds to
  // 127.0.0.1, so other machines on the network can't reach this at all.
  const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "").toLowerCase();
  const local = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  const email = devLoginEmail(url.searchParams.get("as"));
  if (!devLoginEnabled() || !local || !email) return new NextResponse(null, { status: 404 });
  const returnTo = safeReturnTo(url.searchParams.get("returnTo"), "/catalogue");
  const { ip, userAgent } = await clientInfo();
  const out = await signInVerified({ email, sub: null, hd: null, name: null, picture: null }, { returnTo, ip, userAgent, idp: "dev" });
  if (!out.ok) return NextResponse.redirect(new URL(`/login?error=${out.reason}&returnTo=${encodeURIComponent(returnTo)}`, url));
  return NextResponse.redirect(new URL(landingFor(out.role, returnTo), url));
}
