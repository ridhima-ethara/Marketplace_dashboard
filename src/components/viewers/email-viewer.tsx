"use client";

import { useMemo } from "react";
import { Mail, Paperclip } from "lucide-react";
import { TEXT_LIMIT, ViewerError, ViewerLoading, useFileBytes, type ViewerProps } from "./common";
import { formatBytes } from "@/lib/shared/format";

type Part = { headers: Record<string, string>; body: Uint8Array };

const dec = (b: Uint8Array, charset = "utf-8") => {
  try {
    return new TextDecoder(charset, { fatal: false }).decode(b);
  } catch {
    return new TextDecoder().decode(b);
  }
};

function splitHeaders(raw: Uint8Array): Part {
  const text = dec(raw, "latin1");
  const m = text.match(/\r?\n\r?\n/);
  const end = m ? (m.index ?? 0) + m[0].length : text.length;
  const headers: Record<string, string> = {};
  for (const line of text.slice(0, m?.index ?? text.length).replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { headers, body: raw.subarray(end) };
}

/** RFC 2047 encoded words in headers ("=?UTF-8?B?...?="). */
function decodeWords(v: string) {
  return v.replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=/g, (_, cs: string, enc: string, data: string) => {
    try {
      const bytes =
        enc.toUpperCase() === "B"
          ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
          : Uint8Array.from(data.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))), (c) => c.charCodeAt(0));
      return dec(bytes, cs);
    } catch {
      return data;
    }
  });
}

function param(h: string | undefined, name: string) {
  return h?.match(new RegExp(`${name}\\*?="?([^";]+)"?`, "i"))?.[1] ?? null;
}

function transferDecode(body: Uint8Array, enc: string | undefined): Uint8Array {
  const e = (enc ?? "").toLowerCase();
  if (e === "base64") {
    try {
      return Uint8Array.from(atob(dec(body, "latin1").replace(/[^A-Za-z0-9+/=]/g, "")), (c) => c.charCodeAt(0));
    } catch {
      return body;
    }
  }
  if (e === "quoted-printable") {
    const s = dec(body, "latin1").replace(/=\r?\n/g, "");
    const out: number[] = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "=" && /^[0-9A-F]{2}$/i.test(s.slice(i + 1, i + 3))) {
        out.push(parseInt(s.slice(i + 1, i + 3), 16));
        i += 2;
      } else out.push(s.charCodeAt(i) & 0xff);
    }
    return Uint8Array.from(out);
  }
  return body;
}

type Parsed = { headers: Record<string, string>; text: string | null; html: string | null; attachments: { name: string; size: number; type: string }[] };

function walk(part: Part, out: Parsed) {
  const ct = part.headers["content-type"] ?? "text/plain";
  const type = ct.split(";")[0].trim().toLowerCase();
  const disp = part.headers["content-disposition"] ?? "";
  if (type.startsWith("multipart/")) {
    const boundary = param(ct, "boundary");
    if (!boundary) return;
    const s = dec(part.body, "latin1");
    for (const chunk of s.split(`--${boundary}`).slice(1)) {
      if (chunk.startsWith("--")) break;
      walk(splitHeaders(Uint8Array.from(chunk.replace(/^\r?\n/, ""), (c) => c.charCodeAt(0) & 0xff)), out);
    }
    return;
  }
  const body = transferDecode(part.body, part.headers["content-transfer-encoding"]);
  const name = param(disp, "filename") ?? param(ct, "name");
  if (/attachment/i.test(disp) || (name && !type.startsWith("text/"))) {
    out.attachments.push({ name: decodeWords(name ?? "attachment"), size: body.length, type });
    return;
  }
  const charset = param(ct, "charset") ?? "utf-8";
  if (type === "text/html" && out.html === null) out.html = dec(body, charset);
  else if (type === "text/plain" && out.text === null) out.text = dec(body, charset);
}

/** Renders an .eml message: headers, the body (HTML sandboxed, no scripts or remote content) and the attachment list. */
export default function EmailViewer({ src }: ViewerProps) {
  const { data, error, loading } = useFileBytes(src, { limit: TEXT_LIMIT * 4 });
  const msg = useMemo<Parsed | null>(() => {
    if (!data) return null;
    const out: Parsed = { headers: {}, text: null, html: null, attachments: [] };
    const top = splitHeaders(new Uint8Array(data));
    out.headers = top.headers;
    walk(top, out);
    return out;
  }, [data]);

  if (error) return <ViewerError message={error} />;
  if (loading || !msg) return <ViewerLoading label="Opening email…" />;
  const h = (k: string) => decodeWords(msg.headers[k] ?? "");
  // Sandboxed with no permissions and a CSP that blocks every remote load.
  const srcDoc = msg.html
    ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{font:14px system-ui;margin:16px;color:#1f2330}</style>${msg.html}`
    : null;

  return (
    <div className="flex h-full flex-col bg-ink-50">
      <div className="border-b border-ink-200 bg-white px-6 py-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700">
            <Mail className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold text-ink-950">{h("subject") || "(no subject)"}</h3>
            <dl className="mt-1.5 grid grid-cols-[56px_1fr] gap-x-2 gap-y-0.5 text-[12.5px]">
              {(["from", "to", "cc", "date"] as const).map((k) =>
                h(k) ? (
                  <div key={k} className="contents">
                    <dt className="capitalize text-ink-500">{k}</dt>
                    <dd className="break-all text-ink-800">{h(k)}</dd>
                  </div>
                ) : null,
              )}
            </dl>
          </div>
        </div>
        {msg.attachments.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {msg.attachments.map((a, i) => (
              <span key={i} className="inline-flex items-center gap-1.5 rounded-md border border-ink-200 bg-ink-50 px-2 py-1 text-[12px] text-ink-700">
                <Paperclip className="h-3.5 w-3.5 text-ink-400" /> {a.name} <span className="text-ink-400">{formatBytes(a.size)}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div className="mx-auto h-full max-w-4xl overflow-hidden rounded-xl border border-ink-200 bg-white shadow-card">
          {srcDoc ? (
            <iframe title="Email body" sandbox="" srcDoc={srcDoc} className="h-full min-h-[480px] w-full" />
          ) : (
            <pre className="whitespace-pre-wrap break-words p-5 font-sans text-[13.5px] leading-relaxed text-ink-800">{msg.text ?? "(empty message)"}</pre>
          )}
        </div>
      </div>
    </div>
  );
}
