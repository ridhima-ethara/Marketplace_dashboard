import { withUser, HttpError } from "@/lib/server/api";
import { requireLead, locate, getContent, getCadManifest, getCadPreview, getSheetThumb, getTranscoded, sliceRange } from "@/lib/server/samples";
import { SHEET_THUMB_EXT } from "@/lib/server/sheet-thumb";
import { TRANSCODE_EXT } from "@/lib/server/transcode";
import { cadExt, imageType } from "@/lib/server/cad-preview";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { DriveError, fetchThumbnail } from "@/lib/server/google/drive";
import { previewKind } from "@/lib/shared/file-types";
import { scrubBrand } from "@/lib/shared/company-name";
import type { AuditAction } from "@/lib/shared/audit-actions";

type Ctx = { params: Promise<{ id: string; fileId: string }> };

// Only these types may be rendered inline from our origin. Anything else
// (HTML, SVG, XHTML, scripts…) is sent as opaque bytes so it can never execute.
const INLINE_SAFE = /^(image\/(png|jpeg|gif|webp|bmp|avif|tiff)|application\/pdf|audio\/[\w.+-]+|video\/[\w.+-]+|text\/plain|text\/csv|application\/json)$/;

function disposition(type: "inline" | "attachment", name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export const GET = withUser<Ctx>(
  { rate: { bucket: "drive-content", limit: 600, windowSeconds: 60 } },
  async (req, user, ctx) => {
    const { id, fileId } = await ctx.params;
    const url = new URL(req.url);
    const mode = url.searchParams.get("mode") === "download" ? "download" : "preview";
    await requireLead(user, id);
    const loc = await locate(id, fileId);

    // Browser-playable MP4 of a video format browsers can't play (?mode=video).
    if (url.searchParams.get("mode") === "video") {
      if (!user.permissions.has("samples.preview")) throw new HttpError(403, "You do not have permission for this file action", "forbidden");
      const mp4 = await getTranscoded(user, fileId, "mp4");
      if (!mp4) return new Response(null, { status: 204 });
      const range = req.headers.get("range");
      if (!range || /^bytes=0-/.test(range))
        await recordAudit(actorOf(user), {
          action: "sample_file.previewed",
          result: "success",
          leadId: id,
          resourceType: "drive_file",
          resourceId: fileId,
          metadata: { previewKind: "video_transcoded" },
          dedupeSeconds: 20,
        });
      const sliced = sliceRange(mp4, range);
      const headers = new Headers({
        "content-type": "video/mp4",
        "accept-ranges": "bytes",
        "content-length": String(sliced.body.length),
        "cache-control": "private, max-age=600",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
      });
      if (sliced.contentRange) headers.set("content-range", sliced.contentRange);
      return new Response(new Uint8Array(sliced.body), { status: sliced.status, headers });
    }

    // Preview image saved inside a CAD file (?mode=cad&page=N); also used as its thumbnail.
    const wantsCad = url.searchParams.get("mode") === "cad";
    if (wantsCad || url.searchParams.get("mode") === "thumb") {
      if (!user.permissions.has("samples.preview")) throw new HttpError(403, "You do not have permission for this file action", "forbidden");
      const name = url.searchParams.get("name") ?? "";
      if (wantsCad || cadExt(name)) {
        if (wantsCad && url.searchParams.get("count") === "1") {
          const m = await getCadManifest(user, fileId);
          return Response.json(m, { headers: { "cache-control": "private, no-store" } });
        }
        const page = Math.max(0, Number(url.searchParams.get("page") ?? 0) || 0);
        const img = await getCadPreview(user, fileId, page);
        if (img) {
          if (wantsCad)
            await recordAudit(actorOf(user), {
              action: "sample_file.previewed",
              result: "success",
              leadId: id,
              resourceType: "drive_file",
              resourceId: fileId,
              metadata: { previewKind: "cad_preview", page },
              dedupeSeconds: 20,
            });
          return new Response(new Uint8Array(img), {
            headers: {
              "content-type": imageType(img),
              "cache-control": "private, max-age=600",
              "content-security-policy": "default-src 'none'; sandbox",
              "x-content-type-options": "nosniff",
            },
          });
        }
        if (wantsCad) return new Response(null, { status: 204 });
      }
      if (TRANSCODE_EXT.test(name)) {
        const poster = await getTranscoded(user, fileId, "poster").catch(() => null);
        if (poster)
          return new Response(new Uint8Array(poster), {
            headers: {
              "content-type": "image/jpeg",
              "cache-control": "private, max-age=600",
              "content-security-policy": "default-src 'none'; sandbox",
              "x-content-type-options": "nosniff",
            },
          });
      }
      const t = await fetchThumbnail(user.id, fileId);
      if (!t && SHEET_THUMB_EXT.test(name)) {
        // Drive has no thumbnail for most uploaded spreadsheets: draw the first sheet ourselves.
        const svg = await getSheetThumb(user, fileId).catch(() => null);
        if (svg)
          return new Response(new Uint8Array(svg), {
            headers: {
              "content-type": "image/svg+xml",
              "cache-control": "private, max-age=600",
              "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
              "x-content-type-options": "nosniff",
            },
          });
      }
      if (!t) return new Response(null, { status: 204, headers: { "cache-control": "private, max-age=600" } });
      return new Response(t.body, {
        headers: {
          "content-type": /^image\/(jpeg|png|webp|gif)$/.test(t.headers.get("content-type") ?? "") ? t.headers.get("content-type")! : "image/jpeg",
          "cache-control": "private, max-age=600",
          "content-security-policy": "default-src 'none'; sandbox",
          "x-content-type-options": "nosniff",
        },
      });
    }
    const isQcReport = loc.mapping.kind === "qc_report";

    const needed = mode === "download" ? "samples.download" : isQcReport ? "qc.view_reports" : "samples.preview";
    if (!user.permissions.has(needed)) {
      await recordAudit(actorOf(user), {
        action: "access.denied",
        result: "denied",
        leadId: id,
        resourceType: "drive_file",
        resourceId: fileId,
        metadata: { mode, required: needed },
      });
      throw new HttpError(403, "You do not have permission for this file action", "forbidden");
    }

    const range = req.headers.get("range");
    // Seeks/chunk requests after the first don't create new audit events.
    const initial = !range || /^bytes=0-/.test(range);

    let action: AuditAction = "sample_file.previewed";
    try {
      const c = await getContent(user, fileId, range);
      const kind = previewKind(c.meta.name, c.mimeType);
      action =
        mode === "download"
          ? "dataset.downloaded"
          : isQcReport
            ? "qc_report.viewed"
            : kind === "image" || kind === "tiff"
              ? "image.viewed"
              : kind === "pdf"
                ? "pdf.viewed"
                : "sample_file.previewed";
      if (initial) {
        await recordAudit(actorOf(user), {
          action,
          result: "success",
          leadId: id,
          resourceType: "drive_file",
          resourceId: fileId,
          resourceName: c.fileName,
          metadata: { mimeType: c.mimeType, size: c.size, previewKind: kind, cached: c.fromCache, mode },
          dedupeSeconds: mode === "download" ? undefined : 20,
        });
      }
      const headers = new Headers({
        "content-type": mode === "preview" && INLINE_SAFE.test(c.mimeType) ? c.mimeType : "application/octet-stream",
        "content-disposition": disposition(mode === "download" ? "attachment" : "inline", scrubBrand(c.fileName)),
        "cache-control": "private, no-store",
        "accept-ranges": c.size !== null ? "bytes" : "none",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-ethara-original-type": c.mimeType,
      });
      if (c.contentRange) headers.set("content-range", c.contentRange);
      if (Buffer.isBuffer(c.body)) headers.set("content-length", String(c.body.length));
      else if (c.status === 200 && c.size !== null) headers.set("content-length", String(c.size));
      const body = Buffer.isBuffer(c.body) ? new Uint8Array(c.body) : c.body;
      return new Response(body, { status: c.status, headers });
    } catch (err) {
      if (initial) {
        await recordAudit(actorOf(user), {
          action: mode === "download" ? "dataset.downloaded" : isQcReport ? "qc_report.viewed" : "sample_file.previewed",
          result: "failure",
          leadId: id,
          resourceType: "drive_file",
          resourceId: fileId,
          metadata: { mode, reason: err instanceof DriveError ? err.reason : (err as Error).message },
          dedupeSeconds: 20,
        });
      }
      throw err;
    }
  },
);
