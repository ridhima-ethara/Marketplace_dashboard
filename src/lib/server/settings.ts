import "server-only";
import { query, queryOne } from "./db";

export const SETTING_KEYS = {
  auto_provision_domain_users: "Automatically admit verified users from allowed Workspace domains as Team Members",
  drive_listing_cache_minutes: "Minutes to reuse a cached folder listing (access is still re-checked per user)",
  buyer_open_signup: "Let anyone with a verified email sign in to the OTS catalogue as a buyer (otherwise only the buyer access list)",
} as const;
export type SettingKey = keyof typeof SETTING_KEYS;

export const SETTING_DEFAULTS: Record<SettingKey, unknown> = {
  auto_provision_domain_users: true,
  drive_listing_cache_minutes: 10,
  buyer_open_signup: false,
};

export async function getSetting<T>(key: SettingKey): Promise<T | null> {
  const row = await queryOne<{ value: T }>(`SELECT value FROM settings WHERE key = $1`, [key]);
  return row ? row.value : ((SETTING_DEFAULTS[key] as T) ?? null);
}

export async function allSettings(): Promise<Record<SettingKey, unknown>> {
  const rows = await query<{ key: SettingKey; value: unknown }>(`SELECT key, value FROM settings`);
  const out = { ...SETTING_DEFAULTS };
  for (const r of rows) if (r.key in out) out[r.key] = r.value;
  return out;
}

export async function setSetting(key: SettingKey, value: unknown, by: string) {
  await query(
    `INSERT INTO settings (key, value, updated_by) VALUES ($1,$2,$3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), by],
  );
}
