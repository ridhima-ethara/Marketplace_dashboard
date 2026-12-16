import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { actorOf } from "@/lib/server/session";
import { addBuyerAccess } from "@/lib/server/buyer-access";
import { getSetting, setSetting } from "@/lib/server/settings";
import { recordAdminAudit } from "@/lib/server/audit";

const add = z.object({ value: z.string().max(254), organisation: z.string().max(160).optional(), note: z.string().max(500).optional() });
const toggle = z.object({ openSignup: z.boolean() });

/** Adds an email or domain to the buyer access list. */
export const POST = withUser({ permission: "catalog.manage" }, async (req, user) => {
  const b = add.parse(await req.json());
  const entry = await addBuyerAccess(actorOf(user), b.value, b.organisation ?? null, b.note ?? null);
  return NextResponse.json({ entry });
});

/** Switches open buyer sign-up (any verified email) on or off. */
export const PATCH = withUser({ permission: "catalog.manage" }, async (req, user) => {
  const b = toggle.parse(await req.json());
  const before = await getSetting<boolean>("buyer_open_signup");
  await setSetting("buyer_open_signup", b.openSignup, user.email);
  await recordAdminAudit(actorOf(user), { action: "setting.changed", targetType: "setting", targetId: "buyer_open_signup", before, after: b.openSignup });
  return NextResponse.json({ ok: true });
});
