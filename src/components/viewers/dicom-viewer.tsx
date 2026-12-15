"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, EyeOff, Maximize2, SunMedium } from "lucide-react";
import { cn } from "@/components/ui/primitives";
import { PARSE_LIMIT, Toolbar, ToolButton, ViewerError, ViewerLoading, requestFullscreen, useFileBytes, type ViewerProps } from "./common";

const UNCOMPRESSED = new Set(["1.2.840.10008.1.2", "1.2.840.10008.1.2.1", "1.2.840.10008.1.2.2"]);
const TS_NAMES: Record<string, string> = {
  "1.2.840.10008.1.2": "Implicit VR Little Endian",
  "1.2.840.10008.1.2.1": "Explicit VR Little Endian",
  "1.2.840.10008.1.2.2": "Explicit VR Big Endian",
  "1.2.840.10008.1.2.4.50": "JPEG Baseline",
  "1.2.840.10008.1.2.4.51": "JPEG Extended",
  "1.2.840.10008.1.2.4.57": "JPEG Lossless",
  "1.2.840.10008.1.2.4.70": "JPEG Lossless SV1",
  "1.2.840.10008.1.2.4.80": "JPEG-LS Lossless",
  "1.2.840.10008.1.2.4.81": "JPEG-LS Near-lossless",
  "1.2.840.10008.1.2.4.90": "JPEG 2000 Lossless",
  "1.2.840.10008.1.2.4.91": "JPEG 2000",
  "1.2.840.10008.1.2.5": "RLE Lossless",
};

// Non-identifying tags shown in the panel. Patient identifiers are deliberately not displayed.
const TAGS: [string, string][] = [
  ["x00080060", "Modality"],
  ["x00180015", "Body part"],
  ["x00081030", "Study description"],
  ["x0008103e", "Series description"],
  ["x00080070", "Manufacturer"],
  ["x00081090", "Model"],
  ["x00180087", "Field strength (T)"],
  ["x00180050", "Slice thickness"],
  ["x00280030", "Pixel spacing"],
  ["x00080020", "Study date"],
  ["x00200013", "Instance number"],
  ["x00280004", "Photometric"],
  ["x00280100", "Bits allocated"],
];
const HIDDEN_PHI = ["x00100010", "x00100020", "x00100030", "x00080090", "x00080080"];

type Parsed = {
  rows: number;
  cols: number;
  frames: number;
  bits: number;
  signed: boolean;
  slope: number;
  intercept: number;
  photometric: string;
  spp: number;
  wc: number | null;
  ww: number | null;
  ts: string;
  pixelOffset: number;
  pixelLength: number;
  littleEndian: boolean;
  tags: { label: string; value: string }[];
  phiPresent: boolean;
};

// ---- Compressed pixel data: JPEG-LS (CharLS) and JPEG 2000 (OpenJPEG), as WebAssembly ----

type WasmDecoder = {
  getEncodedBuffer(n: number): Uint8Array;
  decode(): void;
  getDecodedBuffer(): Uint8Array;
  delete(): void;
};
type Codec = { JpegLSDecoder?: new () => WasmDecoder; J2KDecoder?: new () => WasmDecoder };

const JPEG_LS = new Set(["1.2.840.10008.1.2.4.80", "1.2.840.10008.1.2.4.81"]);
const JPEG_2000 = new Set(["1.2.840.10008.1.2.4.90", "1.2.840.10008.1.2.4.91"]);
const codecs: Record<string, Promise<Codec>> = {};

function loadCodec(kind: "charls" | "openjpeg"): Promise<Codec> {
  const file = kind === "charls" ? "charlswasm_decode" : "openjpegwasm_decode";
  const global = kind === "charls" ? "CharLSWASM" : "OpenJPEGWASM";
  codecs[kind] ??= new Promise((resolve, reject) => {
    const w = window as unknown as Record<string, (o: unknown) => Promise<Codec>>;
    const init = () => w[global]({ locateFile: (f: string) => `/vendor/dicom/${f}` }).then(resolve, reject);
    if (w[global]) return init();
    const s = document.createElement("script");
    s.src = `/vendor/dicom/${file}.js`;
    s.onload = init;
    s.onerror = () => reject(new Error("Couldn't load the image decoder"));
    document.head.appendChild(s);
  });
  return codecs[kind];
}

export function isDecodable(ts: string) {
  return UNCOMPRESSED.has(ts) || JPEG_LS.has(ts) || JPEG_2000.has(ts);
}

type Frame = { values: Int16Array | Uint16Array | Uint8Array; spp: number };

type DicomDataSet = {
  elements: Record<string, { dataOffset: number; length: number; fragments?: unknown[]; encapsulatedPixelData?: boolean }>;
};

async function decodeFrame(data: ArrayBuffer, ds: DicomDataSet, p: Parsed, frame: number): Promise<Frame> {
  const n = p.rows * p.cols * p.spp;
  if (UNCOMPRESSED.has(p.ts)) {
    const bytesPer = p.bits <= 8 ? 1 : 2;
    const base = p.pixelOffset + frame * n * bytesPer;
    if (base + n * bytesPer > data.byteLength) throw new Error("Pixel data is shorter than the image size");
    if (bytesPer === 1) return { values: new Uint8Array(data, base, n), spp: p.spp };
    const view = new DataView(data, base, n * 2);
    const out = p.signed ? new Int16Array(n) : new Uint16Array(n);
    for (let i = 0; i < n; i++) out[i] = p.signed ? view.getInt16(i * 2, p.littleEndian) : view.getUint16(i * 2, p.littleEndian);
    return { values: out, spp: p.spp };
  }
  const dicomParser = (await import("dicom-parser")).default;
  const px = ds.elements.x7fe00010;
  const parserDs = ds as unknown as Parameters<typeof dicomParser.readEncapsulatedImageFrame>[0];
  const el = px as unknown as Parameters<typeof dicomParser.readEncapsulatedImageFrame>[1];
  // Single-frame images often have an empty Basic Offset Table, which
  // readEncapsulatedImageFrame rejects: read all fragments directly instead.
  const frags = px.fragments?.length ?? 0;
  const encoded: Uint8Array =
    p.frames === 1 && frags > 0
      ? dicomParser.readEncapsulatedPixelDataFromFragments(parserDs, el, 0, frags)
      : p.frames === frags
        ? dicomParser.readEncapsulatedPixelDataFromFragments(parserDs, el, frame, 1)
        : dicomParser.readEncapsulatedImageFrame(parserDs, el, frame);
  const codec = await loadCodec(JPEG_LS.has(p.ts) ? "charls" : "openjpeg");
  const Dec = JPEG_LS.has(p.ts) ? codec.JpegLSDecoder : codec.J2KDecoder;
  if (!Dec) throw new Error("Decoder unavailable");
  const dec = new Dec();
  try {
    dec.getEncodedBuffer(encoded.length).set(encoded);
    dec.decode();
    const raw = dec.getDecodedBuffer();
    const copy = raw.slice(); // the WASM heap view is freed with the decoder
    if (p.bits <= 8) return { values: copy, spp: p.spp };
    const buf = copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
    return { values: p.signed ? new Int16Array(buf) : new Uint16Array(buf), spp: p.spp };
  } finally {
    dec.delete();
  }
}

export default function DicomViewer({ src, file }: ViewerProps) {
  const tooBig = file.size !== null && file.size > PARSE_LIMIT;
  const { data, error, loading } = useFileBytes(tooBig ? "" : src);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [win, setWin] = useState<{ c: number; w: number } | null>(null);
  const [pixels, setPixels] = useState<{ key: string; frame: Frame | null; error: string | null } | null>(null);
  const dsRef = useRef<DicomDataSet | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!data) return;
    (async () => {
      const dicomParser = (await import("dicom-parser")).default;
      const ds = dicomParser.parseDicom(new Uint8Array(data));
      dsRef.current = ds as unknown as DicomDataSet;
      const str = (t: string) => ds.string(t)?.trim() ?? "";
      const num = (t: string) => {
        const v = ds.string(t);
        return v ? Number.parseFloat(v.split("\\")[0]) : null;
      };
      const px = ds.elements.x7fe00010;
      if (!px) throw new Error("This DICOM object has no pixel data (it may be a structured report or metadata-only file)");
      const ts = str("x00020010") || "1.2.840.10008.1.2";
      const p: Parsed = {
        rows: ds.uint16("x00280010") ?? 0,
        cols: ds.uint16("x00280011") ?? 0,
        frames: Number.parseInt(str("x00280008") || "1", 10) || 1,
        bits: ds.uint16("x00280100") ?? 16,
        signed: ds.uint16("x00280103") === 1,
        slope: num("x00281053") ?? 1,
        intercept: num("x00281052") ?? 0,
        photometric: str("x00280004") || "MONOCHROME2",
        spp: ds.uint16("x00280002") ?? 1,
        wc: num("x00281050"),
        ww: num("x00281051"),
        ts,
        pixelOffset: px.dataOffset,
        pixelLength: px.length,
        littleEndian: ts !== "1.2.840.10008.1.2.2",
        tags: TAGS.map(([t, label]) => ({ label, value: str(t) })).filter((x) => x.value),
        phiPresent: HIDDEN_PHI.some((t) => Boolean(str(t))),
      };
      setParsed(p);
      setFrame(0);
      setWin(p.wc !== null && p.ww !== null ? { c: p.wc, w: p.ww } : null);
    })().catch((e: Error) => setParseError(`Could not parse DICOM: ${e.message}`));
  }, [data]);

  const renderable = parsed ? isDecodable(parsed.ts) && parsed.rows > 0 && parsed.cols > 0 : false;
  const frameKey = `${src}|${frame}`;

  // Decode the current frame (uncompressed, JPEG-LS or JPEG 2000).
  useEffect(() => {
    if (!parsed || !data || !renderable || !dsRef.current) return;
    let cancelled = false;
    decodeFrame(data, dsRef.current, parsed, frame)
      .then((f) => !cancelled && setPixels({ key: frameKey, frame: f, error: null }))
      .catch((e: Error) => !cancelled && setPixels({ key: frameKey, frame: null, error: e.message }));
    return () => {
      cancelled = true;
    };
  }, [parsed, data, renderable, frame, frameKey]);

  const current = pixels?.key === frameKey ? pixels.frame : null;
  const decodeError = pixels?.key === frameKey ? pixels.error : null;

  // Auto window from the pixel range when the file doesn't specify one.
  const autoWin = useMemo(() => {
    if (!parsed || !current || current.spp !== 1) return null;
    const v = current.values;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < v.length; i += Math.max(1, Math.floor(v.length / 50000))) {
      const x = v[i] * parsed.slope + parsed.intercept;
      if (x < min) min = x;
      if (x > max) max = x;
    }
    return { c: (min + max) / 2, w: Math.max(1, max - min) };
  }, [parsed, current]);

  useEffect(() => {
    if (!parsed || !current || !canvasRef.current) return;
    const { rows, cols, slope, intercept, photometric } = parsed;
    const n = rows * cols;
    const v = current.values;
    const canvas = canvasRef.current;
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext("2d")!;
    const img = ctx.createImageData(cols, rows);
    const out = img.data;
    if (current.spp === 3) {
      for (let i = 0; i < n; i++) {
        out[i * 4] = v[i * 3];
        out[i * 4 + 1] = v[i * 3 + 1];
        out[i * 4 + 2] = v[i * 3 + 2];
        out[i * 4 + 3] = 255;
      }
    } else {
      const w = win ?? autoWin ?? { c: 128, w: 256 };
      const lo = w.c - w.w / 2;
      const invert = photometric === "MONOCHROME1";
      for (let i = 0; i < n; i++) {
        let g = ((v[i] * slope + intercept - lo) / w.w) * 255;
        g = g < 0 ? 0 : g > 255 ? 255 : g;
        if (invert) g = 255 - g;
        out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = g;
        out[i * 4 + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [parsed, current, win, autoWin]);

  if (tooBig) return <ViewerError message="This DICOM file is too large to render in the browser. Download it to open in a DICOM workstation." />;
  if (error || parseError) return <ViewerError message={error ?? parseError!} />;
  if (loading || !parsed) return <ViewerLoading label="Parsing DICOM…" />;

  const effWin = win ?? autoWin;
  return (
    <div ref={hostRef} className="tokens-light flex h-full flex-col bg-black">
      <Toolbar className="border-ink-800 bg-ink-900 text-ink-200 [&_button]:text-ink-200 [&_button:hover]:bg-ink-800">
        {parsed.frames > 1 && (
          <>
            <ToolButton title="Previous frame" onClick={() => setFrame((f) => Math.max(0, f - 1))} disabled={frame === 0}>
              <ChevronLeft className="h-4 w-4" />
            </ToolButton>
            <span className="tnum">
              Frame {frame + 1} / {parsed.frames}
            </span>
            <ToolButton title="Next frame" onClick={() => setFrame((f) => Math.min(parsed.frames - 1, f + 1))} disabled={frame >= parsed.frames - 1}>
              <ChevronRight className="h-4 w-4" />
            </ToolButton>
          </>
        )}
        {renderable && parsed.spp === 1 && effWin && (
          <div className="flex items-center gap-2 text-[12px]">
            <SunMedium className="h-4 w-4 text-ink-400" />
            <label className="flex items-center gap-1">
              W
              <input
                type="range"
                min={1}
                max={Math.max(effWin.w * 4, 4096)}
                value={effWin.w}
                onChange={(e) => setWin({ c: effWin.c, w: Number(e.target.value) })}
                className="w-24 accent-brand-500"
              />
            </label>
            <label className="flex items-center gap-1">
              L
              <input
                type="range"
                min={effWin.c - effWin.w * 2}
                max={effWin.c + effWin.w * 2}
                value={effWin.c}
                onChange={(e) => setWin({ c: Number(e.target.value), w: effWin.w })}
                className="w-24 accent-brand-500"
              />
            </label>
            <span className="tnum text-ink-400">
              {Math.round(effWin.w)} / {Math.round(effWin.c)}
            </span>
          </div>
        )}
        <ToolButton title="Full screen" onClick={() => requestFullscreen(hostRef.current)}>
          <Maximize2 className="h-4 w-4" />
        </ToolButton>
      </Toolbar>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-h-[300px] flex-1 items-center justify-center overflow-auto p-4">
          {renderable && !decodeError ? (
            <>
              {!current && <ViewerLoading label="Decoding image…" />}
              <canvas ref={canvasRef} className={cn("max-h-full max-w-full", !current && "hidden")} style={{ imageRendering: "auto" }} />
            </>
          ) : (
            <div className="max-w-md text-center text-[13px] text-ink-300">
              <p className="font-semibold text-white">This image couldn&apos;t be decoded</p>
              <p className="mt-2 text-ink-400">
                {decodeError ?? `Pixel data uses ${TS_NAMES[parsed.ts] ?? parsed.ts} compression, which this viewer doesn't decode.`} The metadata
                is shown alongside.
              </p>
            </div>
          )}
        </div>
        <aside className="w-full shrink-0 overflow-auto border-t border-ink-800 bg-ink-900 p-4 text-[12px] lg:w-72 lg:border-l lg:border-t-0">
          <dl className="space-y-2">
            <div>
              <dt className="text-ink-500">Dimensions</dt>
              <dd className="tnum text-ink-100">
                {parsed.cols} × {parsed.rows}
                {parsed.frames > 1 ? ` × ${parsed.frames} frames` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-ink-500">Transfer syntax</dt>
              <dd className="text-ink-100">{TS_NAMES[parsed.ts] ?? parsed.ts}</dd>
            </div>
            {parsed.tags.map((t) => (
              <div key={t.label}>
                <dt className="text-ink-500">{t.label}</dt>
                <dd className="break-words text-ink-100">{t.value}</dd>
              </div>
            ))}
          </dl>
          {parsed.phiPresent && (
            <p className="mt-4 flex items-start gap-1.5 rounded-md bg-ink-800 p-2 text-ink-300">
              <EyeOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Patient name, ID, birth date and institution fields are present in this file but hidden here.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
