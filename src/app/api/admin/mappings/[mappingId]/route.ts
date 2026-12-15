import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser, HttpError } from "@/lib/server/api";
import { queryOne, query } from "@/lib/server/db";
import { extractDriveId, getFileMeta, effective, DriveError } from "@/lib/server/google/drive";
import { recordAdminAudit, recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";

type Ctx = { params: Promise<{ mappingId: string }> };
const body = z.object({ driveUrlOrId: z.string().max(500).nullable() });

/**
 * Manually map a sheet reference to a Drive item. The ID is verified against
 * the Drive API with the admin's own account before it is accepted, so a
 * description can never be stored as if it were a resource.
 */
export const PUT = withUser<Ctx>({ permission: "integrations.manage" }, async (req, user, ctx) => {
  const { mappingId } = await ctx.params;
  const id = Number(mappingId);
  if (!Number.isInteger(id)) throw new HttpError(404, "Not found");
  const before = await queryOne(`SELECT m.* FROM drive_mappings m JOIN active_leads l ON l.id = m.lead_id WHERE m.id = $1`, [id]);
  if (!before) throw new HttpError(404, "Mapping not found");
  const { driveUrlOrId } = body.parse(await req.json());
  const actor = actorOf(user);

  if (!driveUrlOrId) {
    await query(
      `UPDATE drive_mappings SET drive_id = NULL, drive_mime = NULL, drive_name = NULL, status = 'unresolved',
         resolution_source = NULL, note = 'Mapping cleared by admin', resolved_by = $2, resolved_at = now() WHERE id = $1`,
      [id, user.email],
    );
  } else {
    const driveId = extractDriveId(driveUrlOrId);
    if (!driveId) throw new HttpError(400, "That is not a Google Drive link or ID");
    let meta;
    try {
      meta = await getFileMeta(user.id, driveId);
    } catch (err) {
      throw new HttpError(400, err instanceof DriveError ? `Drive check failed: ${err.message}` : "Drive check failed");
    }
    const eff = effective(meta);
    await query(
      `UPDATE drive_mappings SET drive_id = $2, drive_mime = $3, drive_name = $4, status = 'resolved', resolution_source = 'manual',
         note = NULL, resolved_by = $5, resolved_at = now() WHERE id = $1`,
      [id, eff.id, eff.mimeType, meta.name, user.email],
    );
    await query(`DELETE FROM drive_items WHERE mapping_id = $1`, [id]);
  }
  const after = await queryOne(`SELECT * FROM drive_mappings WHERE id = $1`, [id]);
  await recordAdminAudit(actor, { action: "drive_mapping.updated", targetType: "drive_mapping", targetId: String(id), before, after });
  await recordAudit(actor, {
    action: "integration.config_changed",
    result: "success",
    leadId: (before as { lead_id: string }).lead_id,
    resourceType: "drive_mapping",
    resourceId: String(id),
    resourceName: (before as { label: string }).label,
    metadata: { status: (after as { status: string }).status },
  });
  return NextResponse.json({ mapping: after });
});
