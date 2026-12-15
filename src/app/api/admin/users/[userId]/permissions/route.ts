import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { setUserPermissions } from "@/lib/server/admin";
import { actorOf } from "@/lib/server/session";
import { ALL_PERMISSIONS, type Permission } from "@/lib/shared/permissions";

type Ctx = { params: Promise<{ userId: string }> };

const body = z.object({
  // true = grant, false = revoke, null = back to the role default
  changes: z.record(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]), z.boolean().nullable()),
});

/** Grant or revoke module-level permissions for one user (Admin Console only). */
export const PUT = withUser<Ctx>({ permission: "users.manage" }, async (req, user, ctx) => {
  const { userId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  const b = body.parse(await req.json());
  await setUserPermissions(actorOf(user), userId, b.changes);
  return NextResponse.json({ ok: true });
});
