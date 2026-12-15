import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { updateUser } from "@/lib/server/admin";
import { actorOf } from "@/lib/server/session";
import { ASSIGNABLE_ROLES } from "@/lib/shared/permissions";

type Ctx = { params: Promise<{ userId: string }> };
const patchBody = z.object({
  role: z.enum(ASSIGNABLE_ROLES).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  companies: z.array(z.string().max(40)).max(500).optional(),
});

export const PATCH = withUser<Ctx>({ permission: "users.manage" }, async (req, user, ctx) => {
  const { userId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  await updateUser(actorOf(user), userId, patchBody.parse(await req.json()));
  return NextResponse.json({ ok: true });
});
