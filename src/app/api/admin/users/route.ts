import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { listUsers, addApprovedUser, rolePermissionMatrix } from "@/lib/server/admin";
import { actorOf } from "@/lib/server/session";
import { ASSIGNABLE_ROLES } from "@/lib/shared/permissions";
import { query } from "@/lib/server/db";

export const GET = withUser({ permission: "users.manage" }, async () => {
  const [users, matrix, companies] = await Promise.all([
    listUsers(),
    rolePermissionMatrix(),
    query<{ id: string; company: string }>(`SELECT id, company FROM active_leads ORDER BY id`),
  ]);
  return NextResponse.json({ users, matrix, companies });
});

// Any email can be added; it becomes usable at that person's first Google sign-in.
const addBody = z.object({ email: z.string().email().max(200), role: z.enum(ASSIGNABLE_ROLES) });

export const POST = withUser({ permission: "users.manage" }, async (req, user) => {
  const b = addBody.parse(await req.json());
  const id = await addApprovedUser(actorOf(user), b.email, b.role);
  return NextResponse.json({ id }, { status: 201 });
});
