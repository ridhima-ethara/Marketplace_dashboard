import { describe, expect, it } from "vitest";
import { isProtectedPage, safeReturnTo, signInHref } from "@/lib/shared/auth-links";

describe("post-sign-in return URL", () => {
  it("keeps same-origin page paths, including folder/file and hash", () => {
    expect(safeReturnTo("/companies/L-004?folder=abc&file=xyz#samples")).toBe("/companies/L-004?folder=abc&file=xyz#samples");
  });
  it("rejects open redirects and API targets", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/api/companies/L-001/drive/files/x/content", "javascript:alert(1)", "", null]) {
      expect(safeReturnTo(bad)).toBe("/pipeline");
    }
  });
  it("builds a login URL that encodes the destination", () => {
    expect(signInHref("/companies/L-004?file=a b")).toBe("/login?returnTo=%2Fcompanies%2FL-004%3Ffile%3Da%20b");
  });
});

describe("which pages need a session", () => {
  it("dashboard pages are public", () => {
    for (const p of ["/pipeline", "/companies/L-001"]) expect(isProtectedPage(p)).toBe(false);
  });
  it("audit and admin pages need sign-in", () => {
    for (const p of ["/audit", "/admin/users", "/admin/settings"]) expect(isProtectedPage(p)).toBe(true);
    expect(isProtectedPage("/auditx")).toBe(false);
  });
});
