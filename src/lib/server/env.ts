// Centralised, validated access to environment configuration.
// Values are read lazily so CLI scripts can load only what they need.

function required(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) throw new Error(`Missing required environment variable ${name}`);
  return v.trim();
}

function list(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

export const env = {
  get databaseUrl() {
    return required("DATABASE_URL");
  },
  get appUrl() {
    return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  },
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
  get googleClientId() {
    return required("GOOGLE_CLIENT_ID");
  },
  get googleClientSecret() {
    return required("GOOGLE_CLIENT_SECRET");
  },
  /** Use the Google Identity Services button (needs the app origin under "Authorized JavaScript origins"). */
  get gisButton() {
    return process.env.GOOGLE_GIS_BUTTON === "1";
  },
  get googleConfigured() {
    return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
  },
  get allowedEmailDomains() {
    return list("ALLOWED_EMAIL_DOMAINS");
  },
  get bootstrapAdminEmails() {
    return list("BOOTSTRAP_ADMIN_EMAILS");
  },
  get tokenEncryptionKey() {
    const key = Buffer.from(required("TOKEN_ENCRYPTION_KEY"), "base64");
    if (key.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
    return key;
  },
  get sourceSpreadsheetId() {
    return process.env.SOURCE_SPREADSHEET_ID?.trim() || null;
  },
  get sourceSheetGid() {
    return Number.parseInt(process.env.SOURCE_SHEET_GID ?? "0", 10) || 0;
  },
  get sessionAbsoluteHours() {
    return int("SESSION_ABSOLUTE_HOURS", 12);
  },
  get sessionIdleMinutes() {
    return int("SESSION_IDLE_MINUTES", 60);
  },
  get auditRetentionDays() {
    return int("AUDIT_RETENTION_DAYS", 365);
  },
  get previewCacheDir() {
    return process.env.PREVIEW_CACHE_DIR ?? ".cache/drive";
  },
  /** Files up to this size are cached on disk for repeat previews. */
  get previewCacheMaxBytes() {
    return int("PREVIEW_CACHE_MAX_BYTES", 50 * 1024 * 1024);
  },
};
