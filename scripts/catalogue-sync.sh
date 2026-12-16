#!/bin/bash
# Re-indexes every dataset folder that is cleared to show, so new uploads to
# the Drive folder appear in the catalogue. Files are read in place through
# Google Drive for desktop; nothing in Drive is changed. Run by hand
# (npm run catalogue:sync) whenever new data is added.
#
# To add a dataset: add one line to SOURCES once its folder is cleared.
# Format: <dataset slug>|<folder under ROOT>|<subfolders to leave out, comma-separated>
# "Dropped leads" is never listed: it is not cleared for the catalogue.
set -u
cd "$(dirname "$0")/.." || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

# Where the files are read from:
#   CATALOGUE_SOURCE=s3     the S3 bucket (hosted; upload first with npm run catalogue:s3:stream)
#   CATALOGUE_DRIVE_ROOT    a Drive folder ID, read with the service account
#   otherwise               ROOT, the Drive folder through Google Drive for desktop
SOURCE="${CATALOGUE_SOURCE:-}"
DRIVE_ROOT="${CATALOGUE_DRIVE_ROOT:-}"
# Default: the Ethara Data Samples folder in this machine's Google Drive for desktop.
drive_default() {
  local d
  for d in "$HOME"/Library/CloudStorage/GoogleDrive-*/"My Drive/Ethara Data Samples"; do
    [ -d "$d" ] && { printf '%s' "$d"; return; }
  done
}
ROOT="${CATALOGUE_ROOT:-$(drive_default)}"
# Admin the index runs are recorded against; default: the most recent active admin.
ADMIN="${CATALOGUE_ADMIN:-}"

SOURCES=(
  "cad-mechanical-parts-and-assemblies|CAD|Interior Design CAD"
  "interior-design-3d-models|Interior Design CAD|"
  "medical-imaging-xray-ct-mri|Medical Imaging|"
  "enterprise-company-operations-data|Company Ops Data|"
  "egocentric-and-robotics-video|Egocentric Video|"
  "call-centre-speech-multilingual|Call-centre Audio|"
)

if [ "$SOURCE" != "s3" ] && [ -z "$DRIVE_ROOT" ] && [ ! -d "$ROOT" ]; then
  echo "$(date '+%F %T') Drive folder not reachable (is Google Drive for desktop running?): $ROOT"
  exit 1
fi

for s in "${SOURCES[@]}"; do
  IFS='|' read -r slug dir skip <<< "$s"
  excl=()
  IFS=',' read -ra parts <<< "$skip"
  for p in ${parts[@]+"${parts[@]}"}; do [ -n "$p" ] && excl+=(--exclude "$p"); done
  if [ "$SOURCE" = "s3" ]; then src=(--s3 "$dir")
  elif [ -n "$DRIVE_ROOT" ]; then src=(--drive "$DRIVE_ROOT" --path "$dir")
  else src=(--dir "$ROOT/$dir"); fi
  echo "$(date '+%F %T') $(npm run -s catalogue:index -- "$slug" "${src[@]}" ${excl[@]+"${excl[@]}"} ${ADMIN:+--admin "$ADMIN"} 2>&1 | head -1)"
done
