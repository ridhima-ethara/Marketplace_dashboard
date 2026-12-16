import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { actorOf } from "@/lib/server/session";
import { removeBuyerAccess } from "@/lib/server/buyer-access";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = withUser<Ctx>({ permission: "catalog.manage" }, async (_req, user, ctx) => {
  const id = z.coerce.number().int().positive().parse((await ctx.params).id);
  await removeBuyerAccess(actorOf(user), id);
  return NextResponse.json({ ok: true });
});
