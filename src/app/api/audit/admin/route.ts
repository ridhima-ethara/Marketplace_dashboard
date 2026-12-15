import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { listAdminChanges } from "@/lib/server/audit-query";

/** Administrative change log (separate from user actions). Admin only. */
export const GET = withUser({ permission: "users.manage" }, async (req) => {
  const sp = new URL(req.url).searchParams;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const size = [10, 25, 50, 100].includes(Number(sp.get("pageSize"))) ? Number(sp.get("pageSize")) : 25;
  return NextResponse.json(await listAdminChanges(page, size));
});
