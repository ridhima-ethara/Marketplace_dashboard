import { NextResponse } from "next/server";
import { z } from "zod";
import { withViewer } from "@/lib/server/api";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { getLead } from "@/lib/server/leads";
import { BEACON_ACTIONS } from "@/lib/shared/audit-actions";

const body = z.object({
  action: z.enum(BEACON_ACTIONS),
  leadId: z.string().max(40).optional(),
  path: z.string().max(200).optional(),
});

/**
 * Records page-level views once the page has actually rendered in the browser
 * (so link prefetching never creates false "viewed" events). Only a small
 * allowlist of view actions can be reported this way; file access is always
 * logged server-side where the bytes are served.
 */
export const POST = withViewer({ rate: { bucket: "beacon", limit: 120, windowSeconds: 60 } }, async (req, user) => {
  const b = body.parse(await req.json());
  // Page views are only attributed to verified, signed-in identities.
  if (!user) return NextResponse.json({ ok: true, recorded: false });
  if (b.action === "company.opened") {
    if (!b.leadId || !(await getLead(user, b.leadId))) return NextResponse.json({ ok: false }, { status: 404 });
  }
  await recordAudit(actorOf(user), {
    action: b.action,
    result: "success",
    leadId: b.leadId ?? null,
    resourceType: b.action === "company.opened" ? "company" : "page",
    resourceId: b.action === "company.opened" ? b.leadId : b.path,
    dedupeSeconds: 10,
  });
  return NextResponse.json({ ok: true });
});
