import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { requireLead, indexLead } from "@/lib/server/samples";

type Ctx = { params: Promise<{ id: string }> };

/** Crawls every resolved sample folder for this company so search and file counts cover nested folders. */
export const POST = withUser<Ctx>(
  { permission: "samples.preview", rate: { bucket: "drive-index", limit: 6, windowSeconds: 300 } },
  async (_req, user, ctx) => {
    const { id } = await ctx.params;
    await requireLead(user, id);
    return NextResponse.json(await indexLead(user, id));
  },
);
