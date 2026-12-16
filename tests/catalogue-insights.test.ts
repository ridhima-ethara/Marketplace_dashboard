// Integration tests for buyer analytics and the access-request form, against
// Postgres in a fresh, uniquely named schema (dropped afterwards).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCHEMA = `t_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const BASE = process.env.TEST_DATABASE_URL ?? `postgres://${userInfo().username}@localhost:5432/ethara_sourcing_test`;
process.env.DATABASE_URL = `${BASE}?options=${encodeURIComponent(`-c search_path=${SCHEMA},public`)}`;

import { pool, query } from "@/lib/server/db";
import { recordAudit, type AuditActor } from "@/lib/server/audit";
import { buyerRows, datasetInterest, insightTotals, listEnquiries } from "@/lib/server/buyer-insights";
import { signInVerified } from "@/lib/server/google/identity";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
let buyer: AuditActor;
let staff: AuditActor;
let datasetA: string;
let datasetB: string;

async function userWith(role: "buyer" | "admin", email: string): Promise<AuditActor> {
  const [u] = await query<{ id: string }>(`INSERT INTO users (email, role, provisioned_by) VALUES ($1,$2,'test') RETURNING id`, [email, role]);
  return { userId: u.id, email };
}

async function dataset(slug: string): Promise<string> {
  const [d] = await query<{ id: string }>(
    `INSERT INTO datasets (slug, title, category, status, created_by) VALUES ($1,$1,'Test','published','test') RETURNING id`,
    [slug],
  );
  return d.id;
}

/** What a buyer's session leaves behind, recorded the way the routes record it. */
async function browse(actor: AuditActor, datasetId: string, opts: { samples: number; enquire: boolean }) {
  await recordAudit(actor, { action: "dataset.viewed", result: "success", resourceType: "dataset", resourceId: datasetId, dedupeSeconds: 30 });
  for (let i = 0; i < opts.samples; i++) {
    await recordAudit(actor, {
      action: "catalogue_sample.viewed",
      result: "success",
      resourceType: "catalogue_sample",
      resourceId: `${datasetId}-s${i}`,
      metadata: { datasetId },
      dedupeSeconds: 20,
    });
  }
  if (opts.enquire) {
    await query(`INSERT INTO enquiries (dataset_id, user_id, email, interest) VALUES ($1,$2,$3,'pricing')`, [datasetId, actor.userId, actor.email]);
    await recordAudit(actor, { action: "dataset.enquiry", result: "success", resourceType: "dataset", resourceId: datasetId });
  }
}

beforeAll(async () => {
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`CREATE SCHEMA ${SCHEMA}`);
  await c.end();
  for (const f of readdirSync("db/migrations").filter((x) => x.endsWith(".sql")).sort()) {
    await pool().query(readFileSync(join("db/migrations", f), "utf8"));
  }
  buyer = await userWith("buyer", "buyer@prospect.example");
  staff = await userWith("admin", "staff@ethara.ai");
  datasetA = await dataset("a");
  datasetB = await dataset("b");
});

afterAll(async () => {
  await pool().end();
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await c.end();
});

describe("view counting", () => {
  it("counts simultaneous duplicate requests once", async () => {
    const e = { action: "catalogue_sample.viewed" as const, result: "success" as const, resourceType: "catalogue_sample", resourceId: "race", dedupeSeconds: 20 };
    // Staff actor, so this event stays out of the buyer numbers checked below.
    await Promise.all(Array.from({ length: 5 }, () => recordAudit(staff, e)));
    const [r] = await query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_events WHERE resource_id = 'race'`);
    expect(r.n).toBe(1);
  });
});

describe("buyer interest", () => {
  beforeAll(async () => {
    await browse(buyer, datasetA, { samples: 2, enquire: false });
    await browse(buyer, datasetB, { samples: 1, enquire: true });
    // Staff activity must never show up in buyer numbers.
    await browse(staff, datasetA, { samples: 3, enquire: true });
  });

  it("counts buyers only, and every tile equals the sum of its columns", async () => {
    const [totals, buyers, datasets, enquiries] = await Promise.all([insightTotals(30), buyerRows(30), datasetInterest(30), listEnquiries()]);
    expect(totals).toMatchObject({ buyers: 1, activeBuyers: 1, datasetViews: 2, sampleViews: 3, enquiries: 1 });
    expect(sum(datasets.map((d) => d.views))).toBe(totals.datasetViews);
    expect(sum(datasets.map((d) => d.sample_views))).toBe(totals.sampleViews);
    expect(sum(buyers.map((b) => b.sample_views))).toBe(totals.sampleViews);
    expect(sum(datasets.map((d) => d.enquiries))).toBe(totals.enquiries);
    expect(sum(buyers.map((b) => b.enquiries))).toBe(totals.enquiries);
    expect(enquiries.map((e) => e.email)).toEqual([buyer.email]);
    expect(buyers[0]).toMatchObject({ email: buyer.email, datasets_viewed: 2, sample_views: 3, enquiries: 1 });
    expect(datasets.find((d) => d.id === datasetA)).toMatchObject({ buyers: 1, views: 1, sample_views: 2, enquiries: 0 });
  });
});

describe("access requests", () => {
  it("queues one request when an unlisted Google account tries to sign in", async () => {
    const who = { email: "someone@unlisted.example", sub: "google-sub-1", hd: null, name: "Someone", picture: null };
    const ctx = { returnTo: "/catalogue", ip: "127.0.0.1", userAgent: "test", idp: "google" };
    expect(await signInVerified(who, ctx)).toEqual({ ok: false, reason: "not_authorized" });
    expect(await signInVerified(who, ctx)).toEqual({ ok: false, reason: "not_authorized" });
    const rows = await query<{ email: string; name: string; status: string }>(`SELECT email, name, status FROM buyer_access_requests`);
    expect(rows).toEqual([{ email: who.email, name: "Someone", status: "pending" }]);
    expect((await insightTotals(30)).pendingRequests).toBe(1);
  });
});
