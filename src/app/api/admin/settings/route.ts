import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { allSettings, setSetting } from "@/lib/server/settings";
import { recordAdminAudit, recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";

const body = z
  .object({
    auto_provision_domain_users: z.boolean().optional(),
    drive_listing_cache_minutes: z.number().int().min(0).max(1440).optional(),
  })
  .strict();

export const PATCH = withUser({ permission: "integrations.manage" }, async (req, user) => {
  const patch = body.parse(await req.json());
  const before = await allSettings();
  for (const [k, v] of Object.entries(patch)) await setSetting(k as keyof typeof before, v, user.email);
  const after = await allSettings();
  const actor = actorOf(user);
  await recordAdminAudit(actor, { action: "settings.updated", targetType: "settings", before, after });
  await recordAudit(actor, {
    action: "integration.config_changed",
    result: "success",
    resourceType: "settings",
    metadata: { changed: Object.keys(patch), before, after },
  });
  return NextResponse.json({ settings: after });
});
