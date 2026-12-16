// Integration tests for a dataset's full file set (src/lib/server/catalogue-files.ts),
// against Postgres in a fresh, uniquely named schema (dropped afterwards), and
// a temp folder standing in for a 'local' source.
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, userInfo } from "node:os";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCHEMA = `t_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const BASE = process.env.TEST_DATABASE_URL ?? `postgres://${userInfo().username}@localhost:5432/ethara_sourcing_test`;
process.env.DATABASE_URL = `${BASE}?options=${encodeURIComponent(`-c search_path=${SCHEMA},public`)}`;

import { pool, query } from "@/lib/server/db";
import { HttpError } from "@/lib/server/http-error";
import {
  cleanFolder,
  folderNeighbours,
  getDatasetFile,
  getServableFile,
  listFolder,
  openFileRange,
  searchFiles,
} from "@/lib/server/catalogue-files";

let root: string; // the local source folder
let outside: string; // a sibling folder the source must never reach
let ds: string; // dataset with a browsable tree
let local: string; // dataset with a 'local' source in `root`

async function dataset(slug: string): Promise<string> {
  const [d] = await query<{ id: string }>(
    `INSERT INTO datasets (slug, title, category, status, created_by) VALUES ($1,$1,'Test','published','test') RETURNING id`,
    [slug],
  );
  return d.id;
}

async function addFile(datasetId: string, folder: string, name: string, size: number, ref?: string): Promise<string> {
  const [f] = await query<{ id: string }>(
    `INSERT INTO dataset_files (dataset_id, folder, name, size_bytes, mime_type, ref) VALUES ($1,$2,$3,$4,'application/octet-stream',$5) RETURNING id`,
    [datasetId, folder, name, size, ref ?? (folder ? `${folder}/${name}` : name)],
  );
  return f.id;
}

async function bodyText(body: unknown): Promise<string> {
  if (body instanceof Uint8Array) return Buffer.from(body).toString("utf8");
  return new Response(body as ReadableStream<Uint8Array>).text();
}

beforeAll(async () => {
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`CREATE SCHEMA ${SCHEMA}`);
  await c.end();
  for (const f of readdirSync("db/migrations").filter((x) => x.endsWith(".sql")).sort()) {
    await pool().query(readFileSync(join("db/migrations", f), "utf8"));
  }

  // Tree:  top.txt, a/x.bin(10), a/y.bin(20), a/b/z.bin(30), a/b/c/deep.bin(40), d/w.bin(5), ab/q.bin(7)
  ds = await dataset("tree");
  await addFile(ds, "", "top.txt", 1);
  await addFile(ds, "a", "x.bin", 10);
  await addFile(ds, "a", "y.bin", 20);
  await addFile(ds, "a/b", "z.bin", 30);
  await addFile(ds, "a/b/c", "deep.bin", 40);
  await addFile(ds, "d", "w.bin", 5);
  await addFile(ds, "ab", "q.bin", 7);
  // Search fixtures.
  await addFile(ds, "Scans/Kitchen", "Floor_Plan.DWG", 1);
  await addFile(ds, "Scans/Bathroom", "floor-plan.dwg", 1);
  await addFile(ds, "Scans/Kitchen", "elevation.dwg", 1);
  await addFile(ds, "lit", "100%_done.txt", 1);
  await addFile(ds, "lit", "1000_done.txt", 1);
  await addFile(ds, "lit", "a_b.txt", 1);
  await addFile(ds, "lit", "axb.txt", 1);
  // Pagination: 7 files in one folder, inserted out of order.
  for (const n of ["p5", "p2", "p7", "p1", "p4", "p6", "p3"]) await addFile(ds, "pages", `${n}.txt`, 1);

  root = mkdtempSync(join(tmpdir(), "catfiles-root-"));
  outside = mkdtempSync(join(tmpdir(), "catfiles-out-"));
  mkdirSync(join(root, "sub"));
  writeFileSync(join(root, "sub", "data.txt"), "0123456789ABCDEFGHIJabcdefghij"); // 30 bytes
  writeFileSync(join(outside, "secret.txt"), "TOP SECRET");

  local = await dataset("local");
  await query(`INSERT INTO dataset_sources (dataset_id, kind, ref, indexed_by) VALUES ($1,'local',$2,'test')`, [local, root]);
}, 60_000);

afterAll(async () => {
  await pool().end();
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await c.end();
  if (root) rmSync(root, { recursive: true, force: true });
  if (outside) rmSync(outside, { recursive: true, force: true });
});

describe("cleanFolder", () => {
  it("strips '..', '.', empty segments and surrounding slashes", () => {
    expect(cleanFolder("/a/b/")).toBe("a/b");
    expect(cleanFolder("a//b")).toBe("a/b");
    // Segments keep their spaces: Drive folder names can end in one ("WD ").
    expect(cleanFolder(" a / b ")).toBe(" a / b ");
    expect(cleanFolder("x/WD /y")).toBe("x/WD /y");
    expect(cleanFolder("a/ /b")).toBe("a/b");
    expect(cleanFolder("./a/./b")).toBe("a/b");
    expect(cleanFolder(null)).toBe("");
    expect(cleanFolder(undefined)).toBe("");
    expect(cleanFolder("")).toBe("");
  });

  it("cannot climb out of the root", () => {
    expect(cleanFolder("..")).toBe("");
    expect(cleanFolder("../../etc")).toBe("etc");
    expect(cleanFolder("a/../../b")).toBe("a/b");
    expect(cleanFolder("/../..//")).toBe("");
    for (const v of ["../x", "a/../../..", "/..", "x/.."]) {
      const out = cleanFolder(v);
      expect(out.split("/")).not.toContain("..");
      expect(out.startsWith("/")).toBe(false);
    }
  });

  it("caps the length", () => {
    expect(cleanFolder("a/".repeat(2000)).length).toBeLessThanOrEqual(1000);
  });
});

describe("listFolder", () => {
  it("at the top: immediate subfolders only, with nested totals, and top-level files only", async () => {
    const r = await listFolder(ds, "", 1);
    const a = r.folders.find((f) => f.name === "a");
    expect(a).toEqual({ name: "a", path: "a", files: 4, bytes: 100 }); // x, y, b/z, b/c/deep
    expect(r.folders.find((f) => f.name === "ab")).toEqual({ name: "ab", path: "ab", files: 1, bytes: 7 });
    expect(r.folders.map((f) => f.name)).not.toContain("b");
    expect(r.folders.map((f) => f.name)).not.toContain("a/b");
    expect(r.files.map((f) => f.name)).toEqual(["top.txt"]);
    expect(r.total).toBe(1);
  });

  it("inside a folder: its own subfolders and files, not a sibling sharing the prefix", async () => {
    const r = await listFolder(ds, "a", 1);
    expect(r.folders).toEqual([{ name: "b", path: "a/b", files: 2, bytes: 70 }]);
    expect(r.files.map((f) => f.name)).toEqual(["x.bin", "y.bin"]);
    expect(r.files[0]).toMatchObject({ folder: "a", size_bytes: 10, dataset_id: ds });
    expect(r.files[0]).not.toHaveProperty("ref"); // where files are kept stays server-side
    expect(r.total).toBe(2);

    const deep = await listFolder(ds, "a/b", 1);
    expect(deep.folders).toEqual([{ name: "c", path: "a/b/c", files: 1, bytes: 40 }]);
    expect(deep.files.map((f) => f.name)).toEqual(["z.bin"]);
  });

  it("an empty or unknown folder lists nothing", async () => {
    expect(await listFolder(ds, "nope", 1)).toEqual({ folders: [], files: [], total: 0 });
  });

  it("paginates by name, with the full total on every page", async () => {
    const p1 = await listFolder(ds, "pages", 1, 3);
    const p2 = await listFolder(ds, "pages", 2, 3);
    const p3 = await listFolder(ds, "pages", 3, 3);
    expect(p1.files.map((f) => f.name)).toEqual(["p1.txt", "p2.txt", "p3.txt"]);
    expect(p2.files.map((f) => f.name)).toEqual(["p4.txt", "p5.txt", "p6.txt"]);
    expect(p3.files.map((f) => f.name)).toEqual(["p7.txt"]);
    expect([p1.total, p2.total, p3.total]).toEqual([7, 7, 7]);
    expect((await listFolder(ds, "pages", 4, 3)).files).toEqual([]);
  });

  it("handles folder names outside the Basic Multilingual Plane (emoji)", async () => {
    const emo = await dataset("emoji");
    await addFile(emo, "📁 Plans/Sub", "f.dwg", 3);
    await addFile(emo, "📁 Plans", "g.dwg", 4);
    const r = await listFolder(emo, "📁 Plans", 1);
    expect(r.files.map((f) => f.name)).toEqual(["g.dwg"]);
    expect(r.folders).toEqual([{ name: "Sub", path: "📁 Plans/Sub", files: 1, bytes: 3 }]);
  });
});

describe("searchFiles", () => {
  const names = (fs: { folder: string; name: string }[]) => fs.map((f) => `${f.folder}/${f.name}`);

  it("ANDs words across folder and name, case-insensitively", async () => {
    expect(names(await searchFiles(ds, "kitchen floor"))).toEqual(["Scans/Kitchen/Floor_Plan.DWG"]);
    expect(names(await searchFiles(ds, "FLOOR   dwg"))).toEqual(["Scans/Bathroom/floor-plan.dwg", "Scans/Kitchen/Floor_Plan.DWG"]);
    expect(names(await searchFiles(ds, "scans dwg"))).toHaveLength(3);
    expect(await searchFiles(ds, "kitchen bathroom")).toEqual([]);
  });

  it("returns nothing for a blank query", async () => {
    expect(await searchFiles(ds, "   ")).toEqual([]);
  });

  it("treats LIKE wildcards literally", async () => {
    expect(names(await searchFiles(ds, "100%"))).toEqual(["lit/100%_done.txt"]);
    expect(names(await searchFiles(ds, "a_b"))).toEqual(["lit/a_b.txt"]); // not axb.txt
    expect(names(await searchFiles(ds, "%"))).toEqual(["lit/100%_done.txt"]); // not every file
    // '_' alone matches only paths with a literal underscore, not every file.
    expect(names(await searchFiles(ds, "_")).sort()).toEqual(["Scans/Kitchen/Floor_Plan.DWG", "lit/1000_done.txt", "lit/100%_done.txt", "lit/a_b.txt"].sort());
    expect(await searchFiles(ds, "\\")).toEqual([]);
  });

  it("honours the limit", async () => {
    expect(await searchFiles(ds, "p", 2)).toHaveLength(2);
  });
});

describe("folderNeighbours", () => {
  it("gives position, total and the files either side, by name", async () => {
    const files = (await listFolder(ds, "pages", 1, 100)).files;
    const [first, second, , , , , last] = files;
    expect(await folderNeighbours(first)).toEqual({ position: 1, total: 7, prev: null, next: second.id });
    expect(await folderNeighbours(second)).toEqual({ position: 2, total: 7, prev: first.id, next: files[2].id });
    expect(await folderNeighbours(last)).toEqual({ position: 7, total: 7, prev: files[5].id, next: null });
  });

  it("counts only the file's own folder", async () => {
    const [x] = (await listFolder(ds, "a", 1)).files;
    expect(await folderNeighbours(x)).toMatchObject({ position: 1, total: 2, prev: null });
  });
});

describe("getDatasetFile", () => {
  it("rejects non-UUIDs and files of another dataset", async () => {
    const [x] = (await listFolder(ds, "a", 1)).files;
    expect(await getDatasetFile(ds, "not-a-uuid")).toBeNull();
    expect(await getDatasetFile(local, x.id)).toBeNull();
    expect(await getDatasetFile(ds, x.id)).toMatchObject({ id: x.id, name: "x.bin" });
  });
});

describe("openFileRange (local source)", () => {
  const seeded = new Map<string, string>();
  async function servable(ref: string) {
    let id = seeded.get(ref);
    if (!id) seeded.set(ref, (id = await addFile(local, "sub", `f-${seeded.size}`, 30, ref)));
    const f = await getServableFile(id);
    if (!f) throw new Error("seeded file not found");
    expect(f).toMatchObject({ source_kind: "local", source_ref: root, ref });
    return f;
  }

  async function expect404(ref: string) {
    const f = await servable(ref);
    const err = await openFileRange(f, null).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(404);
  }

  it("reads a whole file (200)", async () => {
    const r = await openFileRange(await servable("sub/data.txt"), null);
    expect(r).toMatchObject({ status: 200, start: 0, end: 29, size: 30 });
    expect(await bodyText(r.body)).toBe("0123456789ABCDEFGHIJabcdefghij");
  });

  it("serves a byte range (206)", async () => {
    const r = await openFileRange(await servable("sub/data.txt"), "bytes=10-19");
    expect(r).toMatchObject({ status: 206, start: 10, end: 19, size: 30 });
    expect(await bodyText(r.body)).toBe("ABCDEFGHIJ");
  });

  it("refuses an unsatisfiable range (416)", async () => {
    const r = await openFileRange(await servable("sub/data.txt"), "bytes=100-200");
    expect(r).toMatchObject({ status: 416, size: 30 });
    expect(r.body).toBeNull();
  });

  it("404s on a missing file", async () => {
    await expect404("sub/missing.txt");
  });

  it("never reads outside the source folder", async () => {
    await expect404("../../../../../../../../etc/passwd");
    await expect404("/etc/passwd");
    await expect404(`../${outside.split("/").pop()}/secret.txt`);
    await expect404("sub/../../" + outside.split("/").pop() + "/secret.txt");
    await expect404(""); // the root folder itself
    await expect404("."); // ditto
  });

  it("rejects a sibling folder whose name starts with the root's name", async () => {
    const sibling = `${root}-evil`;
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, "x.txt"), "nope");
    try {
      await expect404(`../${sibling.split("/").pop()}/x.txt`);
    } finally {
      rmSync(sibling, { recursive: true, force: true });
    }
  });
});
