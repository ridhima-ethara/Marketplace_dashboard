import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser, HttpError } from "@/lib/server/api";
import { actorOf } from "@/lib/server/session";
import { addSample } from "@/lib/server/ots-catalogue";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Uploads one sample file. The browser sends the file itself as the request
 * body (streamed to storage, never buffered whole), with its name in the
 * `x-file-name` header (URI-encoded) and optional title/description in the query.
 */
export const POST = withUser<Ctx>({ permission: "catalog.manage", rate: { bucket: "catalogue-upload", limit: 120, windowSeconds: 3600 } }, async (req, user, ctx) => {
  const id = z.uuid().parse((await ctx.params).id);
  if (!req.body) throw new HttpError(400, "No file was sent");
  const rawName = req.headers.get("x-file-name");
  let fileName = "";
  try {
    fileName = rawName ? decodeURIComponent(rawName) : "";
  } catch {
    throw new HttpError(400, "Bad file name");
  }
  const url = new URL(req.url);
  const sample = await addSample(actorOf(user), id, {
    title: url.searchParams.get("title"),
    description: url.searchParams.get("description"),
    fileName,
    mimeType: req.headers.get("content-type"),
    body: req.body,
  });
  return NextResponse.json({ sample });
});
