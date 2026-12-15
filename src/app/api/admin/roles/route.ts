import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { setRolePermissions } from "@/lib/server/admin";
import { actorOf } from "@/lib/server/session";
import { ROLES, ALL_PERMISSIONS, type Permission } from "@/lib/shared/permissions";

const body = z.object({ role: z.enum(ROLES), permissions: z.array(z.string()).max(50) });

export const PUT = withUser({ permission: "users.manage" }, async (req, user) => {
  const b = body.parse(await req.json());
  const perms = b.permissions.filter((p): p is Permission => (ALL_PERMISSIONS as string[]).includes(p));
  await setRolePermissions(actorOf(user), b.role, perms);
  return NextResponse.json({ ok: true });
});
