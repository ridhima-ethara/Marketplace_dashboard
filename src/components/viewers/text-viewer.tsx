"use client";

import { useMemo, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { useIsDark } from "@/components/theme/theme-toggle";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import { markdown } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Code2, Eye, WrapText } from "lucide-react";
import { Toolbar, ToolButton, TruncationNote, ViewerError, ViewerLoading, useFileBytes, TEXT_LIMIT, type ViewerProps } from "./common";
import type { PreviewKind } from "@/lib/shared/file-types";

function decode(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

export default function TextViewer({ src, file, kind }: ViewerProps & { kind: PreviewKind }) {
  const { data, error, loading, truncated } = useFileBytes(src, { range: TEXT_LIMIT });
  const [wrap, setWrap] = useState(kind !== "json" && kind !== "xml");
  const isDark = useIsDark();
  const [rendered, setRendered] = useState(kind === "markdown");
  const [pretty, setPretty] = useState(true);

  const text = useMemo(() => (data ? decode(data) : ""), [data]);
  const prettyJson = useMemo(() => {
    if (kind !== "json" || truncated || !text) return null;
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return null; // JSONL or invalid: show as-is
    }
  }, [kind, text, truncated]);

  const extensions = useMemo(() => {
    const ext = [EditorView.editable.of(false)];
    if (wrap) ext.push(EditorView.lineWrapping);
    if (kind === "json") ext.push(json());
    if (kind === "xml") ext.push(xml());
    if (kind === "markdown") ext.push(markdown());
    return ext;
  }, [kind, wrap]);

  if (error) return <ViewerError message={error} />;
  if (loading) return <ViewerLoading label="Loading text…" />;

  const shown = kind === "json" && pretty && prettyJson ? prettyJson : text;
  const lines = shown.split("\n").length;

  return (
    <div className="flex h-full flex-col bg-white">
      <Toolbar>
        {kind === "markdown" && (
          <>
            <ToolButton title="Rendered" onClick={() => setRendered(true)} active={rendered}>
              <Eye className="h-4 w-4" /> <span className="text-[12px]">Rendered</span>
            </ToolButton>
            <ToolButton title="Source" onClick={() => setRendered(false)} active={!rendered}>
              <Code2 className="h-4 w-4" /> <span className="text-[12px]">Source</span>
            </ToolButton>
          </>
        )}
        {kind === "json" && prettyJson && (
          <ToolButton title="Toggle formatting" onClick={() => setPretty((p) => !p)} active={pretty}>
            <span className="text-[12px]">{pretty ? "Formatted" : "Raw"}</span>
          </ToolButton>
        )}
        {!rendered && (
          <ToolButton title="Wrap long lines" onClick={() => setWrap((w) => !w)} active={wrap}>
            <WrapText className="h-4 w-4" />
          </ToolButton>
        )}
        <span className="tnum ml-auto text-[12px] text-ink-500">
          {lines.toLocaleString()} lines{kind === "json" && !prettyJson && !truncated ? " · shown as-is (JSON Lines or not strict JSON)" : ""}
        </span>
      </Toolbar>
      {truncated && <TruncationNote shown={TEXT_LIMIT} total={file.size} />}
      <div className="min-h-0 flex-1 overflow-auto">
        {rendered && kind === "markdown" ? (
          <article className="doc-prose mx-auto max-w-3xl px-6 py-6">
            <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
              {text}
            </ReactMarkdown>
          </article>
        ) : (
          <CodeMirror value={shown} theme={isDark ? "dark" : "light"} extensions={extensions} basicSetup={{ lineNumbers: true, foldGutter: true, highlightActiveLine: false }} readOnly className="text-[12.5px]" />
        )}
      </div>
    </div>
  );
}
