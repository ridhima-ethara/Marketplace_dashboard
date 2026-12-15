import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { listActions, actionFilterSchema, parseFilters, auditFilterOptions } from "@/lib/server/audit-query";

/** User action log. Users with audit.view_all see everyone; others see only their own events. */
export const GET = withUser({ permission: ["audit.view_all", "audit.view_own"] }, async (req, user) => {
  const sp = new URL(req.url).searchParams;
  const f = parseFilters(actionFilterSchema, sp);
  const [data, options] = await Promise.all([listActions(user, f), auditFilterOptions(user)]);
  return NextResponse.json({ ...data, options, scope: user.permissions.has("audit.view_all") ? "all" : "own" });
});
