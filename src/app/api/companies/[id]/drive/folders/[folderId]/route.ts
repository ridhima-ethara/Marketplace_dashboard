import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { requireLead, listFolder } from "@/lib/server/samples";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { DriveError } from "@/lib/server/google/drive";

type Ctx = { params: Promise<{ id: string; folderId: string }> };

export const GET = withUser<Ctx>(
  { permission: ["samples.preview", "qc.view_reports"], rate: { bucket: "drive", limit: 240, windowSeconds: 60 } },
  async (req, user, ctx) => {
    const { id, folderId } = await ctx.params;
    await requireLead(user, id);
    const refresh = new URL(req.url).searchParams.get("refresh") === "1";
    try {
      const out = await listFolder(user, id, folderId, refresh);
      await recordAudit(actorOf(user), {
        action: "sample_folder.opened",
        result: "success",
        leadId: id,
        resourceType: "drive_folder",
        resourceId: folderId,
        resourceName: out.folder.name,
        metadata: { itemCount: out.items.length, fromCache: out.fromCache },
        dedupeSeconds: 30,
      });
      return NextResponse.json(out);
    } catch (err) {
      await recordAudit(actorOf(user), {
        action: "sample_folder.opened",
        result: "failure",
        leadId: id,
        resourceType: "drive_folder",
        resourceId: folderId,
        metadata: { reason: err instanceof DriveError ? err.reason : (err as Error).message },
        dedupeSeconds: 30,
      });
      throw err;
    }
  },
);
