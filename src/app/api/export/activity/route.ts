import { withUser } from "@/lib/server/api";
import { listActions, listLogins, actionFilterSchema, loginFilterSchema, parseFilters } from "@/lib/server/audit-query";
import { csvResponse, stamp, type Row } from "@/lib/server/export";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { formatIST } from "@/lib/shared/format";
import { actionLabel } from "@/lib/shared/audit-actions";

/** User Activity Report (CSV). Admin only. Respects the current log filters. */
export const GET = withUser(
  { permission: "export.user_activity", rate: { bucket: "export", limit: 30, windowSeconds: 300 } },
  async (req, user) => {
    const sp = new URL(req.url).searchParams;
    const type = sp.get("type") === "logins" ? "logins" : "actions";
    sp.delete("type");
    let rows: Row[];
    if (type === "logins") {
      const f = parseFilters(loginFilterSchema, sp);
      const data = await listLogins(f, { all: true });
      rows = data.rows.map((r) => ({
        "Timestamp (UTC)": new Date(r.occurred_at).toISOString(),
        "Timestamp (IST)": formatIST(r.occurred_at),
        "User email": r.email ?? "",
        Event: r.event,
        Result: r.result,
        Reason: r.reason ?? "",
        "Identity provider": r.idp ?? "",
        "IdP subject": r.idp_subject ?? "",
        "Session status": r.session_status ?? "",
        "Last active (IST)": r.last_active_at ? formatIST(r.last_active_at) : "",
        IP: r.ip ?? "",
        "User agent": r.user_agent ?? "",
      }));
    } else {
      const f = parseFilters(actionFilterSchema, sp);
      const data = await listActions(user, f, { all: true });
      rows = data.rows.map((r) => ({
        "Timestamp (UTC)": new Date(r.occurred_at).toISOString(),
        "Timestamp (IST)": formatIST(r.occurred_at),
        "User ID": r.user_id ?? "",
        "User email": r.user_email ?? "",
        Action: actionLabel(r.action),
        "Action code": r.action,
        "Company ID": r.lead_id ?? "",
        Company: r.company ?? "",
        "Resource type": r.resource_type ?? "",
        "Resource ID": r.resource_id ?? "",
        Resource: r.resource_name ?? "",
        Result: r.result,
        Metadata: JSON.stringify(r.metadata ?? {}),
      }));
    }
    await recordAudit(actorOf(user), {
      action: "data.exported",
      result: "success",
      resourceType: "report",
      resourceId: `user_activity_${type}`,
      resourceName: `User activity report (${type})`,
      metadata: { format: "csv", records: rows.length },
    });
    return csvResponse(rows, `ethara-user-activity-${type}-${stamp()}.csv`);
  },
);
