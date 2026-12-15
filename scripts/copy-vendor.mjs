// Copies browser-side worker / wasm assets into public/vendor so they are
// served from our own origin (no third-party CDNs at runtime).
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const out = join(process.cwd(), "public", "vendor");
mkdirSync(join(out, "occt"), { recursive: true });

const pdfjsDir = dirname(require.resolve("pdfjs-dist/package.json"));
cpSync(join(pdfjsDir, "build", "pdf.worker.min.mjs"), join(out, "pdf.worker.min.mjs"));

const occtDir = dirname(require.resolve("occt-import-js/package.json"));
for (const f of ["occt-import-js.js", "occt-import-js.wasm"]) {
  cpSync(join(occtDir, "dist", f), join(out, "occt", f));
}
// DICOM JPEG-LS / JPEG 2000 decoders. These packages don't export package.json,
// so resolve them from node_modules directly.
mkdirSync(join(out, "dicom"), { recursive: true });
for (const [pkg, base] of [["codec-charls", "charlswasm_decode"], ["codec-openjpeg", "openjpegwasm_decode"]]) {
  const dist = join(process.cwd(), "node_modules", "@cornerstonejs", pkg, "dist");
  for (const ext of [".js", ".wasm"]) cpSync(join(dist, base + ext), join(out, "dicom", base + ext));
}
console.log("vendor assets copied to public/vendor");
