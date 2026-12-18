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
  /** Proxies in front of the app that append to X-Forwarded-For (0 = none). */
  get trustedProxyHops() {
    const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
    if (!raw) return 1;
    const n = Number.parseInt(raw, 10);
    if (!Number.isInteger(n) || n < 0 || n > 10) throw new Error("TRUSTED_PROXY_HOPS must be a whole number from 0 to 10");
    return n;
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
  /** Email and password sign-in and sign-up: the main sign-in, on unless PASSWORD_SIGN_IN=0. */
  get passwordSignIn() {
    return process.env.PASSWORD_SIGN_IN !== "0";
  },
  /**
   * The read-only Google Drive grant staff are asked for after signing in, for
   * previewing seller samples in Drive (sourcing pipeline). Off by default: the
   * catalogue's files come from S3, and the Drive scope makes Google warn
   * about an unverified app.
   */
  get driveSamples() {
    return process.env.DRIVE_SAMPLES === "1";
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
  /** Ethara's own store for catalogue sample files (a persistent volume in production). */
  get sampleStorageDir() {
    return process.env.SAMPLE_STORAGE_DIR?.trim() || "storage/samples";
  },
  get maxSampleBytes() {
    return int("MAX_SAMPLE_MB", 500) * 1024 * 1024;
  },
  /** Where showcase sample files live: this server's disk, or the S3 bucket. */
  get sampleStore(): "local" | "s3" {
    const v = process.env.SAMPLE_STORE?.trim().toLowerCase() || "local";
    if (v !== "local" && v !== "s3") throw new Error("SAMPLE_STORE must be local or s3");
    return v;
  },
  // --- S3 (catalogue files; credentials come from the AWS environment or an IAM role) ---
  get s3Bucket() {
    return process.env.S3_BUCKET?.trim() || "";
  },
  get s3Region() {
    return process.env.S3_REGION?.trim() || process.env.AWS_REGION?.trim() || "";
  },
  /** Folder in the bucket that mirrors the Drive folder, e.g. catalogue/CAD/... */
  get s3Prefix() {
    return (process.env.S3_PREFIX?.trim() || "catalogue").replace(/^\/+|\/+$/g, "");
  },
  // --- Email (enquiry and access-request notifications to the team) ---
  get smtpConfigured() {
    return Boolean(process.env.SMTP_HOST?.trim() && process.env.MAIL_FROM?.trim());
  },
  get smtp() {
    return {
      host: required("SMTP_HOST"),
      port: int("SMTP_PORT", 587),
      user: process.env.SMTP_USER?.trim() || undefined,
      pass: process.env.SMTP_PASS || undefined,
      from: required("MAIL_FROM"),
    };
  },
  /** Ethara inboxes told about new enquiries and buyer access requests. */
  get notifyEmails() {
    return list("NOTIFY_EMAILS");
  },
};
