// Email and password sign-up and sign-in, against Postgres in a throwaway schema.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SCHEMA = `t_pw_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const BASE = process.env.TEST_DATABASE_URL ?? `postgres://${userInfo().username}@localhost:5432/ethara_sourcing_test`;
process.env.DATABASE_URL = `${BASE}?options=${encodeURIComponent(`-c search_path=${SCHEMA},public`)}`;
process.env.ALLOWED_EMAIL_DOMAINS = "ethara.ai";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));
vi.mock("@/lib/server/mailer", () => ({ notifyTeam: async () => {}, mailAvailable: () => false }));

import { pool, query, queryOne } from "@/lib/server/db";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/server/passwords";
import { signInWithPassword, signUpWithPassword } from "@/lib/server/password-auth";
import { addBuyerAccess, decideAccessRequest } from "@/lib/server/buyer-access";

const ctx = { ip: "127.0.0.1", userAgent: "vitest", returnTo: "/catalogue" };
const actor = { userId: null, email: "admin@ethara.ai", sessionId: null, ip: null } as never;
const PW = "correct horse battery";
const up = (email: string, password = PW) => signUpWithPassword({ email, password, name: "Test Buyer", organisation: "Acme" }, ctx);

beforeAll(async () => {
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`CREATE SCHEMA ${SCHEMA}`);
  await c.end();
  const dir = "db/migrations";
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pool().query(readFileSync(join(dir, f), "utf8"));
});

afterAll(async () => {
  await pool().end();
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
  await c.end();
});

describe("passwords", () => {
  it("hashes with a salt and verifies", async () => {
    const a = await hashPassword(PW);
    const b = await hashPassword(PW);
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword(PW + "x", a)).toBe(false);
    expect(await verifyPassword(PW, "garbage")).toBe(false);
  });

  it("rejects weak passwords", () => {
    expect(passwordProblem("short", "a@b.co")).toMatch(/at least/);
    expect(passwordProblem("aaaaaaaaaaaa", "a@b.co")).toMatch(/predictable/);
    expect(passwordProblem("someone@acme.com", "someone@acme.com")).toMatch(/email/);
    expect(passwordProblem(PW, "a@b.co")).toBeNull();
  });
});

describe("sign-up and sign-in", () => {
  it("refuses staff emails", async () => {
    expect(await up("person@ethara.ai")).toMatchObject({ ok: false, reason: "staff" });
    expect(await signInWithPassword({ email: "person@ethara.ai", password: PW }, ctx)).toMatchObject({ ok: false, reason: "staff" });
  });

  it("queues an unknown email for approval, then lets it in once approved", async () => {
    expect(await up("new@buyer.com")).toEqual({ ok: true, pending: true });
    expect(jar.size).toBe(0);
    const req = await queryOne<{ id: number; message: string }>(`SELECT id, message FROM buyer_access_requests WHERE email = 'new@buyer.com'`);
    expect(req?.message).toMatch(/email and password/);

    // Not approved yet, and a second sign-up can't swap the password.
    expect(await signInWithPassword({ email: "new@buyer.com", password: PW }, ctx)).toMatchObject({ ok: false, reason: "pending" });
    expect(await up("new@buyer.com", "another password!")).toMatchObject({ ok: false, reason: "pending" });

    await decideAccessRequest(actor, req!.id, "approved");
    expect(await signInWithPassword({ email: "new@buyer.com", password: "wrong password!" }, ctx)).toMatchObject({ ok: false, reason: "invalid" });
    const ok = await signInWithPassword({ email: "NEW@buyer.com", password: PW }, ctx);
    expect(ok).toMatchObject({ ok: true, role: "buyer" });
    expect(jar.size).toBe(1);
    expect(await queryOne(`SELECT 1 FROM password_signups WHERE email = 'new@buyer.com'`)).toBeNull();
    expect(await up("new@buyer.com")).toMatchObject({ ok: false, reason: "exists" });
  });

  it("signs in at once when the exact email is on the buyer list", async () => {
    await addBuyerAccess(actor, "listed@buyer.com", "Buyer Co", null);
    jar.clear();
    expect(await up("listed@buyer.com")).toMatchObject({ ok: true, role: "buyer" });
    expect(jar.size).toBe(1);
  });

  it("does not trust a domain entry for a password account", async () => {
    await addBuyerAccess(actor, "domainco.com", "Domain Co", null);
    expect(await up("anyone@domainco.com")).toEqual({ ok: true, pending: true });
  });

  it("drops the pending sign-up when declined, so the email can try again", async () => {
    await up("declined@buyer.com");
    const req = await queryOne<{ id: number }>(`SELECT id FROM buyer_access_requests WHERE email = 'declined@buyer.com'`);
    await decideAccessRequest(actor, req!.id, "declined");
    expect(await signInWithPassword({ email: "declined@buyer.com", password: PW }, ctx)).toMatchObject({ ok: false, reason: "invalid" });
    expect(await up("declined@buyer.com")).toEqual({ ok: true, pending: true });
  });

  it("blocks disabled buyers and unknown emails", async () => {
    await query(`UPDATE users SET status = 'disabled' WHERE email = 'listed@buyer.com'`);
    expect(await signInWithPassword({ email: "listed@buyer.com", password: PW }, ctx)).toMatchObject({ ok: false, reason: "disabled" });
    expect(await signInWithPassword({ email: "nobody@buyer.com", password: PW }, ctx)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("logs failures without the password", async () => {
    const rows = await query<{ reason: string }>(`SELECT reason FROM login_events WHERE idp = 'password' AND result = 'failure'`);
    expect(rows.map((r) => r.reason)).toEqual(expect.arrayContaining(["staff_use_google", "wrong_password", "not_approved_yet", "unknown_email", "account_disabled"]));
    const all = JSON.stringify(await query(`SELECT * FROM login_events`));
    expect(all).not.toContain(PW);
  });
});
