import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { actorOf } from "@/lib/server/session";
import { deleteSample, moveSample, updateSample } from "@/lib/server/ots-catalogue";

type Ctx = { params: Promise<{ sampleId: string }> };

export const PATCH = withUser<Ctx>({ permission: "catalog.manage" }, async (req, user, ctx) => {
  const id = z.uuid().parse((await ctx.params).sampleId);
  const b = await req.json();
  if (b?.move === "up" || b?.move === "down") {
    await moveSample(actorOf(user), id, b.move);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ sample: await updateSample(actorOf(user), id, b) });
});

export const DELETE = withUser<Ctx>({ permission: "catalog.manage" }, async (_req, user, ctx) => {
  const id = z.uuid().parse((await ctx.params).sampleId);
  await deleteSample(actorOf(user), id);
  return NextResponse.json({ ok: true });
});
