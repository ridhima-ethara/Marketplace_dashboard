// Indexes every linked sample folder (file names, types, sizes) using a
// signed-in admin's read-only Google token, so the dashboard can show what
// each company's samples contain. Same as "Index all folders" in the app.
// Usage: npm run drive:index [admin-email]
import { pool } from "../src/lib/server/db";
import { indexLead } from "../src/lib/server/samples";
import type { CurrentUser } from "../src/lib/server/session";

async function main() {
  const email = process.argv[2];
  const { rows } = await pool().query<{ id: string; email: string }>(
    `SELECT u.id, u.email FROM users u JOIN oauth_tokens t ON t.user_id = u.id
      WHERE u.role = 'admin' AND u.status = 'active' ${email ? "AND u.email = $1" : ""}
      ORDER BY u.last_login_at DESC NULLS LAST LIMIT 1`,
    email ? [email.toLowerCase()] : [],
  );
  if (!rows[0]) throw new Error("No signed-in admin with a stored Google token. Sign in once in the app first.");
  // indexLead only uses the id (for the user's own Drive token) and permissions for scoping.
  const admin = { id: rows[0].id, email: rows[0].email, permissions: new Set(["leads.view_all"]) } as unknown as CurrentUser;

  const leads = await pool().query<{ id: string }>(
    `SELECT DISTINCT l.id FROM active_leads l JOIN drive_mappings m ON m.lead_id = l.id
      WHERE m.status = 'resolved' AND m.drive_mime = 'application/vnd.google-apps.folder' ORDER BY l.id`,
  );
  for (const { id } of leads.rows) {
    try {
      const r = await indexLead(admin, id);
      console.log(`${id}: ${r.items} items in ${r.folders} folders${r.truncated ? " (truncated)" : ""}`);
    } catch (e) {
      console.log(`${id}: failed — ${(e as Error).message}`);
    }
  }
}

main()
  .catch((e) => {
    console.error("Indexing failed:", (e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
