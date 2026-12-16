import { NextResponse } from "next/server";
import { env } from "@/lib/server/env";
import { signOut, clientInfo } from "@/lib/server/session";
import { recordAudit, recordLoginEvent } from "@/lib/server/audit";
import { queryOne } from "@/lib/server/db";

// POST only, so a cross-site link or image tag can't sign a user out.
export async function POST() {
  const user = await signOut();
  if (user) {
    const { ip, userAgent } = await clientInfo();
    const session = await queryOne<{ idp: string }>(`SELECT idp FROM sessions WHERE id = $1`, [user.sessionId]);
    await recordLoginEvent({
      event: "logout",
      result: "success",
      email: user.email,
      userId: user.id,
      idp: session?.idp ?? null,
      sessionId: user.sessionId,
      ip,
      userAgent,
    });
    await recordAudit(
      { userId: user.id, email: user.email, sessionId: user.sessionId, ip },
      { action: "auth.signed_out", result: "success" },
    );
  }
  // Public pages stay open after sign-out; everything else needs signing in again.
  return NextResponse.redirect(new URL("/login?signed_out=1", env.appUrl), { status: 303 });
}
