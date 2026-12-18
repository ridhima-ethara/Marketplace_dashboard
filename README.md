# Ethara OTS Data Catalogue

A catalogue of Ethara's off-the-shelf (OTS) datasets for buyers. Buyers sign up with email and password, browse datasets by category, open showcase samples and every file of a dataset in the browser, and request access. Ethara staff curate the datasets, approve buyers and see buyer interest. All files are stored in a private S3 bucket and served through the app, so every view is checked and recorded.

The app grew out of the internal data sourcing dashboard, whose pipeline pages are still included. See [CHANGES.md](CHANGES.md) for everything added since.

**Stack:**
- **App:** Next.js 16 (App Router, TypeScript), Tailwind CSS 4.
- **Data:** PostgreSQL, with files in AWS S3.
- **File viewers:** PDF.js, SheetJS, mammoth, pptx-preview, CodeMirror, Three.js and OpenCascade (STEP, FreeCAD), dicom-parser with CharLS and OpenJPEG (compressed DICOM), and ffmpeg (server-side video conversion).

## Run locally

```bash
npm install                     # also copies PDF.js / OCCT / DICOM codec workers into public/vendor
brew install ffmpeg             # needed to play MKV/AVI in the browser
cp .env.example .env.local      # fill in the values (see Settings)
createdb ethara_sourcing        # or run Postgres in Docker and set DATABASE_URL
npm run db:migrate
npm run auth:set-password -- you@ethara.ai   # first admin: list the email in BOOTSTRAP_ADMIN_EMAILS first
npm run dev                     # http://localhost:3000
```

**Signing in locally:** set `DEV_LOGIN=1`, `DEV_LOGIN_ADMIN` and `DEV_LOGIN_BUYER` in `.env.local`. The login page then shows Admin and Buyer buttons. Dev login only works under `next dev` on localhost.

## Sign-in

People sign in with an email address and a password, any address (Gmail, Outlook, company mail). Passwords are stored only as scrypt hashes, and sign-in is rate limited per IP and per email.

- **Buyers** sign themselves up.
  - While "open sign-up" is on (Buyer Access page), they get in at once. The email is not verified, the account shows "added by open_signup:password" in User Management, and the team is emailed.
  - With open sign-up off, a sign-up waits for approval unless its exact email is on the buyer list.
- **Staff and admins** can't sign themselves up, so nobody can claim an admin account.
  - Add the person in User Management. Then someone with server access sets their password with `npm run auth:set-password -- <email>`.
  - The same command creates a first admin listed in `BOOTSTRAP_ADMIN_EMAILS`, and resets anyone's password.
- **Google sign-in** is optional and off. Setting `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` adds a "Continue with Google" button.
- **Sessions:** opaque httpOnly cookies, with only the SHA-256 stored, plus an absolute and an idle expiry.

## File storage

All catalogue files live in a private S3 bucket. Public access is blocked and files are encrypted at rest.

| What | Where in the bucket |
|---|---|
| Every dataset file | `catalogue/<dataset folder>/<path inside it>` |
| Showcase samples | `samples/<aa>/<bb>/<sha256 of the file>` |

- **How the bucket is laid out:** it mirrors the team's Drive folder, so a file's path in S3 matches its path in Drive.
- **How files reach the browser:** buyers never get bucket links. Every request goes through the app, which checks the session, records the view and streams the bytes.
- **Ranged reads:** files are read in ranges, so video seeking and large files work without loading the whole file.
- **What the database holds:** an index of each dataset's files in `dataset_files` (path and size), not the files themselves. Indexing a dataset is the approval step; nothing appears until staff index it.
- **The two storage switches:**
  - `SAMPLE_STORE=s3` stores and serves showcase samples from S3. `local` uses `storage/samples`.
  - `CATALOGUE_SOURCE=s3` makes `npm run catalogue:sync` index datasets from S3. Local folders are still supported for development.

### Adding new data

1. Put the files in the dataset's folder in the team Drive.
2. `npm run catalogue:s3:stream` copies new and changed files to S3. Add a folder name to copy just that one, for example `npm run catalogue:s3:stream -- "Medical Imaging"`.
3. `CATALOGUE_SOURCE=s3 npm run catalogue:sync` re-indexes every dataset. File IDs stay the same, so existing links keep working.

The copy uses rclone and streams each file through memory, so it needs no disk space. It only reads Drive, and it never deletes anything in S3. To set up rclone once per machine:

```bash
brew install rclone
rclone config create gdrive drive scope=drive.readonly
```

## Scripts

| Command | Purpose |
|---|---|
| `npm run db:migrate` | Apply the SQL migrations in `db/migrations` |
| `npm run catalogue:s3:stream` | Copy dataset files from Drive to S3 (rclone, no local disk) |
| `npm run catalogue:s3` | The same copy through Google Drive for desktop (uses local disk; stops itself when free space is low) |
| `npm run catalogue:sync` | Re-index every dataset (`CATALOGUE_SOURCE=s3` to index from S3) |
| `npm run catalogue:index -- <slug> --s3 <folder>` | Index one dataset (`--dir` for a local folder) |
| `npm run catalogue:import -- <manifest.json>` | Bulk-load datasets and samples from a manifest; safe to re-run |
| `npm run auth:set-password -- <email>` | Set or reset a password (how staff and admins get one); asks for it twice, never shows it |
| `npm run jobs:maintenance` | Close expired sessions, apply audit retention, trim the preview cache (schedule daily) |
| `npm run db:backup` | `pg_dump` to `backups/` (schedule daily; ship off-host, encrypted) |
| `npm test` | Unit and Postgres integration tests (set `TEST_DATABASE_URL`; uses a throwaway schema) |

## Settings

All settings are in `.env.example`. The main ones:

| Setting | What it is |
|---|---|
| `DATABASE_URL`, `APP_URL` | Postgres connection and the public URL |
| `TOKEN_ENCRYPTION_KEY` | 32 bytes, base64; encrypts stored tokens |
| `S3_BUCKET`, `S3_REGION`, `S3_PREFIX` | The bucket, its region and the dataset folder prefix (`catalogue`) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | S3 access; in production prefer an IAM role with read-only access |
| `SAMPLE_STORE`, `CATALOGUE_SOURCE` | `s3` to serve and index from S3 |
| `BOOTSTRAP_ADMIN_EMAILS`, `ALLOWED_EMAIL_DOMAINS` | First admins (given a password with `auth:set-password`), and the staff email domain |
| `SMTP_*`, `MAIL_FROM`, `NOTIFY_EMAILS` | Email for access requests and sign-up notices |
| `TRUSTED_PROXY_HOPS` | Proxies in front of the app, for the real client IP (default 1) |
| `PASSWORD_SIGN_IN` | Email and password sign-in (on; `0` turns it off) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional: adds "Continue with Google" (empty by default) |
| `DRIVE_SAMPLES` | `1`: Drive previews for the sourcing pipeline (off by default) |
| `DEV_LOGIN`, `DEV_LOGIN_ADMIN`, `DEV_LOGIN_BUYER` | Local sign-in only; leave empty in production |

## Design notes

- **The catalogue is separate from the sourcing pipeline.** Buyers never see leads, sellers or internal notes, and staff can preview draft datasets before they are published.
- **Buyer interest** (page views, sample opens, access requests) is counted from buyer accounts only, so staff previews never inflate it. Page views are recorded once the page has rendered, so link prefetching does not count.
- **Audit:** `audit_events`, `login_events` and `admin_audit_events` are append-only. Triggers block UPDATE, DELETE and TRUNCATE; the only exception is the retention job, which deletes records older than `AUDIT_RETENTION_DAYS`. File views are recorded when the server serves the bytes, and credentials are stripped from metadata.
- **Security headers:** a Content Security Policy with a per-request nonce, `nosniff`, COOP and CORP. `robots.txt` disallows crawling.
- **Untrusted content:** HTML previews are sanitised with DOMPurify, and active types (HTML, SVG) are never rendered inline.
- **Previews:** nothing is re-rendered or invented; only images the authoring tool saved in a file are shown. That covers SolidWorks, DWG, SketchUp and 3ds Max thumbnails, plus FreeCAD as real 3D. Zip contents are read with range requests. Decompression is capped against zip bombs.
- **Damaged Office files:** some seller-redacted Office files were saved as text and no longer open. They are repaired when served; the stored file is never changed.
- **Video conversion:** MKV and AVI are converted once to H.264 MP4 with ffmpeg, which is limited to local input and known video formats.

## Deploy

- **Docker:** `Dockerfile` and `docker-compose.yml` run the app as a hardened container, with a read-only filesystem, no Linux capabilities and resource limits. `/api/health` checks the app and the database for the load balancer.
- **HTTPS only:** set `APP_URL=https://…`. Cookies become `Secure` automatically in production.
- **Secrets:** keep them in a secret manager, not in files. Run the app with an IAM role that can only read the bucket.
- **Database:** managed PostgreSQL with automated backups. The app's database role should not be a superuser, so it cannot disable the audit triggers.
- **Region:** host the app in the bucket's region, so file reads are fast.
- **Scheduled jobs:** run `jobs:maintenance` and `db:backup` daily.
- **Logs:** ship the stdout JSON logs to your log platform.
- **Rate limiting:** the rate limiter is in-process. Move it to Redis if you run more than one instance.
