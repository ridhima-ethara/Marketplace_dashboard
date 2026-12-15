// Maps a Drive file to the in-platform viewer that renders it.

export type PreviewKind =
  | "image"
  | "tiff"
  | "pdf"
  | "text"
  | "csv"
  | "json"
  | "xml"
  | "markdown"
  | "docx"
  | "spreadsheet"
  | "pptx"
  | "audio"
  | "video"
  | "stl"
  | "obj"
  | "gltf"
  | "step"
  | "dicom"
  | "cad"
  | "email"
  | "archive"
  | "folder"
  | "unsupported";

const EXT: Record<string, PreviewKind> = {
  jpg: "image", jpeg: "image", png: "image", webp: "image", gif: "image", bmp: "image", avif: "image",
  tif: "tiff", tiff: "tiff",
  pdf: "pdf",
  txt: "text", log: "text", text: "text", py: "text", js: "text", ts: "text", tsx: "text", jsx: "text",
  java: "text", c: "text", cpp: "text", h: "text", cs: "text", go: "text", rs: "text", rb: "text", php: "text",
  sh: "text", yml: "text", yaml: "text", toml: "text", ini: "text", cfg: "text", sql: "text", html: "text",
  css: "text", srt: "text", vtt: "text", tsv: "csv",
  csv: "csv",
  json: "json", jsonl: "json", ndjson: "json", geojson: "json",
  xml: "xml", svg: "xml",
  md: "markdown", markdown: "markdown",
  docx: "docx",
  xlsx: "spreadsheet", xls: "spreadsheet", xlsm: "spreadsheet", ods: "spreadsheet",
  pptx: "pptx",
  mp3: "audio", wav: "audio", m4a: "audio", ogg: "audio", flac: "audio", aac: "audio", opus: "audio",
  mp4: "video", mov: "video", webm: "video", m4v: "video",
  // Converted to MP4 on the server (see TRANSCODE_EXT) so they play in every browser.
  mkv: "video", avi: "video", wmv: "video", flv: "video", mpg: "video", mpeg: "video", m2ts: "video", "3gp": "video",
  stl: "stl",
  obj: "obj",
  glb: "gltf", gltf: "gltf",
  step: "step", stp: "step", iges: "step", igs: "step",
  dcm: "dicom", dicom: "dicom",
  sldprt: "cad", sldasm: "cad", slddrw: "cad", fcstd: "cad", dwg: "cad", skp: "cad", max: "cad",
  zip: "archive",
  eml: "email",
};

const GOOGLE_NATIVE: Record<string, PreviewKind> = {
  "application/vnd.google-apps.folder": "folder",
  "application/vnd.google-apps.document": "pdf",
  "application/vnd.google-apps.presentation": "pdf",
  "application/vnd.google-apps.spreadsheet": "spreadsheet",
  "application/vnd.google-apps.drawing": "image",
};

export function extOf(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}

/** Video containers/codecs browsers can't play natively; the server converts them to MP4. */
export function needsTranscode(name: string): boolean {
  return /^(mkv|avi|wmv|flv|mpg|mpeg|m2ts|3gp)$/.test(extOf(name));
}

export function previewKind(name: string, mimeType: string): PreviewKind {
  if (GOOGLE_NATIVE[mimeType]) return GOOGLE_NATIVE[mimeType];
  const byExt = EXT[extOf(name)];
  if (byExt) return byExt;
  if (mimeType === "application/dicom") return "dicom";
  if (mimeType === "message/rfc822") return "email";
  if (mimeType.startsWith("image/tiff")) return "tiff";
  if (/^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(mimeType)) return "image";
  if (mimeType === "application/pdf") return "pdf";
  if (/^audio\/(mpeg|mp3|wav|x-wav|wave|ogg|webm|mp4|aac|flac|x-m4a)$/.test(mimeType)) return "audio";
  if (/^video\/(mp4|webm|ogg|quicktime)$/.test(mimeType)) return "video";
  if (mimeType === "text/csv") return "csv";
  if (mimeType === "application/json") return "json";
  if (mimeType.startsWith("text/")) return "text";
  return "unsupported";
}

export const KIND_LABEL: Record<PreviewKind, string> = {
  image: "Image",
  tiff: "TIFF image",
  pdf: "PDF",
  text: "Text",
  csv: "CSV",
  json: "JSON",
  xml: "XML",
  markdown: "Markdown",
  docx: "Word document",
  spreadsheet: "Spreadsheet",
  pptx: "Presentation",
  audio: "Audio",
  video: "Video",
  stl: "3D model (STL)",
  obj: "3D model (OBJ)",
  gltf: "3D model (glTF)",
  step: "CAD (STEP)",
  dicom: "DICOM",
  cad: "CAD file",
  email: "Email",
  archive: "Archive",
  folder: "Folder",
  unsupported: "File",
};

/** Why a known-but-unrenderable format can't be previewed (shown in the fallback). */
export function unsupportedReason(name: string, mimeType: string): string {
  const ext = extOf(name);
  const reasons: Record<string, string> = {
    doc: "Legacy Word (.doc) files use a binary format with no reliable in-browser renderer. Convert to .docx or PDF for inline preview.",
    ppt: "Legacy PowerPoint (.ppt) files use a binary format with no reliable in-browser renderer. Convert to .pptx or PDF for inline preview.",
    zip: "This archive has no images or saved model previews inside. Download it to inspect the files.",
    rar: "Archives are not unpacked in the browser.",
    "7z": "Archives are not unpacked in the browser.",
    sldprt: "This SolidWorks part has no preview image saved in it (older than SolidWorks 2015, or saved without one).",
    sldasm: "This SolidWorks assembly has no preview image saved in it (older than SolidWorks 2015, or saved without one).",
    slddrw: "This SolidWorks drawing has no sheet images saved in it.",
    dwg: "This DWG has no thumbnail saved in it. Ask for a PDF export to see the full drawing.",
    max: "This 3ds Max scene has no viewport thumbnail saved in it.",
    skp: "This SketchUp model has no thumbnail saved in it.",
  };
  return reasons[ext] ?? `No in-browser viewer is available for ${ext ? `.${ext}` : mimeType} files.`;
}
