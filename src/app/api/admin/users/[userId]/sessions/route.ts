import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { revokeSessions } from "@/lib/server/admin";
import { actorOf } from "@/lib/server/session";

type Ctx = { params: Promise<{ userId: string }> };

/** Sign a user out everywhere. */
export const DELETE = withUser<Ctx>({ permission: "users.manage" }, async (_req, user, ctx) => {
  const { userId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  const n = await revokeSessions(actorOf(user), userId);
  return NextResponse.json({ revoked: n });
});
