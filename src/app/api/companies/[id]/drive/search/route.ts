import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { requireLead, searchItems } from "@/lib/server/samples";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withUser<Ctx>({ permission: "samples.preview" }, async (req, user, ctx) => {
  const { id } = await ctx.params;
  await requireLead(user, id);
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 120);
  if (!q) return NextResponse.json({ results: [] });
  const results = await searchItems(id, q);
  await recordAudit(actorOf(user), {
    action: "search.performed",
    result: "success",
    leadId: id,
    resourceType: "sample_files",
    metadata: { query: q, results: results.length },
    dedupeSeconds: 10,
  });
  return NextResponse.json({ results });
});
