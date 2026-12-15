import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { listLogins, loginFilterSchema, parseFilters, loginKpis } from "@/lib/server/audit-query";

export const GET = withUser({ permission: "login_activity.view" }, async (req) => {
  const f = parseFilters(loginFilterSchema, new URL(req.url).searchParams);
  const [data, kpis] = await Promise.all([listLogins(f), loginKpis()]);
  return NextResponse.json({ ...data, kpis });
});
