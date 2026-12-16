import { describe, expect, it } from "vitest";
import { isProtectedPage, safeReturnTo, signInHref } from "@/lib/shared/auth-links";

describe("post-sign-in return URL", () => {
  it("keeps same-origin page paths, including folder/file and hash", () => {
    expect(safeReturnTo("/companies/L-004?folder=abc&file=xyz#samples")).toBe("/companies/L-004?folder=abc&file=xyz#samples");
  });
  it("rejects open redirects and API targets", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/api/companies/L-001/drive/files/x/content", "javascript:alert(1)", "", null]) {
      expect(safeReturnTo(bad)).toBe("/");
    }
  });
  it("builds a login URL that encodes the destination", () => {
    expect(signInHref("/companies/L-004?file=a b")).toBe("/login?returnTo=%2Fcompanies%2FL-004%3Ffile%3Da%20b");
  });
});

describe("which pages need a session", () => {
  it("the root, the login page and the catalogue are open", () => {
    for (const p of ["/", "/login", "/catalogue", "/catalogue/some-dataset", "/catalogue/some-dataset/sample-id"]) expect(isProtectedPage(p)).toBe(false);
  });
  it("every staff page needs sign-in", () => {
    for (const p of ["/pipeline", "/companies/L-001", "/cataloguex", "/audit", "/admin/users", "/admin/settings", "/admin/catalogue", "/insights", "/auditx"]) {
      expect(isProtectedPage(p)).toBe(true);
    }
  });
});
