import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser, HttpError } from "@/lib/server/api";
import { queryOne } from "@/lib/server/db";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { getDataset } from "@/lib/server/ots-catalogue";
import { notifyTeam } from "@/lib/server/mailer";
import { env } from "@/lib/server/env";
import { ENQUIRY_INTERESTS } from "@/lib/shared/catalogue";
import { isStaffRole } from "@/lib/shared/permissions";

type Ctx = { params: Promise<{ slug: string }> };

const body = z.object({
  interest: z.enum(Object.keys(ENQUIRY_INTERESTS) as [keyof typeof ENQUIRY_INTERESTS, ...(keyof typeof ENQUIRY_INTERESTS)[]]),
  message: z.string().trim().max(4000).optional(),
});

/** "Request access" on a dataset: stored for the team, and emailed to NOTIFY_EMAILS. */
export const POST = withUser<Ctx>({ permission: "catalog.view", rate: { bucket: "catalogue-enquiry", limit: 10, windowSeconds: 3600 } }, async (req, user, ctx) => {
  const { slug } = await ctx.params;
  const d = await getDataset(slug, { includeUnpublished: isStaffRole(user.role) });
  if (!d) throw new HttpError(404, "Dataset not found");
  const b = body.parse(await req.json());
  const row = await queryOne<{ id: number }>(
    `INSERT INTO enquiries (dataset_id, user_id, email, interest, message) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [d.id, user.id, user.email, b.interest, b.message || null],
  );
  await recordAudit(actorOf(user), {
    action: "dataset.enquiry",
    result: "success",
    resourceType: "dataset",
    resourceId: d.id,
    resourceName: d.title,
    metadata: { dataset: d.slug, interest: b.interest, enquiryId: row!.id },
  });
  await notifyTeam(
    `Catalogue enquiry: ${d.title} (${user.email})`,
    [
      `${user.email} asked about "${d.title}".`,
      `Interest: ${ENQUIRY_INTERESTS[b.interest]}`,
      b.message ? `\nMessage:\n${b.message}` : "",
      `\nBuyer interest: ${env.appUrl}/insights`,
    ].join("\n"),
    user.email,
  );
  return NextResponse.json({ ok: true });
});
