"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2, RotateCw, ZoomIn, ZoomOut, Scan, ChevronLeft, ChevronRight } from "lucide-react";
import { Toolbar, ToolButton, ViewerError, ViewerLoading, requestFullscreen, useFileBytes, PARSE_LIMIT, type ViewerProps } from "./common";

function ZoomStage({ children, natural }: { children: (style: React.CSSProperties) => React.ReactNode; natural: { w: number; h: number } | null }) {
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [rotate, setRotate] = useState(0);
  const hostRef = useRef<HTMLDivElement>(null);
  const style: React.CSSProperties =
    zoom === "fit"
      ? { maxWidth: "100%", maxHeight: "100%", transform: `rotate(${rotate}deg)` }
      : { width: natural ? natural.w * zoom : undefined, maxWidth: "none", transform: `rotate(${rotate}deg)` };
  const z = typeof zoom === "number" ? zoom : 1;
  return (
    <div ref={hostRef} className="tokens-light flex h-full flex-col bg-ink-950">
      <Toolbar className="border-ink-800 bg-ink-900 text-ink-200 [&_button]:text-ink-200 [&_button:hover]:bg-ink-800">
        <ToolButton title="Zoom out" onClick={() => setZoom(Math.max(0.1, +(z / 1.25).toFixed(3)))}>
          <ZoomOut className="h-4 w-4" />
        </ToolButton>
        <span className="tnum w-14 text-center">{zoom === "fit" ? "Fit" : `${Math.round(z * 100)}%`}</span>
        <ToolButton title="Zoom in" onClick={() => setZoom(Math.min(16, +(z * 1.25).toFixed(3)))}>
          <ZoomIn className="h-4 w-4" />
        </ToolButton>
        <ToolButton title="Fit to screen" onClick={() => setZoom("fit")} active={zoom === "fit"}>
          <Scan className="h-4 w-4" />
        </ToolButton>
        <ToolButton title="Actual size" onClick={() => setZoom(1)}>
          <span className="text-[12px] font-semibold">1:1</span>
        </ToolButton>
        <ToolButton title="Rotate" onClick={() => setRotate((r) => (r + 90) % 360)}>
          <RotateCw className="h-4 w-4" />
        </ToolButton>
        <ToolButton title="Full screen" onClick={() => requestFullscreen(hostRef.current)}>
          <Maximize2 className="h-4 w-4" />
        </ToolButton>
        {natural && (
          <span className="tnum ml-auto text-[12px] text-ink-400">
            {natural.w} × {natural.h}px
          </span>
        )}
      </Toolbar>
      <div
        className="flex flex-1 items-center justify-center overflow-auto p-4"
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          setZoom(Math.min(16, Math.max(0.1, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1))));
        }}
      >
        {children(style)}
      </div>
    </div>
  );
}

export function ImageViewer({ src, file }: ViewerProps) {
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  if (error) return <ViewerError message={error} />;
  return (
    <ZoomStage natural={natural}>
      {(style) => (
        <>
          {!loaded && <ViewerLoading label="Loading image…" />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={file.name}
            style={{ ...style, display: loaded ? "block" : "none" }}
            className="select-none object-contain transition-transform"
            onLoad={(e) => {
              setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight });
              setLoaded(true);
            }}
            onError={() => setError("The image could not be loaded or decoded by the browser.")}
            draggable={false}
          />
        </>
      )}
    </ZoomStage>
  );
}

/** TIFF isn't supported natively by most browsers; decode with UTIF to a canvas. */
export function TiffViewer({ src, file }: ViewerProps) {
  const tooBig = file.size !== null && file.size > PARSE_LIMIT;
  const { data, error, loading } = useFileBytes(tooBig ? "" : src);
  const [pages, setPages] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [decodeError, setDecodeError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    (async () => {
      const UTIF = (await import("utif2")).default;
      const ifds = UTIF.decode(data);
      const urls: string[] = [];
      for (const ifd of ifds.slice(0, 50)) {
        UTIF.decodeImage(data, ifd);
        const rgba = UTIF.toRGBA8(ifd);
        const w = ifd.width as number;
        const h = ifd.height as number;
        if (!w || !h) continue;
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba.slice(0, w * h * 4)), w, h), 0, 0);
        urls.push(c.toDataURL("image/png"));
        if (urls.length === 1) setNatural({ w, h });
      }
      if (!urls.length) throw new Error("No decodable image pages in this TIFF");
      setPages(urls);
    })().catch((e: Error) => setDecodeError(e.message));
  }, [data]);

  if (tooBig) return <ViewerError message="This TIFF is too large to decode in the browser. Download it to view." />;
  if (error || decodeError) return <ViewerError message={error ?? decodeError!} />;
  if (loading || !pages.length) return <ViewerLoading label="Decoding TIFF…" />;
  return (
    <div className="flex h-full flex-col">
      {pages.length > 1 && (
        <div className="flex items-center justify-center gap-2 border-b border-ink-800 bg-ink-900 py-1.5 text-[13px] text-ink-200">
          <button onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0} className="rounded p-1 hover:bg-ink-800 disabled:opacity-40" aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="tnum">
            Page {idx + 1} of {pages.length}
          </span>
          <button onClick={() => setIdx((i) => Math.min(pages.length - 1, i + 1))} disabled={idx === pages.length - 1} className="rounded p-1 hover:bg-ink-800 disabled:opacity-40" aria-label="Next page">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <ZoomStage natural={natural}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {(style) => <img src={pages[idx]} alt={file.name} style={style} className="object-contain" draggable={false} />}
        </ZoomStage>
      </div>
    </div>
  );
}
