// The catalogue's Drive service account: the signed token request Google
// expects, and token caching. Uses a throwaway key and a stubbed fetch.
import { createVerify, generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const EMAIL = "catalogue@test-project.iam.gserviceaccount.com";

beforeAll(() => {
  process.env.GOOGLE_SERVICE_ACCOUNT_KEY = Buffer.from(
    JSON.stringify({ client_email: EMAIL, private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  ).toString("base64");
});
afterAll(() => {
  delete process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  vi.unstubAllGlobals();
});

describe("service account", () => {
  it("signs a read-only Drive token request and caches the token", async () => {
    const calls: URLSearchParams[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        calls.push(new URLSearchParams(String(init.body)));
        return new Response(JSON.stringify({ access_token: `tok${calls.length}`, expires_in: 3600 }), { status: 200 });
      }),
    );
    const sa = await import("@/lib/server/google/service-account");
    expect(sa.serviceAccountConfigured()).toBe(true);
    expect(sa.serviceAccountEmail()).toBe(EMAIL);

    expect(await sa.serviceAccountToken()).toBe("tok1");
    expect(await sa.serviceAccountToken()).toBe("tok1"); // cached
    expect(await sa.serviceAccountToken(true)).toBe("tok2"); // forced refresh
    expect(calls).toHaveLength(2);

    const form = calls[0];
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [h, p, sig] = form.get("assertion")!.split(".");
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(claims).toMatchObject({ iss: EMAIL, scope: "https://www.googleapis.com/auth/drive.readonly", aud: "https://oauth2.googleapis.com/token" });
    expect(claims.exp - claims.iat).toBe(3600);
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
  });
});
