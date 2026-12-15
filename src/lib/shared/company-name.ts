/**
 * Display-only clean-up of the broker's brand. The tracker and Drive use
 * "3Wheels AI: medical imaging", "3Wheels_Repos_…", "3W_Base_Panel.step" and
 * similar; the dashboard never shows the brand. The stored records, Drive and
 * audit history keep the source text verbatim.
 */
const BRAND =
  /(?<![A-Za-z0-9])3[\s_-]*w(?:heels?)?(?:[\s_-]*ai)?(?![A-Za-z0-9])[\s_]*(?:[:|–—-][\s_]*)?/gi;

/** Removes "3Wheels AI", "3 Wheels", "3W_" etc. from a display string. */
export function scrubBrand(text: string): string;
export function scrubBrand(text: string | null | undefined): string | null;
export function scrubBrand(text: string | null | undefined): string | null {
  if (text == null) return null;
  if (!/3/.test(text)) return text;
  const startsWithBrand = new RegExp(`^\\s*${BRAND.source}`, "i").test(text);
  const out = text.replace(BRAND, "").replace(/\s{2,}/g, " ").trim();
  if (!out) return text;
  return startsWithBrand ? out.charAt(0).toUpperCase() + out.slice(1) : out;
}

/** Display name for a company ("3Wheels AI: medical imaging" → "Medical imaging"). */
export function displayCompany(name: string | null | undefined): string {
  if (!name) return "";
  return scrubBrand(name);
}

/** A copy of a record for display, with the brand removed from every text field. Stored data is unchanged. */
export function scrubRecord<T extends object>(rec: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) out[k] = typeof v === "string" ? (k === "company" ? displayCompany(v) : scrubBrand(v)) : v;
  return out as T;
}
