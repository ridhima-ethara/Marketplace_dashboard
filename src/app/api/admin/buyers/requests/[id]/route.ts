import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/server/api";
import { actorOf } from "@/lib/server/session";
import { decideAccessRequest } from "@/lib/server/buyer-access";
import { sendMail } from "@/lib/server/mailer";
import { env } from "@/lib/server/env";
import { logger } from "@/lib/server/logger";

type Ctx = { params: Promise<{ id: string }> };
const body = z.object({ decision: z.enum(["approved", "declined"]) });

export const POST = withUser<Ctx>({ permission: "catalog.manage" }, async (req, user, ctx) => {
  const id = z.coerce.number().int().positive().parse((await ctx.params).id);
  const { decision } = body.parse(await req.json());
  const r = await decideAccessRequest(actorOf(user), id, decision);
  if (decision === "approved") {
    // Best effort: tell the requester they can sign in now.
    await sendMail({
      to: r.email,
      subject: "Your access to the Ethara data catalogue",
      text: `You now have access to Ethara's data catalogue.\n\nSign in with this email address at ${env.appUrl}/login\n\nEthara.AI`,
      replyTo: user.email,
    }).catch((err) => logger.error("mail.access_approved_failed", { error: String(err) }));
  }
  return NextResponse.json({ ok: true });
});
