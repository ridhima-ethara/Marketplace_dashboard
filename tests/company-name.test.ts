import { describe, expect, it } from "vitest";
import { displayCompany } from "@/lib/shared/company-name";

describe("displayCompany", () => {
  it("drops the 3Wheels AI prefix and capitalises the rest", () => {
    expect(displayCompany("3Wheels AI: medical imaging")).toBe("Medical imaging");
    expect(displayCompany("3Wheels AI: call-centre audio")).toBe("Call-centre audio");
    expect(displayCompany("3wheels ai:CAD catalogue")).toBe("CAD catalogue");
  });
  it("leaves other names untouched", () => {
    expect(displayCompany("Prysm")).toBe("Prysm");
    expect(displayCompany("Interior design firm (files prefixed SM; name TBC)")).toBe("Interior design firm (files prefixed SM; name TBC)");
    expect(displayCompany(null)).toBe("");
  });
});

import { scrubBrand } from "@/lib/shared/company-name";
import { plainUrlIn, referenceTitle } from "@/lib/shared/source-schema";

describe("scrubBrand", () => {
  it("removes the broker brand wherever it appears", () => {
    expect(scrubBrand("3Wheels_Repos_Metadata_13_10")).toBe("Repos_Metadata_13_10");
    expect(scrubBrand("3Wheels AI | Medical Dataset")).toBe("Medical Dataset");
    expect(scrubBrand("3W_Arch_Clamp_Bracket.step")).toBe("Arch_Clamp_Bracket.step");
    expect(scrubBrand("L-003 3Wheels company ops data Sample QC report.pdf")).toBe("L-003 company ops data Sample QC report.pdf");
  });
  it("leaves unrelated text alone", () => {
    expect(scrubBrand("000bfa37_20250322-130707_8001275155499-all.wav")).toBe("000bfa37_20250322-130707_8001275155499-all.wav");
    expect(scrubBrand("13W lamp")).toBe("13W lamp");
    expect(scrubBrand(null)).toBeNull();
  });
});

describe("sheet reference lines", () => {
  const line = "CT - https://drive.google.com/drive/folders/1oqWuYMNXdV2lHLZUpY03BndWlDtktLSA?usp=sharing";
  it("finds a URL typed as plain text", () => {
    expect(plainUrlIn(line)).toBe("https://drive.google.com/drive/folders/1oqWuYMNXdV2lHLZUpY03BndWlDtktLSA?usp=sharing");
    expect(plainUrlIn("Arabic")).toBeNull();
  });
  it("shows the title without the URL", () => {
    expect(referenceTitle(line)).toBe("CT");
    expect(referenceTitle("Arabic")).toBe("Arabic");
  });
});

import { effectivePermissions } from "@/lib/shared/permissions";

describe("effectivePermissions", () => {
  it("never gives User Console roles the admin modules by default", () => {
    const p = effectivePermissions("team_member", ["dashboard.view", "samples.preview", "audit.view_own", "users.manage"], {});
    expect([...p].sort()).toEqual(["dashboard.view", "samples.preview"]);
  });
  it("applies per-user grants and revocations", () => {
    const p = effectivePermissions("team_member", ["dashboard.view", "samples.preview"], { "audit.view_own": true, "samples.preview": false });
    expect(p.has("audit.view_own")).toBe(true);
    expect(p.has("samples.preview")).toBe(false);
  });
  it("protected admins keep the locked admin permissions even if revoked", () => {
    const p = effectivePermissions("admin", ["dashboard.view"], { "users.manage": false }, "ridhima@ethara.ai");
    expect(p.has("users.manage")).toBe(true);
    expect(p.has("integrations.manage")).toBe(true);
  });
});
