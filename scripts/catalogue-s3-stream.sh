#!/bin/bash
# Copies the catalogue's files from Google Drive to S3 with rclone, streaming
# each file through memory: nothing is saved on this machine, so it needs no
# free disk space (unlike catalogue-s3-publish.sh, which reads through Drive
# for desktop and leaves a cached copy of every file it sends).
#
#   s3://$S3_BUCKET/$S3_PREFIX/<Drive folder>/<same path>
#
# Files already in S3 with the same size are skipped, so it can be stopped and
# run again at any point. Drive is only read (the rclone remote is read-only),
# and nothing in S3 is deleted.
#
#   npm run catalogue:s3:stream                      # every dataset
#   npm run catalogue:s3:stream -- "Company Ops Data"
#   npm run catalogue:s3:stream -- --dry-run
#
# One-time setup: brew install rclone, then
#   rclone config create gdrive drive scope=drive.readonly
# Reads S3_BUCKET, S3_REGION, S3_PREFIX, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
# from the environment or .env.local. DRIVE_REMOTE overrides the Drive folder.
set -u
cd "$(dirname "$0")/.." || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v rclone >/dev/null || { echo "rclone is not installed (brew install rclone)"; exit 1; }

if [ -f .env.local ]; then
  while IFS= read -r line; do
    case "$line" in
      S3_*=*|AWS_*=*) k="${line%%=*}"; [ -z "${!k:-}" ] && export "$k=${line#*=}" ;;
    esac
  done < .env.local
fi
[ -z "${AWS_SESSION_TOKEN:-}" ] && unset AWS_SESSION_TOKEN
for k in S3_BUCKET S3_REGION AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
  [ -n "${!k:-}" ] || { echo "Missing $k (set it in .env.local)"; exit 1; }
done
PREFIX="${S3_PREFIX:-catalogue}"
DRIVE="${DRIVE_REMOTE:-gdrive:Ethara Data Samples}"

# The S3 side is defined here from the environment, so no AWS keys are written
# to rclone's config file.
export RCLONE_CONFIG_ETHARAS3_TYPE=s3
export RCLONE_CONFIG_ETHARAS3_PROVIDER=AWS
export RCLONE_CONFIG_ETHARAS3_ENV_AUTH=true
export RCLONE_CONFIG_ETHARAS3_REGION="$S3_REGION"
export RCLONE_CONFIG_ETHARAS3_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_ETHARAS3_SERVER_SIDE_ENCRYPTION=AES256

# Same folders and exclusions as scripts/catalogue-sync.sh. "Dropped leads" is
# never listed: it is not cleared for the catalogue.
SOURCES=(
  "CAD|Interior Design CAD"
  "Interior Design CAD|"
  "Medical Imaging|"
  "Company Ops Data|"
  "Egocentric Video|"
  "Call-centre Audio|"
)
# Skipped everywhere, as when indexing: hidden files, OS clutter. Google Docs
# and shortcuts are skipped by the --drive-skip flags below.
SKIP=(--exclude ".*" --exclude ".*/**" --exclude "Thumbs.db" --exclude "desktop.ini")

DRY=()
ONLY=()
for a in "$@"; do
  if [ "$a" = "--dry-run" ]; then DRY=(--dry-run); else ONLY+=("$a"); fi
done

# Up to TRANSFERS files at once, each sent in CHUNK pieces CONCURRENCY at a
# time: memory use is up to TRANSFERS x CONCURRENCY x CHUNK (4 GB by default).
# The bucket is far away (us-east-1, ~240 ms from India), where one connection
# carries only a few MB/s, so speed comes from many pieces in flight.
# Each file is read from Drive as one stream (--multi-thread-streams 0): ranged
# reads cost one Drive API call per chunk, and the shared rclone client hits
# Google's per-minute quota on big files.
FLAGS=(
  --size-only --fast-list --multi-thread-streams 0
  --drive-skip-gdocs --drive-skip-shortcuts --drive-skip-dangling-shortcuts
  --transfers "${TRANSFERS:-8}" --checkers 16
  --s3-chunk-size "${CHUNK:-32M}" --s3-upload-concurrency "${CONCURRENCY:-16}"
  --retries 5 --low-level-retries 20
  --stats 1m --stats-one-line --stats-log-level NOTICE
)

status=0
for s in "${SOURCES[@]}"; do
  IFS='|' read -r dir skip <<< "$s"
  if [ ${#ONLY[@]} -gt 0 ] && ! printf '%s\n' "${ONLY[@]}" | grep -qxF "$dir"; then continue; fi
  excl=()
  IFS=',' read -ra parts <<< "$skip"
  for p in ${parts[@]+"${parts[@]}"}; do [ -n "$p" ] && excl+=(--exclude "/$p/**"); done
  echo "$(date '+%F %T') $dir -> s3://$S3_BUCKET/$PREFIX/$dir/"
  rclone copy "$DRIVE/$dir" "etharas3:$S3_BUCKET/$PREFIX/$dir" \
    "${FLAGS[@]}" "${SKIP[@]}" ${excl[@]+"${excl[@]}"} ${DRY[@]+"${DRY[@]}"}
  rc=$?
  [ $rc -ne 0 ] && { echo "$(date '+%F %T') $dir finished with errors (exit $rc); run again to retry them."; status=1; }
done

echo "$(date '+%F %T') done (exit $status)"
exit $status
