"use client";

import { useState } from "react";
import { Music } from "lucide-react";
import { ViewerError, type ViewerProps } from "./common";

function fmtDuration(s: number | null) {
  if (s === null) return "…";
  if (!Number.isFinite(s)) return "unknown";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

/** Native players stream through the proxy with HTTP Range, so seeking doesn't download the whole file. */
export function MediaViewer({ src, file, kind, converting = false }: ViewerProps & { kind: "audio" | "video"; converting?: boolean }) {
  const [info, setInfo] = useState<{ duration: number | null; w?: number; h?: number }>({ duration: null });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (error) return <ViewerError message={error} />;
  const onErr = () =>
    setError(
      converting
        ? "This video couldn't be converted for browser playback."
        : `The browser can't play this ${kind} (${file.mimeType}). Some codecs (for example HEVC in .mov, or AMR telephony audio) aren't supported in every browser.`,
    );

  return (
    <div className="tokens-light flex h-full flex-col bg-ink-950">
      <div className="relative flex min-h-0 flex-1 items-center justify-center p-4">
        {converting && !ready && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <span className="rounded-full bg-ink-900/90 px-3.5 py-1.5 text-[12.5px] text-ink-200">Converting this video for browser playback…</span>
          </div>
        )}
        {kind === "video" ? (
          <video
            key={src}
            src={src}
            controls
            preload="metadata"
            playsInline
            className="max-h-full max-w-full rounded-md bg-black"
            ref={(el) => {
              // Metadata can arrive before React attaches the handler (cached files).
              if (el && el.readyState >= 1 && !ready) {
                setReady(true);
                setInfo({ duration: el.duration, w: el.videoWidth, h: el.videoHeight });
              }
            }}
            onLoadedMetadata={(e) => {
              setReady(true);
              setInfo({ duration: e.currentTarget.duration, w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight });
            }}
            onDurationChange={(e) => {
              // Read now: currentTarget is null by the time a state updater runs.
              const duration = e.currentTarget.duration;
              setInfo((i) => ({ ...i, duration }));
            }}
            onError={onErr}
            controlsList="nodownload"
          />
        ) : (
          <div className="w-full max-w-xl rounded-2xl bg-ink-900 p-8 text-center">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-brand-600/20 text-brand-400">
              <Music className="h-7 w-7" />
            </div>
            <div className="mb-5 truncate text-[14px] font-medium text-white">{file.name}</div>
            <audio
              key={src}
              src={src}
              controls
              preload="metadata"
              className="w-full"
              ref={(el) => {
                if (el && el.readyState >= 1 && info.duration === null) setInfo({ duration: el.duration });
              }}
              onLoadedMetadata={(e) => setInfo({ duration: e.currentTarget.duration })}
              onDurationChange={(e) => setInfo({ duration: e.currentTarget.duration })}
              onError={onErr}
              controlsList="nodownload"
            />
          </div>
        )}
      </div>
      <div className="tnum flex flex-wrap gap-x-6 gap-y-1 border-t border-ink-800 bg-ink-900 px-4 py-2 text-[12px] text-ink-400">
        <span>Duration: <span className="text-ink-200">{fmtDuration(info.duration)}</span></span>
        {info.w ? (
          <span>
            Resolution: <span className="text-ink-200">{info.w} × {info.h}</span>
          </span>
        ) : null}
        <span>Type: <span className="text-ink-200">{file.mimeType}</span></span>
      </div>
    </div>
  );
}
