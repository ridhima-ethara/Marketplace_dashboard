// Pre-builds the slow previews (CAD/archive images, converted videos) so the
// first person to open them doesn't wait. Results are cached per file version
// and shared by everyone, so this only needs re-running when files change.
// Usage: npm run previews:warm [admin-email]
import { pool } from "../src/lib/server/db";
import { getCadManifest, getTranscoded } from "../src/lib/server/samples";
import { cadExt } from "../src/lib/server/cad-preview";
import { TRANSCODE_EXT } from "../src/lib/server/transcode";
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
  // Only the id (for the admin's own Drive token) and the preview permission are used.
  const admin = { id: rows[0].id, email: rows[0].email, permissions: new Set(["samples.preview"]) } as unknown as CurrentUser;

  const files = await pool().query<{ drive_id: string; name: string }>(
    `SELECT DISTINCT ON (drive_id) drive_id, name FROM drive_items WHERE NOT is_folder ORDER BY drive_id`,
  );
  const todo = files.rows.filter((f) => cadExt(f.name) || TRANSCODE_EXT.test(f.name));
  console.log(`${todo.length} files to prepare`);
  let done = 0;
  for (const f of todo) {
    const t = Date.now();
    try {
      const what = TRANSCODE_EXT.test(f.name)
        ? (await getTranscoded(admin, f.drive_id, "mp4"))
          ? "video ready"
          : "no video"
        : `${(await getCadManifest(admin, f.drive_id)).count} preview(s)`;
      done++;
      if (Date.now() - t > 2000) console.log(`${done}/${todo.length} ${f.name}: ${what} (${Math.round((Date.now() - t) / 1000)}s)`);
    } catch (e) {
      done++;
      console.log(`${done}/${todo.length} ${f.name}: failed — ${(e as Error).message}`);
    }
  }
  console.log("done");
}

main()
  .catch((e) => {
    console.error("Warm-up failed:", (e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
