# Ethara.AI — Data Sourcing Dashboard

Internal platform for the data sourcing pipeline: active leads, claimed volumes and QC grades, native in-platform previews of seller samples from Google Drive, Google sign-in (Google Identity Services), role-based access, and an append-only audit trail.

**Stack:** Next.js 16 (App Router, TypeScript), Tailwind CSS 4, PostgreSQL, Google OIDC + Drive/Sheets APIs (read-only), Recharts, TanStack Table, PDF.js, SheetJS, mammoth, pptx-preview, CodeMirror, Three.js + OpenCascade (STEP, FreeCAD), dicom-parser + CharLS/OpenJPEG (compressed DICOM), ffmpeg (server-side video conversion).

## Setup

```bash
npm install                       # also copies PDF.js / OCCT / DICOM codec workers into public/vendor
brew install ffmpeg               # needed to play MKV/AVI (e.g. depth video) in the browser
cp .env.example .env.local        # fill in the values
createdb ethara_sourcing
npm run db:migrate
npm run db:import-csv             # imports data/source/*.csv (not committed; place the tracker CSV there)
npm run db:validate               # field-by-field check of DB vs CSV
npm run dev
```

### Google Cloud configuration (required for sign-in and samples)

1. Create a Google Cloud project owned by the Ethara Workspace. Enable the **Google Drive API** and **Google Sheets API**.
2. OAuth consent screen: **Internal** (restricts sign-in to the Workspace). Scopes: `openid`, `email`, `profile`, `drive.readonly`.
3. Create an **OAuth client ID → Web application** with Authorized JavaScript origin `${APP_URL}` (used by the Google Identity Services "Sign in with Google" button) and redirect URI `${APP_URL}/api/auth/callback` (used by the separate read-only Google Drive authorisation).
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL_DOMAINS`, `BOOTSTRAP_ADMIN_EMAILS` and `TOKEN_ENCRYPTION_KEY`.

### Linking samples to Drive

The CSV only holds descriptions such as "Prysm samples folder" or "CD_02_03_04". These are never treated as Drive IDs. A reference becomes previewable only once it maps to a Drive item **verified through the Drive API**:

- **Sync from Google Sheet** (Integrations & Settings) re-imports the sheet and reads the hyperlink behind each line of the "Samples link" and "Sample QC report" cells. A line without a Drive hyperlink stays *unmapped* and is flagged in the UI.
- An admin can also paste a Drive URL or ID against any reference. It is verified with their own account before it is accepted.

Every file is fetched with the **viewer's own** Google token, so Drive sharing and Workspace restrictions apply per user. The server only serves Drive IDs that sit under a verified mapping for that company.

## Scripts

| Command | Purpose |
|---|---|
| `npm run db:migrate` | Apply SQL migrations in `db/migrations` |
| `npm run db:import-csv [file]` | Validate + import a pipeline CSV (atomic; aborts on duplicate IDs / missing columns / count mismatch) |
| `npm run db:validate [file]` | Compare every source field with the DB; non-zero exit on any mismatch |
| `npm run db:sync-sheet [admin-email]` | Re-import the source Google Sheet and verify its Drive hyperlinks (same as the Sync button; needs an admin who has signed in once) |
| `npm run drive:index [admin-email]` | Index linked sample folders (names, types, sizes) for the dashboard's file counts |
| `npm run previews:warm [admin-email]` | Pre-build slow previews (images inside CAD files and .zip archives, MKV→MP4) so first views are instant |
| `npm run jobs:maintenance` | Close expired sessions, apply audit retention, trim the preview cache (schedule daily) |
| `npm run db:backup` | `pg_dump` to `backups/` (schedule daily; ship off-host, encrypted) |
| `npm test` | Unit + Postgres integration tests (uses a throwaway schema in `ethara_sourcing_test`) |

## Design notes

- **Dropped exclusion** is enforced in the database by the `active_leads` view. All lead reads (KPIs, charts, tables, search, facets, pagination, detail pages, exports, sample APIs) go through it. Dropped rows stay untouched in `leads`.
- **Volumes** are shown verbatim and never summed across units. Volume sort uses the first stated quantity and is labelled as such. Delivered and verified volume are separate fields, shown as "not recorded" until the source has them.
- **Public dashboard, SSO for samples:**
  - Overview, pipeline, companies, QC grades, analytics and their exports are open without signing in (`PUBLIC_PERMISSIONS` in `src/lib/shared/permissions.ts`).
  - These need a Google sign-in: opening a sample folder, previewing or downloading a file, the Samples hub, audit logs and admin.
  - Sign-in uses **Google Identity Services**: the button returns a signed Google ID token, which `/api/auth/google` verifies on the server (signature against Google's keys, issuer, audience, expiry, one-time nonce bound to an httpOnly cookie) before creating a session. The verified email and Google account ID (`sub`) are stored and audited.
  - **Google Drive API** access is a separate, one-time read-only authorisation (`/api/auth/drive` → `/api/auth/callback`, code + PKCE). It must be granted by the same Google account that signed in. Tokens are encrypted at rest and never sent to the browser; files are streamed through the server.
  - The sign-in returns the user to the exact company, folder or file they asked for (`returnTo`, same-origin paths only).
  - The rule is enforced in every API route (`withUser` for Drive and sample routes, `withViewer` for public data). A direct Drive URL without a session gets a 401; a browser opening it is sent to SSO instead.
  - The `auth.signed_in` audit event records the verified email, the time and the company that was requested.
- **Auth:** Google OIDC with PKCE, state and nonce; the ID token is verified against Google's JWKS. Access requires `email_verified` plus an allowed hosted domain (`hd`), or an admin-approved account. Sessions are opaque, httpOnly cookies (only the SHA-256 is stored) with absolute and idle expiry. Google tokens are AES-256-GCM encrypted at rest and never sent to the browser.
- **Permissions** live in `role_permissions` (editable in User Management) and are checked in every route handler. Team Members see only companies assigned to them.
- **Audit:** `audit_events`, `login_events` and `admin_audit_events` are append-only via triggers that block UPDATE, DELETE and TRUNCATE. The only exception is the retention job, which can delete records older than `AUDIT_RETENTION_DAYS`. File views are recorded when the server actually serves the bytes, not when a link is clicked. Credentials are stripped from metadata.
- **Previews:** files at or under 50 MB are cached on disk, keyed by Drive md5/modifiedTime. Larger files stream with HTTP Range (video seeking, PDF chunk loading). Google Docs/Slides export to PDF and Sheets to XLSX. Responses are served `nosniff` with a sandbox CSP, and active types (HTML/SVG) are never rendered inline.
- **CAD and archive previews:** nothing is re-rendered or invented, only images the authoring tool saved in the file are shown. SolidWorks (.sldprt/.sldasm/.slddrw, one image per drawing sheet), DWG (BMP or PNG thumbnail), SketchUp (.skp) and 3ds Max (.max viewport) previews are extracted on the server. FreeCAD (.FCStd) opens as a real 3D model from its BREP geometry. For .zip files the file list is read with range requests and only entries with a preview are fetched. Results are cached per file version.
- **Video conversion:** MKV/AVI and similar are converted once to H.264 MP4 with ffmpeg (`FFMPEG_PATH`/`FFPROBE_PATH` override the binaries). 16-bit depth video (FFV1 gray16) is mapped so nearer objects are brighter and pixels with no reading stay black.

## Production checklist

- HTTPS only (`APP_URL=https://…`; cookies become `Secure` automatically when `NODE_ENV=production`).
- Secrets in a secret manager, not in files.
- Managed PostgreSQL with automated backups / PITR. The app role should not be a superuser, so that it can't disable audit triggers.
- Schedule `jobs:maintenance` and `db:backup` daily.
- Ship stdout JSON logs (`src/lib/server/logger.ts`) to your log platform.
- The rate limiter is in-process. Move it to Redis if you run more than one instance.
