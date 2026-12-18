# Changes pushed by Sathvik and file storage

This file lists what changed after the code was taken from the original data sourcing dashboard (commit `625c2b1`, "Ethara AI data sourcing dashboard"). In short: the app gained a buyer-facing OTS data catalogue, email and password sign-in, admin pages to run it, file storage in S3, and a round of security fixes. The sourcing dashboard itself works as before.

About 130 files changed (8,000 lines added, 350 removed). Four database migrations were added (006 to 009); run `npm run db:migrate` after pulling.

## 1. OTS data catalogue (new)

A catalogue that buyers (prospective data customers) can browse. It is separate from the sourcing pipeline: buyers never see leads, sellers or Drive links.

- **Catalogue pages** (`/catalogue`): datasets grouped by category, each with a description, volume, formats and a set of showcase samples. Staff can also see draft datasets, marked as drafts, before they are published.
- **Showcase samples**: a few files per dataset, stored by Ethara (not vendor links) and opened in the browser with the existing viewers: PDF, Office, DICOM, CAD and 3D models, images, audio, video and archives.
- **All files** (`/catalogue/<dataset>/files`): a browser for every file in a dataset, with folders, search and in-browser preview. Files are indexed, not copied into the database.
- **Request access**: buyers can ask for a dataset. Requests are stored, shown to the team and emailed to `NOTIFY_EMAILS`.
- **Activity tracking**: page views (counted only once the page has rendered, so link prefetching does not count), sample opens and requests go into the append-only audit trail.
- **Office file repair**: some seller-redacted DOCX, XLSX and PPTX files had been saved as text, which breaks the zip. They are repaired when served; the stored file is never changed.

Main code: `src/lib/server/ots-catalogue.ts`, `catalogue-view.ts`, `catalogue-files.ts`, `catalogue-previews.ts`, `office-repair.ts`, `src/components/catalogue/`, `src/app/(app)/catalogue/`, `src/app/api/catalogue/`.

## 2. Sign-in

People sign in with an email address and a password, any address (Gmail, Outlook, company mail).

- **Buyer role (new)**: buyers can only see the catalogue. Staff roles are unchanged.
- **Buyers sign themselves up**:
  - While "open sign-up" is on (Buyer Access page), they get in at once. The email is not verified, so the account is marked `open_signup:password` and the team is emailed.
  - With open sign-up off, a sign-up waits for staff approval unless its exact email is on the buyer list.
- **Staff and admins** can't sign themselves up, so nobody can claim an admin account.
  - Their password is set from the server: `npm run auth:set-password -- <email>`. The account must first exist in User Management; a first admin listed in `BOOTSTRAP_ADMIN_EMAILS` is created by the command.
  - Setting or resetting a password ends that person's open sessions and is recorded in the admin audit log.
- **Security**: passwords are stored as scrypt hashes. Sign-in is rate limited per IP and per email, and sign-up per IP.
- **Google sign-in**: optional and off. Setting `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` adds "Continue with Google".
- **No Drive step**: staff are no longer sent to grant Google Drive access after signing in. `DRIVE_SAMPLES=1` brings it back for the sourcing pipeline's Drive sample previews.
- **Dev login**: for running on localhost. It works only when `NODE_ENV` is development and `DEV_LOGIN=1`, and only on localhost. The accounts come from `.env.local`.
- **Sign-in labels**: User Management shows how each person signs in, and the login log names the method.

Main code: `src/lib/server/password-auth.ts`, `password-admin.ts`, `scripts/set-password.ts`, `passwords.ts`, `buyer-access.ts`, `src/app/login/page.tsx`, `dev-login.ts`.

## 3. Admin pages (new)

- **Catalogue** (`/admin/catalogue`): create and edit datasets, upload and remove samples, publish or unpublish.
- **Buyer Access** (`/admin/buyers`): the list of allowed buyer emails and domains, and the queue of sign-ups waiting for approval.
- **Buyer Interest** (`/insights`): buyer interest by dataset (views, sample opens, requests), counted from Buyer accounts only so staff previews never inflate it.
- **Requests**: the status of each access request.

## 4. File storage

This is the main infrastructure change. Catalogue files used to be read straight from the team's Google Drive folder. They can now be served from a private S3 bucket, which is what a hosted deployment should use.

### How files are stored

| What | Where in the bucket |
|---|---|
| Every dataset file | `catalogue/<Drive folder>/<same path as in Drive>` |
| Showcase samples | `samples/<aa>/<bb>/<sha256 of the file>` |

- The bucket is private, with public access blocked and encryption at rest on. Buyers never get bucket links; every byte goes through the app, which checks the session and records the view.
- The S3 layout mirrors the Drive folder exactly, so a file's path in S3 is the same as its path in Drive.

### How the app reads files

- **Where a dataset's files live**: each dataset has a source, one of `local` (a folder on the server), `drive` (Google Drive) or `s3`. Migration 009 adds `s3`.
- **What the database holds**: the `dataset_files` table indexes each file's path and size, not its bytes.
- **Range requests**: files are read in ranges, so video seeking and large files work without downloading the whole file. Open-ended ranges are served in 8 MB chunks, and a range past the end of the file returns 416.
- **Switching stores**: `SAMPLE_STORE=s3` makes showcase samples read from and write to S3; `local` keeps using `storage/samples`. `CATALOGUE_SOURCE=s3` makes `npm run catalogue:sync` index datasets from S3.
- **File IDs never change**: switching a dataset between Drive and S3 keeps every file's ID, because files are matched by path. Existing links keep working.

Main code: `src/lib/server/s3.ts`, `byte-range.ts`, `sample-storage.ts`, `catalogue-files.ts`, `db/migrations/009_s3_sources.sql`.

### Scripts

| Command | What it does |
|---|---|
| `npm run catalogue:s3:stream` | Copies Drive to S3 with rclone, streaming each file through memory. Needs no disk space. This is the one to use. |
| `npm run catalogue:s3` | The same copy, through Google Drive for desktop. This uses local disk, because Drive keeps a copy of every file it reads, so the script stops itself when free space is low. Large files go one at a time. |
| `npm run catalogue:sync` | Re-indexes every dataset. Use `CATALOGUE_SOURCE=s3` to index from S3. |
| `npm run catalogue:index -- <slug> --s3 <folder>` | Indexes one dataset from an S3 folder. `--dir` and `--drive` index from a local folder or Drive instead. |
| `npm run catalogue:import -- <manifest.json>` | Bulk-loads datasets and samples from a manifest. Safe to re-run. |
| `npm run auth:set-password -- <email>` | Sets or resets a password. This is how staff and admins get one. |

Both copy scripts only add or update files. They never delete anything in S3 and never change anything in Drive. Both can be stopped and re-run; finished files are skipped.

### Adding new data

1. Put the files in the dataset's Drive folder.
2. Run `npm run catalogue:s3:stream`. Add a folder name to copy just that one, for example `npm run catalogue:s3:stream -- "Medical Imaging"`.
3. Run `CATALOGUE_SOURCE=s3 npm run catalogue:sync`.

### rclone setup (once per machine)

```
brew install rclone
rclone config create gdrive drive scope=drive.readonly
```

- **Drive access is read-only**: the sign-in gives rclone no way to change or delete anything in Drive.
- **AWS keys stay in `.env.local`**: the script passes them to rclone at run time, so they are never written to rclone's config.
- **The shared rclone Google client**: rclone's built-in Google client is shared by all rclone users, and Google throttles it. Downloading each file as one stream avoids most of that. From April 2027, create Ethara's own OAuth client for rclone.
- **Speed**: the bucket is in us-east-1. From India, more files and pieces in flight make the copy faster. The script defaults are tuned for this, and `TRANSFERS`, `CONCURRENCY` and `CHUNK` override them.

### Settings (`.env.example`)

`S3_BUCKET`, `S3_REGION`, `S3_PREFIX` (default `catalogue`), `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` (optional), `SAMPLE_STORE`, `CATALOGUE_SOURCE`. In production, prefer an IAM role with read-only access to the bucket over long-lived keys.

## 5. Security fixes

- **Content Security Policy**: a per-request nonce, set in `src/proxy.ts`. The inline theme script carries the nonce.
- **Response headers**: the `X-Powered-By` header is removed, and Cross-Origin-Opener-Policy and Cross-Origin-Resource-Policy are set.
- **Search engines**: `robots.txt` disallows all crawling, to match the noindex metadata.
- **HTML previews**: these are now sanitised with DOMPurify, replacing the hand-written filter.
- **Decompression limits**: zip and archive previews now cap how much they decompress (zip bomb protection). CAD previews are capped at 32 MB inflated.
- **Encrypted settings**: AES-GCM now requires a full 16-byte auth tag.
- **Client IP**: taken from `X-Forwarded-For` only through the configured number of trusted proxies (`TRUSTED_PROXY_HOPS`, default 1), so it cannot be spoofed for rate limits and audit records.
- **Video transcoding**: ffmpeg is limited to local file input and known video formats, and is killed after 10 minutes.
- **Dependency updates**: nodemailer is updated, and echarts and uuid are pinned through overrides. `npm audit` reports 0 vulnerabilities.
- **3D model viewer**: the GLTF viewer only loads data and blob URLs.
- **Email checks**: email length is checked before pattern matching, to avoid slow regex.
- **Source schema**: a backtracking regex in the source schema was replaced.
- **Git and Docker ignore files**: key and credential file patterns were added.

## 6. Other fixes

- **PDF viewer**: search always clears its busy state, even when a search fails.
- **Copy to clipboard**: failures are caught and no longer throw.
- **`validate-source`**: reports errors instead of crashing.
- **Hourly re-index**: the scheduled job runs bash by full path. It is off by default (`CATALOGUE_SYNC=0`); syncs are run by hand.
- **Viewers and file types**: smaller fixes across the DICOM, image, media, Office and PDF viewers and the file type list.

## 7. Deployment

- **`Dockerfile`**: Node 24 slim image. Code is owned by root, and temporary files go under `storage/tmp`.
- **`docker-compose.yml`**:
  - Binds to 127.0.0.1:3000.
  - Read-only root filesystem, with tmpfs for temporary files.
  - All Linux capabilities dropped and `no-new-privileges` set.
  - Memory and CPU limits.
- **`/api/health`**: checks the app is up and the database responds, for the load balancer.

Production settings to fill in:

- `TRUSTED_PROXY_HOPS`
- SMTP settings and `NOTIFY_EMAILS`
- The S3 settings, with `SAMPLE_STORE=s3` and `CATALOGUE_SOURCE=s3`

Leave `DEV_LOGIN` empty.

## 8. Tests

New tests:

- **Password sign-in**: sign-up, approval, sign-in, rate limits, and staff passwords set by an operator.
- **Catalogue**: the file index and buyer insights.
- **Client IP parsing**.
- **Office repair**.
- **Service account**.
- **S3**: key building and range planning.
- **CAD**: a zip bomb case for CAD previews.

Database tests need `TEST_DATABASE_URL`. `tests/db.test.ts` and `tests/source.test.ts` need the pipeline tracker CSV in `data/source/`, which is not in the repo.

Checks before this push:

- Type check: clean.
- Lint: clean.
- Tests: all 80 pass.
- gitleaks: no secrets found.
