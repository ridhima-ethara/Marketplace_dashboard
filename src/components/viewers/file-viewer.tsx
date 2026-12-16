"use client";

import dynamic from "next/dynamic";
import { FileQuestion } from "lucide-react";
import { extOf, needsTranscode, previewKind, KIND_LABEL, unsupportedReason, type PreviewKind } from "@/lib/shared/file-types";
import { formatBytes, formatIST } from "@/lib/shared/format";
import { ViewerLoading, type ViewerFile } from "./common";
import { ImageViewer, TiffViewer } from "./image-viewer";
import { MediaViewer } from "./media-viewer";
import { CsvViewer, DocxViewer, PptxViewer, SpreadsheetViewer } from "./office-viewers";

// Heavy viewers load on demand so the dashboard bundle stays small.
const PdfViewer = dynamic(() => import("./pdf-viewer"), { ssr: false, loading: () => <ViewerLoading /> });
const TextViewer = dynamic(() => import("./text-viewer"), { ssr: false, loading: () => <ViewerLoading /> });
const ModelViewer = dynamic(() => import("./model-viewer"), { ssr: false, loading: () => <ViewerLoading /> });
const DicomViewer = dynamic(() => import("./dicom-viewer"), { ssr: false, loading: () => <ViewerLoading /> });
const CadPreviewViewer = dynamic(() => import("./cad-preview-viewer"), { ssr: false, loading: () => <ViewerLoading /> });
const EmailViewer = dynamic(() => import("./email-viewer"), { ssr: false, loading: () => <ViewerLoading /> });

export function contentUrl(leadId: string, fileId: string, mode: "preview" | "download" | "thumb" | "cad" | "video" = "preview", extra?: Record<string, string>) {
  const q = new URLSearchParams(mode === "preview" ? {} : { mode, ...extra });
  return `/api/companies/${encodeURIComponent(leadId)}/drive/files/${encodeURIComponent(fileId)}/content${q.size ? `?${q}` : ""}`;
}

export function Unsupported({ file, downloadHref }: { file: ViewerFile; downloadHref: string | null }) {
  return (
    <div className="flex h-full min-h-[360px] items-center justify-center bg-ink-50 p-6">
      <div className="w-full max-w-md rounded-xl border border-ink-200 bg-white p-6 shadow-card">
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-ink-100 text-ink-500">
          <FileQuestion className="h-5 w-5" />
        </div>
        <h3 className="text-[15px] font-semibold text-ink-900">Preview not available for this format</h3>
        <p className="mt-1.5 text-[13px] text-ink-600">{unsupportedReason(file.name, file.mimeType)}</p>
        <dl className="mt-4 grid grid-cols-[110px_1fr] gap-y-1.5 text-[12.5px]">
          <dt className="text-ink-500">Name</dt>
          <dd className="break-all text-ink-900">{file.name}</dd>
          <dt className="text-ink-500">Type</dt>
          <dd className="break-all text-ink-900">{file.mimeType}</dd>
          <dt className="text-ink-500">Size</dt>
          <dd className="tnum text-ink-900">{formatBytes(file.size)}</dd>
          <dt className="text-ink-500">Modified</dt>
          <dd className="text-ink-900">{formatIST(file.modifiedTime, false)}</dd>
        </dl>
        {downloadHref ? (
          <a href={downloadHref} className="mt-5 inline-flex h-9 items-center rounded-lg bg-ink-950 px-3.5 text-sm font-medium text-white hover:bg-ink-800">
            Download file
          </a>
        ) : (
          <p className="mt-5 text-[12px] text-ink-500">Your role doesn&apos;t include downloads. Ask an admin if you need the original.</p>
        )}
      </div>
    </div>
  );
}

/** Where a viewer fetches a file's bytes; defaults to the Drive content proxy for a company's sample. */
export type ContentHref = (mode: "preview" | "download" | "video") => string;

export function ViewerBody({
  leadId,
  file,
  canDownload,
  hrefFor,
}: {
  leadId?: string;
  file: ViewerFile;
  canDownload: boolean;
  /** Serve from somewhere other than the Drive proxy (e.g. catalogue samples in Ethara's own storage). */
  hrefFor?: ContentHref;
}) {
  const kind: PreviewKind = previewKind(file.name, file.mimeType);
  const href: ContentHref = hrefFor ?? ((mode) => contentUrl(leadId ?? "", file.id, mode));
  const src = href("preview");
  const props = { file, src };
  switch (kind) {
    case "image":
      return <ImageViewer {...props} />;
    case "tiff":
      return <TiffViewer {...props} />;
    case "pdf":
      return <PdfViewer {...props} />;
    case "text":
    case "json":
    case "xml":
    case "markdown":
      return <TextViewer {...props} kind={kind} />;
    case "csv":
      return <CsvViewer {...props} />;
    case "spreadsheet":
      return <SpreadsheetViewer {...props} />;
    case "docx":
      return <DocxViewer {...props} />;
    case "pptx":
      return <PptxViewer {...props} />;
    case "audio":
      return <MediaViewer {...props} kind={kind} />;
    case "video":
      // Formats like MKV/FFV1 depth video are converted to MP4 on the server.
      if (needsTranscode(file.name)) return <MediaViewer {...props} src={href("video")} kind="video" converting />;
      return <MediaViewer {...props} kind={kind} />;
    case "stl":
    case "obj":
    case "gltf":
    case "step":
      return <ModelViewer {...props} kind={kind} />;
    case "dicom":
      return <DicomViewer {...props} />;
    case "email":
      return <EmailViewer {...props} />;
    case "archive":
    case "cad":
      // FreeCAD keeps real BREP geometry in the archive: show it in 3D.
      if (extOf(props.file.name) === "fcstd") return <ModelViewer {...props} kind="step" />;
      return (
        <CadPreviewViewer
          {...props}
          fallback={<Unsupported file={file} downloadHref={canDownload ? href("download") : null} />}
        />
      );
    default:
      return <Unsupported file={file} downloadHref={canDownload ? href("download") : null} />;
  }
}

export { KIND_LABEL };
