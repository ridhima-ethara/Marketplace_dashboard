import { NextResponse } from "next/server";
import { withUser, HttpError } from "@/lib/server/api";
import { env } from "@/lib/server/env";
import { syncFromSheet } from "@/lib/server/google/sheet-sync";
import { SourceValidationError } from "@/lib/server/importer";
import { recordAdminAudit, recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";

/** Pull the latest pipeline rows + sample hyperlinks from the source Google Sheet. */
export const POST = withUser(
  { permission: "integrations.manage", rate: { bucket: "sheet-sync", limit: 6, windowSeconds: 300 } },
  async (_req, user) => {
    const id = env.sourceSpreadsheetId;
    if (!id) throw new HttpError(400, "SOURCE_SPREADSHEET_ID is not configured");
    const actor = actorOf(user);
    try {
      const out = await syncFromSheet(user.id, user.email, id, env.sourceSheetGid);
      await recordAdminAudit(actor, { action: "source.synced", targetType: "google_sheet", targetId: id, after: out });
      await recordAudit(actor, {
        action: "integration.config_changed",
        result: "success",
        resourceType: "google_sheet",
        resourceId: id,
        resourceName: "Pipeline source sheet sync",
        metadata: out,
      });
      return NextResponse.json(out);
    } catch (err) {
      await recordAudit(actor, {
        action: "integration.config_changed",
        result: "failure",
        resourceType: "google_sheet",
        resourceId: id,
        resourceName: "Pipeline source sheet sync",
        metadata: { error: (err as Error).message },
      });
      if (err instanceof SourceValidationError) {
        return NextResponse.json({ error: { message: err.message, report: err.report } }, { status: 422 });
      }
      if (err instanceof Error && /cannot read the source sheet|not found|Sheets returned/.test(err.message)) {
        throw new HttpError(400, err.message);
      }
      throw err;
    }
  },
);
