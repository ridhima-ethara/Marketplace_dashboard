import { withViewer, HttpError } from "@/lib/server/api";
import { getServableSample } from "@/lib/server/ots-catalogue";
import { openRange } from "@/lib/server/sample-storage";
import { catalogueCadImage, catalogueCadManifest } from "@/lib/server/catalogue-previews";
import { imageType } from "@/lib/server/cad-preview";
import { recordAudit } from "@/lib/server/audit";
import { actorOf, type CurrentUser } from "@/lib/server/session";
import { isStaffRole } from "@/lib/shared/permissions";
import { sampleLocked } from "@/lib/shared/catalogue";

type Ctx = { params: Promise<{ sampleId: string }> };

// Only these types may be rendered inline from our origin. Anything else
// (HTML, SVG, XHTML, scripts…) is sent as opaque bytes so it can never execute.
const INLINE_SAFE = /^(image\/(png|jpeg|gif|webp|bmp|avif|tiff)|application\/pdf|audio\/[\w.+-]+|video\/[\w.+-]+|text\/plain|text\/csv|application\/json)$/;

const SANDBOX = { "content-security-policy": "default-src 'none'; sandbox", "x-content-type-options": "nosniff" };

function disposition(type: "inline" | "attachment", name: string) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * Staff may preview drafts; everyone else sees published datasets only.
 * Signed-out visitors get the open (first) sample of each and nothing else.
 */
function visible(user: CurrentUser | null, s: { dataset_status: string; sample_index: number }) {
  if (user) return s.dataset_status === "published" || isStaffRole(user.role);
  return s.dataset_status === "published" && !sampleLocked(s.sample_index, false);
}

/**
 * Serves a catalogue sample from Ethara's own storage. Every first request
 * (not seeks or chunk loads) by a signed-in user is recorded, so the team can
 * see who looked at which sample. Signed-out previews of open samples are not
 * attributable and are not recorded. Samples are view-only (no download mode).
 */
export const GET = withViewer<Ctx>(
  { rate: { bucket: "catalogue-content", limit: 600, windowSeconds: 60 } },
  async (req, user, ctx) => {
    if (user && !user.permissions.has("catalog.view")) throw new HttpError(403, "You do not have permission for this action", "forbidden");
    const { sampleId } = await ctx.params;
    const s = await getServableSample(sampleId);
    if (!s || !visible(user, s)) throw new HttpError(404, "Sample not found", "not_found");
    const url = new URL(req.url);
    const modeParam = url.searchParams.get("mode");
    const audit = {
      resourceType: "catalogue_sample",
      resourceId: s.id,
      resourceName: `${s.dataset_title} / ${s.title}`,
      metadata: { dataset: s.dataset_slug, datasetId: s.dataset_id, fileName: s.file_name, mimeType: s.mime_type, size: s.size_bytes },
    };

    // Preview images saved in CAD files and archives (used by the CAD viewer).
    if (modeParam === "cad") {
      if (url.searchParams.get("count") === "1")
        return Response.json(await catalogueCadManifest(s.storage_key, s.file_name, s.size_bytes), { headers: { "cache-control": "private, no-store" } });
      const page = Math.max(0, Number(url.searchParams.get("page") ?? 0) || 0);
      const img = await catalogueCadImage(s.storage_key, s.file_name, s.size_bytes, page);
      if (!img) return new Response(null, { status: 204 });
      if (user) await recordAudit(actorOf(user), { action: "catalogue_sample.viewed", result: "success", ...audit, metadata: { ...audit.metadata, previewKind: "cad_preview", page }, dedupeSeconds: 20 });
      return new Response(new Uint8Array(img), { headers: { "content-type": imageType(img), "cache-control": "private, max-age=600", ...SANDBOX } });
    }

    // Samples are view-only: there is no download, for buyers or staff.
    if (modeParam === "download") {
      if (user) await recordAudit(actorOf(user), { action: "access.denied", result: "denied", ...audit, metadata: { ...audit.metadata, mode: "download" } });
      throw new HttpError(403, "Samples can be viewed in the browser only.", "download_disabled");
    }

    const range = req.headers.get("range");
    const r = await openRange(s.storage_key, range);
    if (r.status === 416) return new Response(null, { status: 416, headers: { "content-range": `bytes */${r.size}` } });
    // Seeks and chunk requests after the first don't create new events.
    if (user && (!range || /^bytes=0-/.test(range))) {
      await recordAudit(actorOf(user), {
        action: "catalogue_sample.viewed",
        result: "success",
        ...audit,
        metadata: { ...audit.metadata, mode: "preview" },
        dedupeSeconds: 20,
      });
    }
    const headers = new Headers({
      "content-type": INLINE_SAFE.test(s.mime_type) ? s.mime_type : "application/octet-stream",
      "content-disposition": disposition("inline", s.file_name),
      "content-length": String(r.end - r.start + 1),
      "accept-ranges": "bytes",
      "cache-control": "private, no-store",
      "x-ethara-original-type": s.mime_type,
      ...SANDBOX,
    });
    if (r.status === 206) headers.set("content-range", `bytes ${r.start}-${r.end}/${r.size}`);
    return new Response(r.body, { status: r.status, headers });
  },
);
