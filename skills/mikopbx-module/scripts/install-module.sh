#!/usr/bin/env bash
# Install a MikoPBX module from a zip over REST API v3 and enable it.
# Verified on MikoPBX 2026.3.40. Requires bash, curl, jq and unzip.
#
# Usage:
#   PBX_URL=https://pbx.example.com PBX_LOGIN=admin PBX_PASSWORD=... \
#     ./install-module.sh <module.zip> [--upgrade | --cycle]
#
#   (default)  upload -> install -> enable. Refuses if the module is already
#              installed on the PBX.
#   --upgrade  allow installing over an installed module (upgrade). The
#              module keeps its settings; an enabled module stays enabled.
#   --cycle    smoke test: upload -> install -> enable -> disable -> uninstall
#              with keepSettings=false, which DELETES the module's tables.
#              Refuses unless the module is absent before the run. Use it on
#              a disposable PBX or with a module id nobody else uses.
#
# Authentication: PBX_LOGIN/PBX_PASSWORD (JWT via auth:login) or
# PBX_API_KEY (an API key from the admin cabinet, sent as Bearer).
# PBX_INSECURE=1 adds curl -k for a self-signed certificate.
# PBX_MODULES_DIR overrides the modules directory used for the "already
# installed" check (default /storage/usbdisk1/mikopbx/custom_modules).
# The zip must have module.json at its root:  cd ModuleX && zip -r ../ModuleX.zip . -x '.*'
set -euo pipefail

usage() { echo "usage: $0 <module.zip> [--upgrade | --cycle]" >&2; exit 2; }
ZIP=${1:-}; [[ -n "$ZIP" && -f "$ZIP" ]] || usage
MODE=${2:-}
case "$MODE" in ''|--upgrade|--cycle) ;; *) usage ;; esac
PBX_URL=${PBX_URL:?set PBX_URL, e.g. https://pbx.example.com}
API="$PBX_URL/pbxcore/api/v3"
MODULES_DIR=${PBX_MODULES_DIR:-/storage/usbdisk1/mikopbx/custom_modules}
CURL=(curl -sS --connect-timeout 10 --max-time 60)
AUTH=()
[[ "${PBX_INSECURE:-}" == 1 ]] && CURL+=(-k)

log() { printf '[%s] %s\n' "$(date +%T)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# api <curl args...>: one request; prints the JSON body, dies on a transport
# error, a timeout or a non-JSON answer. API-level errors are left to callers.
api() {
  local body
  body=$("${CURL[@]}" ${AUTH[@]+"${AUTH[@]}"} "$@") || die "request failed or timed out: ${*: -1}"
  jq -e . >/dev/null 2>&1 <<<"$body" || die "non-JSON answer from ${*: -1}: ${body:0:200}"
  printf '%s' "$body"
}

# 0. The module id from the package itself.
MODULE_ID=$(unzip -p "$ZIP" module.json 2>/dev/null | jq -r '.moduleUniqueID // empty') \
  || die "$ZIP has no readable module.json at its root"
[[ "$MODULE_ID" =~ ^[A-Za-z][A-Za-z0-9]*$ ]] || die "bad moduleUniqueID in module.json: '$MODULE_ID'"
log "package: $MODULE_ID"

# 1. Auth.
if [[ -n "${PBX_API_KEY:-}" ]]; then
  TOKEN=$PBX_API_KEY
else
  LOGIN=$(api -X POST "$API/auth:login" \
    --data-urlencode "login=${PBX_LOGIN:-admin}" \
    --data-urlencode "password=${PBX_PASSWORD:?set PBX_PASSWORD or PBX_API_KEY}" \
    -d rememberMe=false)
  TOKEN=$(jq -r '.data.accessToken? // empty' <<<"$LOGIN")
  [[ -n "$TOKEN" ]] || die "login failed: $(jq -c .messages <<<"$LOGIN")"
  # JWT expiresIn is 900 s: enough for one run.
fi
AUTH=(-H "Authorization: Bearer $TOKEN")
log "auth ok"

# 2. Is the module already installed? REST v3 in 2026.3.40 has no working
#    "list installed modules" call (GET /modules answers Unknown action), so
#    read <modules dir>/<id>/module.json through the Files API. Fail closed:
#    if the modules directory itself cannot be confirmed, refuse to go on.
installed_state() {
  local r
  # || exit: errexit does not apply inside $(...) in bash 3.2 (macOS).
  r=$(api -G "$API/files/${MODULES_DIR#/}/$MODULE_ID/module.json") || exit 1
  if [[ $(jq -r .result <<<"$r") == true ]]; then echo installed; return; fi
  jq -e '.messages | tostring | test("authenticated|Access denied")' >/dev/null <<<"$r" \
    && die "not authorized: $(jq -c .messages <<<"$r")"
  # "File not found", or "No such file or directory" when PHP's realpath
  # cache still remembers a just-removed module directory.
  jq -e '.messages | tostring | test("File not found|No such file or directory")' >/dev/null <<<"$r" \
    || die "cannot check $MODULES_DIR/$MODULE_ID: $(jq -c .messages <<<"$r" | head -c 200)"
  # The file is missing. Make sure the directory exists, otherwise the path
  # is wrong (set PBX_MODULES_DIR) and "missing" would mean nothing.
  r=$(api -G "$API/files/${MODULES_DIR#/}") || exit 1
  if jq -e '.messages | tostring | test("File not found|No such file or directory")' >/dev/null <<<"$r"; then
    die "modules directory $MODULES_DIR not found on the PBX; set PBX_MODULES_DIR"
  fi
  echo absent
}
STATE=$(installed_state) || exit 1
log "$MODULE_ID is $STATE on the PBX"
if [[ $STATE == installed ]]; then
  [[ "$MODE" == --cycle ]] && die "--cycle refuses to run: $MODULE_ID is already installed and the cycle would delete its settings"
  [[ "$MODE" == --upgrade ]] || die "$MODULE_ID is already installed; pass --upgrade to install over it"
fi

# 3. Upload the zip through the Files API (Resumable.js protocol), one chunk.
#    The identifier becomes fileId and the upload directory name. Use letters
#    and digits only, starting with a letter: until the package is read, the
#    install operation is polled as /modules/<fileId>:getOperationStatus, and
#    {id} there must match [A-Za-z][A-Za-z0-9]* (a dash gives 404).
FILE_ID="upload$(date +%s)$RANDOM"
SIZE=$(wc -c < "$ZIP" | tr -d ' ')
UPLOAD=$(api --max-time 600 -X POST "$API/files:upload" \
  -F resumableIdentifier="$FILE_ID" \
  -F resumableFilename="$(basename "$ZIP")" \
  -F resumableChunkNumber=1 -F resumableTotalChunks=1 \
  -F resumableChunkSize="$SIZE" -F resumableTotalSize="$SIZE" \
  -F file=@"$ZIP")
[[ $(jq -r .result <<<"$UPLOAD") == true ]] || die "upload: $(jq -c .messages <<<"$UPLOAD")"
FILE_PATH=$(jq -r '.data.filename? // empty' <<<"$UPLOAD")
[[ -n "$FILE_PATH" ]] || die "upload answer has no data.filename"
log "upload: $(jq -c '.data | {upload_id, d_status, filename}' <<<"$UPLOAD")"

# 4. Wait until the chunks are merged.
MERGED=
for _ in $(seq 60); do
  ST=$(api -G "$API/files:uploadStatus" --data-urlencode "resumableIdentifier=$FILE_ID")
  log "uploadStatus: $(jq -c '.data | {d_status, d_status_progress}' <<<"$ST")"
  [[ $(jq -r .result <<<"$ST") == true ]] || die "upload failed: $(jq -c .messages <<<"$ST")"
  if [[ $(jq -r '.data.d_status' <<<"$ST") == UPLOAD_COMPLETE ]]; then MERGED=1; break; fi
  sleep 1
done
[[ -n "$MERGED" ]] || die "upload was not merged within 60 s"

# start_op <url> [curl args...]: POST a module command; sets OP or dies.
# HTTP 409 (result=false) means another module operation is still running.
start_op() {
  local url=$1 r; shift
  r=$(api -X POST "$url" "$@")
  log "POST ${url##*/}: $(jq -c '{result, operationId: .data.operationId, messages}' <<<"$r")"
  [[ $(jq -r .result <<<"$r") == true ]] || die "${url##*/} rejected: $(jq -c .messages <<<"$r")"
  OP=$(jq -r '.data.operationId? // empty' <<<"$r")
  [[ -n "$OP" ]] || die "${url##*/} returned no operationId"
}

# wait_op <id> <operationId>: poll the operations journal until terminal and
# require state=completed. Any valid {id} works, the lookup is by operationId.
wait_op() {
  local id=$1 op=$2 st
  for _ in $(seq 150); do
    st=$(api -G "$API/modules/$id:getOperationStatus" --data-urlencode "operationId=$op")
    [[ $(jq -r .result <<<"$st") == true ]] || die "status request failed: $(jq -c .messages <<<"$st")"
    [[ $(jq -r '.data.operationId? // empty' <<<"$st") == "$op" ]] || die "status answer is not for $op: $(jq -c .data <<<"$st")"
    log "status: $(jq -c '.data | {moduleUniqueId, operation, state, stage, progress, terminal}' <<<"$st")"
    if [[ $(jq -r '.data.terminal' <<<"$st") == true ]]; then
      [[ $(jq -r '.data.state' <<<"$st") == completed ]] || die "$(jq -c '.data | {state, errorMessages}' <<<"$st")"
      DONE_ID=$(jq -r '.data.moduleUniqueId' <<<"$st")
      return 0
    fi
    sleep 2
  done
  die "operation $op is not finished after 300 s"
}

# 5. Install. The status returns the real module id from module.json.
start_op "$API/modules:installFromPackage" \
  --data-urlencode "filePath=$FILE_PATH" --data-urlencode "fileId=$FILE_ID"
wait_op "$FILE_ID" "$OP"
[[ "$DONE_ID" == "$MODULE_ID" ]] || die "installed '$DONE_ID', expected '$MODULE_ID'"
log "installed: $MODULE_ID"

# 6. Enable.
start_op "$API/modules/$MODULE_ID:enable"
wait_op "$MODULE_ID" "$OP"
log "enabled: $MODULE_ID"

# 7. Smoke-test cycle. Reached only when the module was absent before the run,
#    so uninstall with keepSettings=false removes only what this run created.
if [[ "$MODE" == --cycle ]]; then
  start_op "$API/modules/$MODULE_ID:disable"
  wait_op "$MODULE_ID" "$OP"
  log "disabled: $MODULE_ID"
  start_op "$API/modules/$MODULE_ID:uninstall" -d keepSettings=false
  wait_op "$MODULE_ID" "$OP"
  log "uninstalled: $MODULE_ID"
fi
