import { withUser, HttpError } from "@/lib/server/api";
import { fileByteSource, getServableFile, openFileRange } from "@/lib/server/catalogue-files";
import { cadImageFrom, cadManifestFrom } from "@/lib/server/catalogue-previews";
import { imageType } from "@/lib/server/cad-preview";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { isStaffRole } from "@/lib/shared/permissions";
import { isOfficeFile, OFFICE_REPAIR_MAX_BYTES, repairTextMangledZip } from "@/lib/server/office-repair";

type Ctx = { params: Promise<{ fileId: string }> };

// Same rule as samples: only these types render inline from our origin.
const INLINE_SAFE = /^(image\/(png|jpeg|gif|webp|bmp|avif|tiff)|application\/pdf|audio\/[\w.+-]+|video\/[\w.+-]+|text\/plain|text\/csv|application\/json)$/;
const SANDBOX = { "content-security-policy": "default-src 'none'; sandbox", "x-content-type-options": "nosniff" };

function inline(name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * Serves one file of a dataset's full file set, from Drive or a server
 * folder. Signed-in accounts only (the showcase samples are the open ones);
 * buyers see published datasets only. View-only: there is no download mode.
 * The first request for a file is recorded as a sample view.
 */
export const GET = withUser<Ctx>(
  { permission: "catalog.view", rate: { bucket: "catalogue-files", limit: 600, windowSeconds: 60 } },
  async (req, user, ctx) => {
    const { fileId } = await ctx.params;
    const f = await getServableFile(fileId);
    if (!f || (f.dataset_status !== "published" && !isStaffRole(user.role))) throw new HttpError(404, "File not found", "not_found");
    const url = new URL(req.url);
    const audit = {
      action: "catalogue_sample.viewed" as const,
      result: "success" as const,
      resourceType: "catalogue_file",
      resourceId: f.id,
      resourceName: `${f.dataset_title} / ${f.folder ? `${f.folder}/` : ""}${f.name}`,
      metadata: { dataset: f.dataset_slug, datasetId: f.dataset_id, fileName: f.name, folder: f.folder, mimeType: f.mime_type, size: f.size_bytes },
      dedupeSeconds: 20,
    };

    const mode = url.searchParams.get("mode");
    if (mode === "download") throw new HttpError(403, "Files can be viewed in the browser only.", "download_disabled");
    if (mode === "cad") {
      const key = `file:${f.id}:${f.size_bytes}:${f.modified_at ?? ""}`;
      const src = await fileByteSource(f);
      if (url.searchParams.get("count") === "1")
        return Response.json(await cadManifestFrom(key, src, f.name, f.size_bytes), { headers: { "cache-control": "private, no-store" } });
      const page = Math.max(0, Number(url.searchParams.get("page") ?? 0) || 0);
      const img = await cadImageFrom(key, src, f.name, f.size_bytes, page);
      if (!img) return new Response(null, { status: 204 });
      await recordAudit(actorOf(user), { ...audit, metadata: { ...audit.metadata, previewKind: "cad_preview", page } });
      return new Response(new Uint8Array(img), { headers: { "content-type": imageType(img), "cache-control": "private, max-age=600", ...SANDBOX } });
    }

    const range = req.headers.get("range");

    // Office documents are read whole so a seller file saved with broken
    // encoding can be repaired on the way out (see office-repair.ts).
    if (isOfficeFile(f.name) && f.size_bytes > 0 && f.size_bytes <= OFFICE_REPAIR_MAX_BYTES && (!range || /^bytes=0-/.test(range))) {
      const raw = await (await fileByteSource(f)).read(0, f.size_bytes - 1);
      const body = repairTextMangledZip(raw) ?? raw;
      await recordAudit(actorOf(user), audit);
      return new Response(new Uint8Array(body), {
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": inline(f.name),
          "content-length": String(body.length),
          "cache-control": "private, no-store",
          "x-ethara-original-type": f.mime_type,
          ...SANDBOX,
        },
      });
    }

    const r = await openFileRange(f, range);
    if (r.status === 416) return new Response(null, { status: 416, headers: { "content-range": `bytes */${r.size}` } });
    if (!range || /^bytes=0-/.test(range)) await recordAudit(actorOf(user), audit);
    const headers = new Headers({
      "content-type": INLINE_SAFE.test(f.mime_type) ? f.mime_type : "application/octet-stream",
      "content-disposition": inline(f.name),
      "content-length": String(r.end - r.start + 1),
      "accept-ranges": "bytes",
      "cache-control": "private, no-store",
      "x-ethara-original-type": f.mime_type,
      ...SANDBOX,
    });
    if (r.status === 206) headers.set("content-range", `bytes ${r.start}-${r.end}/${r.size}`);
    return new Response(r.body, { status: r.status, headers });
  },
);
