import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { query } from "@/lib/server/db";

/** All sample / QC-report references on active leads, with their Drive resolution status. */
export const GET = withUser({ permission: "integrations.manage" }, async () => {
  const rows = await query(
    `SELECT m.id, m.lead_id, l.company, m.kind, m.label, m.position, m.drive_id, m.drive_mime, m.drive_name, m.status,
            m.resolution_source, m.source_url, m.note, m.resolved_by, m.resolved_at
       FROM drive_mappings m JOIN active_leads l ON l.id = m.lead_id
      ORDER BY m.lead_id, m.kind DESC, m.position`,
  );
  return NextResponse.json({ mappings: rows });
});
