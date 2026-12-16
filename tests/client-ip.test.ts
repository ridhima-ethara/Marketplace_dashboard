import { afterEach, describe, expect, it } from "vitest";
import { clientIpFrom } from "@/lib/server/client-ip";

const h = (xff?: string, real?: string) => new Headers({ ...(xff ? { "x-forwarded-for": xff } : {}), ...(real ? { "x-real-ip": real } : {}) });

describe("clientIpFrom", () => {
  afterEach(() => delete process.env.TRUSTED_PROXY_HOPS);

  it("takes the address our proxy saw, not what the visitor wrote", () => {
    // Visitor sent "X-Forwarded-For: 6.6.6.6"; our proxy appended the real 203.0.113.9.
    expect(clientIpFrom(h("6.6.6.6, 203.0.113.9"))).toBe("203.0.113.9");
    expect(clientIpFrom(h("203.0.113.9"))).toBe("203.0.113.9");
  });

  it("counts back one entry per trusted proxy", () => {
    process.env.TRUSTED_PROXY_HOPS = "2";
    expect(clientIpFrom(h("6.6.6.6, 203.0.113.9, 10.0.0.2"))).toBe("203.0.113.9");
    expect(clientIpFrom(h("203.0.113.9"))).toBe("203.0.113.9");
  });

  it("believes nothing with no proxy", () => {
    process.env.TRUSTED_PROXY_HOPS = "0";
    expect(clientIpFrom(h("6.6.6.6", "7.7.7.7"))).toBeNull();
  });

  it("falls back to X-Real-IP, then null", () => {
    expect(clientIpFrom(h(undefined, "198.51.100.4"))).toBe("198.51.100.4");
    expect(clientIpFrom(h())).toBeNull();
  });

  it("rejects a bad setting", () => {
    process.env.TRUSTED_PROXY_HOPS = "-1";
    expect(() => clientIpFrom(h("1.1.1.1"))).toThrow(/TRUSTED_PROXY_HOPS/);
  });
});
