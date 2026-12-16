import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { getDataset } from "@/lib/server/ots-catalogue";
import { CATALOGUE_BEACON_ACTIONS } from "@/lib/shared/audit-actions";
import { isStaffRole } from "@/lib/shared/permissions";

const body = z.object({
  action: z.enum(CATALOGUE_BEACON_ACTIONS),
  dataset: z.string().max(80).optional(),
  query: z.string().max(200).optional(),
  category: z.string().max(80).optional(),
});

/**
 * Page-level catalogue views, reported once the page has rendered in the
 * browser (so link prefetching never counts as a view). Sample opens are
 * recorded server-side where the bytes are served.
 */
export const POST = withUser({ permission: "catalog.view", rate: { bucket: "catalogue-beacon", limit: 120, windowSeconds: 60 } }, async (req, user) => {
  const b = body.parse(await req.json());
  if (b.action === "dataset.viewed") {
    const d = b.dataset ? await getDataset(b.dataset, { includeUnpublished: isStaffRole(user.role) }) : null;
    if (!d) return NextResponse.json({ ok: false }, { status: 404 });
    await recordAudit(actorOf(user), {
      action: "dataset.viewed",
      result: "success",
      resourceType: "dataset",
      resourceId: d.id,
      resourceName: d.title,
      metadata: { dataset: d.slug, category: d.category },
      dedupeSeconds: 30,
    });
  } else if (b.action === "catalogue.searched") {
    const q = b.query?.trim();
    if (!q) return NextResponse.json({ ok: true });
    await recordAudit(actorOf(user), { action: "catalogue.searched", result: "success", resourceType: "catalogue", resourceId: "search", metadata: { query: q, category: b.category ?? null }, dedupeSeconds: 5 });
  } else if (b.action === "catalogue.coding_opened") {
    await recordAudit(actorOf(user), { action: "catalogue.coding_opened", result: "success", resourceType: "catalogue", resourceId: "coding-marketplace", metadata: { from: b.category ?? null }, dedupeSeconds: 30 });
  } else {
    await recordAudit(actorOf(user), { action: "catalogue.viewed", result: "success", resourceType: "catalogue", resourceId: "home", metadata: { category: b.category ?? null }, dedupeSeconds: 30 });
  }
  return NextResponse.json({ ok: true });
});
