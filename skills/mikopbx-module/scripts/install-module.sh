#!/usr/bin/env bash
# Install a MikoPBX module from a zip over REST API v3 and enable it.
# Verified on MikoPBX 2026.3.40. Requires bash, curl and jq.
#
# Usage:
#   PBX_URL=https://pbx.example.com PBX_LOGIN=admin PBX_PASSWORD=... \
#     ./install-module.sh <module.zip> [--cycle]
#
#   (default)  upload -> install -> enable
#   --cycle    upload -> install -> enable -> disable -> uninstall (smoke test)
#
# PBX_INSECURE=1 adds curl -k for a self-signed certificate.
# The zip must have module.json at its root:  cd ModuleX && zip -r ../ModuleX.zip . -x '.*'
set -euo pipefail

ZIP=${1:?usage: $0 <module.zip> [--cycle]}
MODE=${2:-}
PBX_URL=${PBX_URL:?set PBX_URL, e.g. https://pbx.example.com}
API="$PBX_URL/pbxcore/api/v3"
CURL=(curl -sS)
[[ "${PBX_INSECURE:-}" == 1 ]] && CURL+=(-k)

log() { printf '[%s] %s\n' "$(date +%T)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# 1. JWT access token (expiresIn 900 s, enough for one run).
LOGIN=$("${CURL[@]}" -X POST "$API/auth:login" \
  --data-urlencode "login=${PBX_LOGIN:-admin}" \
  --data-urlencode "password=${PBX_PASSWORD:?set PBX_PASSWORD}" \
  -d rememberMe=false)
TOKEN=$(jq -r '.data.accessToken // empty' <<<"$LOGIN")
[[ -n "$TOKEN" ]] || die "login failed: $(jq -c .messages <<<"$LOGIN")"
AUTH=(-H "Authorization: Bearer $TOKEN")
log "login ok"

# 2. Upload the zip through the Files API (Resumable.js protocol), one chunk.
#    The identifier becomes fileId and the upload directory name. Use letters
#    and digits only, starting with a letter: until the package is read, the
#    install operation is polled as /modules/<fileId>:getOperationStatus, and
#    {id} there must match [A-Za-z][A-Za-z0-9]* (a dash gives 404).
FILE_ID="upload$(date +%s)$RANDOM"
SIZE=$(wc -c < "$ZIP" | tr -d ' ')
UPLOAD=$("${CURL[@]}" "${AUTH[@]}" -X POST "$API/files:upload" \
  -F resumableIdentifier="$FILE_ID" \
  -F resumableFilename="$(basename "$ZIP")" \
  -F resumableChunkNumber=1 -F resumableTotalChunks=1 \
  -F resumableChunkSize="$SIZE" -F resumableTotalSize="$SIZE" \
  -F file=@"$ZIP")
[[ $(jq -r .result <<<"$UPLOAD") == true ]] || die "upload: $(jq -c .messages <<<"$UPLOAD")"
FILE_PATH=$(jq -r '.data.filename' <<<"$UPLOAD")
log "upload: $(jq -c '.data | {upload_id, d_status, filename}' <<<"$UPLOAD")"

# 3. Wait until the chunks are merged (d_status UPLOAD_COMPLETE). Optional:
#    installFromPackage waits for it as well (up to 120 s).
for _ in $(seq 60); do
  ST=$("${CURL[@]}" "${AUTH[@]}" -G "$API/files:uploadStatus" \
    --data-urlencode "resumableIdentifier=$FILE_ID")
  log "uploadStatus: $(jq -c '.data | {d_status, d_status_progress}' <<<"$ST")"
  [[ $(jq -r .result <<<"$ST") == true ]] || die "upload status: $(jq -c .messages <<<"$ST")"
  [[ $(jq -r '.data.d_status' <<<"$ST") == UPLOAD_COMPLETE ]] && break
  sleep 1
done

# start_op <url> [curl args...]: POST a module command, print its operationId.
# HTTP 409 means another module operation is still running.
start_op() {
  local url=$1 r; shift
  r=$("${CURL[@]}" "${AUTH[@]}" -X POST "$url" "$@")
  log "POST ${url##*/}: $(jq -c '{result, operationId: .data.operationId, messages}' <<<"$r")"
  [[ $(jq -r .result <<<"$r") == true ]] || die "${url##*/} rejected"
  jq -r '.data.operationId' <<<"$r"
}

# wait_op <id> <operationId>: poll the operations journal until terminal.
# Any valid {id} works, the lookup is by operationId.
wait_op() {
  local id=$1 op=$2 st
  for _ in $(seq 150); do
    st=$("${CURL[@]}" "${AUTH[@]}" -G "$API/modules/$id:getOperationStatus" \
      --data-urlencode "operationId=$op")
    log "status: $(jq -c '.data | {moduleUniqueId, operation, state, stage, progress, terminal}' <<<"$st")"
    if [[ $(jq -r '.data.terminal' <<<"$st") == true ]]; then
      [[ $(jq -r '.data.state' <<<"$st") == completed ]] || die "$(jq -c '.data.errorMessages' <<<"$st")"
      MODULE_ID=$(jq -r '.data.moduleUniqueId' <<<"$st")
      return 0
    fi
    sleep 2
  done
  die "timeout waiting for operation $op"
}

# 4. Install. The real module id comes from module.json; the status returns it.
wait_op "$FILE_ID" "$(start_op "$API/modules:installFromPackage" \
  --data-urlencode "filePath=$FILE_PATH" --data-urlencode "fileId=$FILE_ID")"
log "installed: $MODULE_ID"

# 5. Enable.
wait_op "$MODULE_ID" "$(start_op "$API/modules/$MODULE_ID:enable")"
log "enabled: $MODULE_ID"

# 6. Smoke-test cycle: disable and uninstall. keepSettings is required
#    (false also drops the module tables).
if [[ "$MODE" == --cycle ]]; then
  wait_op "$MODULE_ID" "$(start_op "$API/modules/$MODULE_ID:disable")"
  log "disabled: $MODULE_ID"
  wait_op "$MODULE_ID" "$(start_op "$API/modules/$MODULE_ID:uninstall" -d keepSettings=false)"
  log "uninstalled: $MODULE_ID"
fi
