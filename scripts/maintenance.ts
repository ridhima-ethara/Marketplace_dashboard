// Scheduled maintenance (run daily via cron / Vercel Schedules / systemd timer):
//  1. closes sessions past their absolute or idle expiry and logs it,
//  2. purges audit records older than AUDIT_RETENTION_DAYS (append-only
//     triggers only permit deletes outside the retention window),
//  3. trims the on-disk preview cache.
import { readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { pool } from "../src/lib/server/db";
import { env } from "../src/lib/server/env";

async function main() {
  const c = await pool().connect();
  try {
    const expired = await c.query(
      `UPDATE sessions s SET ended_at = now(),
              end_reason = CASE WHEN s.expires_at <= now() THEN 'expired' ELSE 'idle_timeout' END
         FROM users u
        WHERE u.id = s.user_id AND s.ended_at IS NULL
          AND (s.expires_at <= now() OR s.last_active_at <= now() - make_interval(mins => $1))
        RETURNING s.id, s.user_id, s.end_reason, u.email, s.idp`,
      [env.sessionIdleMinutes],
    );
    for (const s of expired.rows) {
      await c.query(
        `INSERT INTO login_events (event, result, reason, email, user_id, idp, session_id) VALUES ('session_expired','success',$1,$2,$3,$4,$5)`,
        [s.end_reason, s.email, s.user_id, s.idp, s.id],
      );
    }
    console.log(`sessions closed: ${expired.rowCount}`);

    await c.query("BEGIN");
    await c.query(`SELECT set_config('ethara.retention_purge', 'on', true), set_config('ethara.retention_days', $1, true)`, [
      String(env.auditRetentionDays),
    ]);
    const cutoff = `now() - make_interval(days => ${env.auditRetentionDays})`;
    const a = await c.query(`DELETE FROM audit_events WHERE occurred_at < ${cutoff}`);
    const b = await c.query(`DELETE FROM admin_audit_events WHERE occurred_at < ${cutoff}`);
    const l = await c.query(`DELETE FROM login_events WHERE occurred_at < ${cutoff}`);
    await c.query("COMMIT");
    console.log(`retention (${env.auditRetentionDays}d) purged: audit=${a.rowCount} admin=${b.rowCount} login=${l.rowCount}`);
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    c.release();
    await pool().end();
  }

  // Preview cache: drop files not read in 14 days.
  const dir = join(process.cwd(), env.previewCacheDir);
  let removed = 0;
  try {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).atimeMs < Date.now() - 14 * 86400_000) {
        unlinkSync(p);
        removed++;
      }
    }
  } catch {
    /* cache dir may not exist yet */
  }
  console.log(`preview cache files removed: ${removed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
