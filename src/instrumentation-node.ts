import { execFile } from "node:child_process";
import { join } from "node:path";

/** Node-only half of instrumentation.ts: the hourly catalogue re-index. */
export function startCatalogueSync() {
  const g = globalThis as { __catalogueSync?: boolean };
  if (g.__catalogueSync) return; // dev reloads re-run register()
  g.__catalogueSync = true;

  const script = join(process.cwd(), "scripts", "catalogue-sync.sh");
  let running = false;
  const sync = () => {
    if (running) return;
    running = true;
    execFile("/bin/bash", [script], { cwd: process.cwd(), timeout: 30 * 60_000 }, (err, stdout, stderr) => {
      running = false;
      const out = `${stdout}${stderr}`.trim();
      if (out) console.log(`[catalogue-sync]\n${out}`);
      if (err) console.error("[catalogue-sync] failed:", err.message);
    });
  };
  setTimeout(sync, 30_000);
  setInterval(sync, 60 * 60_000).unref();
}
