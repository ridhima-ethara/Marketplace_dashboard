import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { actorOf } from "@/lib/server/session";
import { createDataset } from "@/lib/server/ots-catalogue";

export const POST = withUser({ permission: "catalog.manage" }, async (req, user) => {
  const d = await createDataset(actorOf(user), await req.json());
  return NextResponse.json({ dataset: d });
});
