import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { actorOf } from "@/lib/server/session";
import { deleteDataset, updateDataset } from "@/lib/server/ots-catalogue";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withUser<Ctx>({ permission: "catalog.manage" }, async (req, user, ctx) => {
  const id = z.uuid().parse((await ctx.params).id);
  return NextResponse.json({ dataset: await updateDataset(actorOf(user), id, await req.json()) });
});

export const DELETE = withUser<Ctx>({ permission: "catalog.manage" }, async (_req, user, ctx) => {
  const id = z.uuid().parse((await ctx.params).id);
  await deleteDataset(actorOf(user), id);
  return NextResponse.json({ ok: true });
});
