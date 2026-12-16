#!/bin/bash
# Copies the catalogue's files to S3, mirroring the Drive folder:
#   s3://$S3_BUCKET/$S3_PREFIX/<Drive folder>/<same path>   (every indexed file)
#   s3://$S3_BUCKET/samples/<same path as storage/samples>   (showcase samples)
#
# Only new or changed files are sent (size and time are compared), so it can be
# stopped and run again at any point. Nothing in Drive is changed, and nothing
# in S3 is deleted when a file leaves Drive.
#
#   npm run catalogue:s3                 # every dataset, then the samples
#   npm run catalogue:s3 -- CAD          # one Drive folder (as listed below)
#   npm run catalogue:s3 -- --dry-run    # list what would be sent, send nothing
#
# Reads S3_BUCKET, S3_REGION, S3_PREFIX, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
# (and AWS_SESSION_TOKEN if set) from the environment or .env.local.
set -u
cd "$(dirname "$0")/.." || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

# Settings from .env.local, only the S3/AWS ones, without overriding the environment.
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
export AWS_REGION="$S3_REGION" AWS_DEFAULT_REGION="$S3_REGION" AWS_PAGER=""
# Ignore any personal AWS profile on this machine; use a private config for upload speed.
export AWS_SHARED_CREDENTIALS_FILE=/dev/null
AWS_CONFIG_FILE="$(mktemp -t ethara-s3)"
export AWS_CONFIG_FILE
printf '[default]\ns3 =\n  max_concurrent_requests = 16\n  multipart_threshold = 64MB\n  multipart_chunksize = 32MB\n' > "$AWS_CONFIG_FILE"
trap 'rm -f "$AWS_CONFIG_FILE"' EXIT

# Default: the Ethara Data Samples folder in this machine's Google Drive for desktop.
drive_default() {
  local d
  for d in "$HOME"/Library/CloudStorage/GoogleDrive-*/"My Drive/Ethara Data Samples"; do
    [ -d "$d" ] && { printf '%s' "$d"; return; }
  done
}
ROOT="${CATALOGUE_ROOT:-$(drive_default)}"
# Drive for desktop may cache what it reads; stop before the disk fills.
MIN_FREE_GB="${MIN_FREE_GB:-15}"
# Files this big are sent one at a time after the rest, and only when the disk
# has room for Drive's copy of them, so several cannot fill the disk at once.
BIG_GB="${BIG_GB:-2}"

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
# Skipped everywhere, as when indexing: hidden files, OS clutter, Google Docs shortcuts.
SKIP=(--exclude ".*" --exclude "*/.*" --exclude "*Thumbs.db" --exclude "*desktop.ini")
for ext in gdoc gsheet gslides gform gdraw gmap gsite gjam glink; do SKIP+=(--exclude "*.$ext"); done

DRY=()
ONLY=()
for a in "$@"; do
  if [ "$a" = "--dry-run" ]; then DRY=(--dryrun); else ONLY+=("$a"); fi
done

[ -d "$ROOT" ] || { echo "Drive folder not reachable (is Google Drive for desktop running?): $ROOT"; exit 1; }

free_gb() { df -g "$HOME" | awk 'NR==2 {print $4}'; }

# Runs one aws command, stopping it if free disk space falls too low.
guarded() {
  "$@" &
  local pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$(free_gb)" -lt "$MIN_FREE_GB" ]; then
      echo "$(date '+%F %T') Stopping: under ${MIN_FREE_GB} GB free on disk. Free some space and run again; finished files are kept."
      kill "$pid"; wait "$pid" 2>/dev/null
      abort_partial
      return 2
    fi
    sleep 15
  done
  wait "$pid"
}

# A stopped upload leaves its unfinished multipart parts in S3, billed until aborted.
abort_partial() {
  aws s3api list-multipart-uploads --bucket "$S3_BUCKET" --prefix "$PREFIX/" \
    --query 'Uploads[].[Key,UploadId]' --output text 2>/dev/null |
  while IFS=$'\t' read -r key id; do
    [ -n "$id" ] && [ "$key" != "None" ] && aws s3api abort-multipart-upload --bucket "$S3_BUCKET" --key "$key" --upload-id "$id" >/dev/null
  done
}

# aws filters treat [ ] * ? as wildcards; match them literally.
glob_escape() { printf '%s' "$1" | sed -e 's/\[/[[]/g' -e 's/\*/[*]/g' -e 's/?/[?]/g'; }

s3_size() {
  aws s3api head-object --bucket "$S3_BUCKET" --key "$1" --query ContentLength --output text 2>/dev/null
}

# Sends one folder: the ordinary files in one sync, then the big ones singly.
send_dir() {
  local dir="$1"; shift
  local src="$ROOT/$dir" dest="$PREFIX/$dir"
  local prune=(-name '.*')
  local p
  for p in "$@"; do prune+=(-o -path "$src/$p"); done
  local big=() big_excl=() f rel
  while IFS= read -r -d '' f; do
    big+=("$f")
    rel="${f#"$src"/}"
    big_excl+=(--exclude "$(glob_escape "$rel")")
  done < <(find "$src" \( "${prune[@]}" \) -prune -o -type f -size +"$BIG_GB"G -print0)
  local excl=()
  for p in "$@"; do excl+=(--exclude "$p/*"); done

  guarded aws s3 sync "$src" "s3://$S3_BUCKET/$dest/" --no-progress "${SKIP[@]}" \
    ${excl[@]+"${excl[@]}"} ${big_excl[@]+"${big_excl[@]}"} ${DRY[@]+"${DRY[@]}"}
  local rc=$?
  [ $rc -eq 2 ] && return 2

  local size key need
  for f in ${big[@]+"${big[@]}"}; do
    rel="${f#"$src"/}"
    key="$dest/$rel"
    size=$(stat -f %z "$f")
    [ "$(s3_size "$key")" = "$size" ] && continue
    if [ ${#DRY[@]} -gt 0 ]; then
      echo "(dryrun) big upload: $rel ($((size / 1073741824)) GB)"; continue
    fi
    need=$(( size / 1073741824 + 1 + MIN_FREE_GB ))
    if [ "$(free_gb)" -lt "$need" ]; then
      echo "$(date '+%F %T') Stopping: $rel needs ${need} GB free (it is cached on disk while sent). Free some space and run again; finished files are kept."
      return 2
    fi
    echo "$(date '+%F %T') big file ($((size / 1073741824)) GB): $rel"
    guarded aws s3 cp "$f" "s3://$S3_BUCKET/$key" --no-progress
    case $? in 0) ;; 2) return 2 ;; *) rc=1 ;; esac
  done
  return $rc
}

status=0
for s in "${SOURCES[@]}"; do
  IFS='|' read -r dir skip <<< "$s"
  if [ ${#ONLY[@]} -gt 0 ] && ! printf '%s\n' "${ONLY[@]}" | grep -qxF "$dir"; then continue; fi
  subs=()
  IFS=',' read -ra parts <<< "$skip"
  for p in ${parts[@]+"${parts[@]}"}; do [ -n "$p" ] && subs+=("$p"); done
  echo "$(date '+%F %T') $dir -> s3://$S3_BUCKET/$PREFIX/$dir/"
  send_dir "$dir" ${subs[@]+"${subs[@]}"}
  rc=$?
  [ $rc -eq 2 ] && exit 2
  [ $rc -ne 0 ] && { echo "$(date '+%F %T') $dir finished with errors (exit $rc); run again to retry them."; status=1; }
done

if [ ${#ONLY[@]} -eq 0 ] && [ -d storage/samples ]; then
  echo "$(date '+%F %T') showcase samples -> s3://$S3_BUCKET/samples/"
  guarded aws s3 sync storage/samples "s3://$S3_BUCKET/samples/" --no-progress "${SKIP[@]}" ${DRY[@]+"${DRY[@]}"} || status=1
fi
echo "$(date '+%F %T') done (exit $status)"
exit $status
