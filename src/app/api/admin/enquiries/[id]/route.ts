import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser, HttpError } from "@/lib/server/api";
import { queryOne } from "@/lib/server/db";
import { actorOf } from "@/lib/server/session";
import { recordAdminAudit } from "@/lib/server/audit";

type Ctx = { params: Promise<{ id: string }> };
const body = z.object({ status: z.enum(["new", "contacted", "closed"]) });

export const PATCH = withUser<Ctx>({ permission: "catalog.insights" }, async (req, user, ctx) => {
  const id = z.coerce.number().int().positive().parse((await ctx.params).id);
  const { status } = body.parse(await req.json());
  const row = await queryOne(`UPDATE enquiries SET status = $2, handled_by = $3, handled_at = now() WHERE id = $1 RETURNING id`, [id, status, user.email]);
  if (!row) throw new HttpError(404, "Enquiry not found");
  await recordAdminAudit(actorOf(user), { action: "enquiry.status_changed", targetType: "enquiry", targetId: String(id), after: { status } });
  return NextResponse.json({ ok: true });
});
