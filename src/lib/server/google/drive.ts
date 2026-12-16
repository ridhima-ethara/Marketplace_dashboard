import "server-only";
import { getGoogleAccessToken } from "./oauth";
import { SERVICE_ACCOUNT, serviceAccountToken } from "./service-account";

/** userId is a signed-in user's id, or SERVICE_ACCOUNT for the catalogue's service account. */
const tokenFor = (userId: string, force = false) =>
  userId === SERVICE_ACCOUNT ? serviceAccountToken(force) : getGoogleAccessToken(userId, force);

const API = "https://www.googleapis.com/drive/v3";
export const FOLDER_MIME = "application/vnd.google-apps.folder";
const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  parents?: string[];
  shortcutDetails?: { targetId: string; targetMimeType: string };
  capabilities?: { canDownload?: boolean };
  trashed?: boolean;
};

export class DriveError extends Error {
  constructor(
    public status: number,
    public reason: "not_found" | "forbidden" | "rate_limited" | "export_too_large" | "upstream",
    message: string,
  ) {
    super(message);
  }
}

const FILE_FIELDS = "id,name,mimeType,size,modifiedTime,md5Checksum,parents,shortcutDetails,capabilities(canDownload),trashed";

async function driveFetch(userId: string, url: string, init: RequestInit = {}): Promise<Response> {
  let token = await tokenFor(userId);
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (res.status === 401 && attempt === 0) {
      token = await tokenFor(userId, true);
      continue;
    }
    if (res.ok || res.status === 206) return res;
    const body = await res.text().catch(() => "");
    if (res.status === 404) throw new DriveError(404, "not_found", "File not found, deleted, or not shared with your account");
    if (res.status === 403 && /rateLimit|userRateLimit/i.test(body))
      throw new DriveError(429, "rate_limited", "Google Drive rate limit reached, try again shortly");
    if (res.status === 403 && /exportSizeLimitExceeded/i.test(body))
      throw new DriveError(413, "export_too_large", "This Google file is too large for Drive to export");
    if (res.status === 403) throw new DriveError(403, "forbidden", "Your Google account does not have access to this item");
    throw new DriveError(502, "upstream", `Google Drive returned ${res.status}`);
  }
  throw new DriveError(401, "forbidden", "Google authorisation failed");
}

export async function getFileMeta(userId: string, fileId: string): Promise<DriveFile> {
  const res = await driveFetch(
    userId,
    `${API}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}&supportsAllDrives=true`,
  );
  const f = (await res.json()) as DriveFile;
  if (f.trashed) throw new DriveError(404, "not_found", "This file is in the Drive trash");
  return f;
}

/** Follow a shortcut to its target so it can be browsed/previewed like the original. */
export function effective(f: DriveFile): { id: string; mimeType: string } {
  if (f.mimeType === SHORTCUT_MIME && f.shortcutDetails) {
    return { id: f.shortcutDetails.targetId, mimeType: f.shortcutDetails.targetMimeType };
  }
  return { id: f.id, mimeType: f.mimeType };
}

export async function listChildren(userId: string, folderId: string, max = 5000): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const u = new URL(`${API}/files`);
    u.searchParams.set("q", `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`);
    u.searchParams.set("fields", `nextPageToken,files(${FILE_FIELDS})`);
    u.searchParams.set("pageSize", "1000");
    u.searchParams.set("orderBy", "folder,name_natural");
    u.searchParams.set("supportsAllDrives", "true");
    u.searchParams.set("includeItemsFromAllDrives", "true");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const res = await driveFetch(userId, u.toString());
    const body = (await res.json()) as { files: DriveFile[]; nextPageToken?: string };
    out.push(...body.files);
    pageToken = body.nextPageToken;
  } while (pageToken && out.length < max);
  return out;
}

/** Streams file bytes. Supports HTTP Range for audio/video seeking and chunked loading. */
export async function fetchMedia(userId: string, fileId: string, range?: string | null): Promise<Response> {
  return driveFetch(userId, `${API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, {
    headers: range ? { range } : {},
  });
}

/** Google Docs/Sheets/Slides/Drawings have no binary; Drive converts them on export. */
export const EXPORT_TARGETS: Record<string, { mime: string; ext: string }> = {
  "application/vnd.google-apps.document": { mime: "application/pdf", ext: "pdf" },
  "application/vnd.google-apps.presentation": { mime: "application/pdf", ext: "pdf" },
  "application/vnd.google-apps.spreadsheet": {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ext: "xlsx",
  },
  "application/vnd.google-apps.drawing": { mime: "image/png", ext: "png" },
};

export async function exportFile(userId: string, fileId: string, mime: string): Promise<Response> {
  return driveFetch(
    userId,
    `${API}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(mime)}`,
  );
}

/** Extracts a Drive/Docs resource ID from a URL. Returns null if the URL isn't a Drive resource. */
export function extractDriveId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    // A bare ID pasted by an admin.
    return /^[A-Za-z0-9_-]{20,}$/.test(url.trim()) ? url.trim() : null;
  }
  if (!/(^|\.)google\.com$/.test(u.hostname)) return null;
  const m =
    u.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/) ??
    u.pathname.match(/\/(?:file|document|spreadsheets|presentation|drawings|forms)\/d\/([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  const id = u.searchParams.get("id");
  return id && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

/**
 * Drive's own thumbnail for an image/video/PDF (small JPEG/PNG). Fetched server-side with
 * the user's token so the short-lived thumbnail URL never reaches the browser.
 */
export async function fetchThumbnail(userId: string, fileId: string, size = 480): Promise<Response | null> {
  const meta = await driveFetch(userId, `${API}/files/${encodeURIComponent(fileId)}?fields=thumbnailLink,hasThumbnail&supportsAllDrives=true`);
  const { thumbnailLink } = (await meta.json()) as { thumbnailLink?: string };
  if (!thumbnailLink) return null;
  const u = thumbnailLink.replace(/=s\d+$/, `=s${size}`);
  const token = await getGoogleAccessToken(userId);
  const res = await fetch(u, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  return res.ok && (res.headers.get("content-type") ?? "").startsWith("image/") ? res : null;
}
