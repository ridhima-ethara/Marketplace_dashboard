// Runs the same sync as Integrations & Settings → "Sync from Google Sheet",
// using a signed-in admin's stored (read-only) Google token.
// Usage: npm run db:sync-sheet [admin-email]
import { pool } from "../src/lib/server/db";
import { env } from "../src/lib/server/env";
import { syncFromSheet } from "../src/lib/server/google/sheet-sync";
import { recordAdminAudit, recordAudit } from "../src/lib/server/audit";

async function main() {
  const email = process.argv[2];
  const { rows } = await pool().query<{ id: string; email: string }>(
    `SELECT u.id, u.email FROM users u JOIN oauth_tokens t ON t.user_id = u.id
      WHERE u.role = 'admin' AND u.status = 'active' ${email ? "AND u.email = $1" : ""}
      ORDER BY u.last_login_at DESC NULLS LAST LIMIT 1`,
    email ? [email.toLowerCase()] : [],
  );
  const admin = rows[0];
  if (!admin) throw new Error("No signed-in admin with a stored Google token. Sign in once in the app first.");
  if (!env.sourceSpreadsheetId) throw new Error("SOURCE_SPREADSHEET_ID is not set");

  const out = await syncFromSheet(admin.id, admin.email, env.sourceSpreadsheetId, env.sourceSheetGid);
  const actor = { userId: admin.id, email: admin.email, sessionId: null, ip: null };
  await recordAdminAudit(actor, { action: "source.synced", targetType: "google_sheet", targetId: env.sourceSpreadsheetId, after: out });
  await recordAudit(actor, {
    action: "integration.config_changed",
    result: "success",
    resourceType: "google_sheet",
    resourceId: env.sourceSpreadsheetId,
    resourceName: "Pipeline source sheet sync (CLI)",
    metadata: out,
  });
  console.log(JSON.stringify({ records: out.result, links: out.resolution }, null, 2));
}

main()
  .catch((e) => {
    console.error("Sync failed:", (e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
