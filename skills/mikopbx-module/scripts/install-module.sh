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
#   --cycle    smoke test: upload -> install -> enable -> disable -> uninstall.
#              Refuses if the module is installed or any module operation is
#              running. Uninstalls with keepSettings=true, so it never deletes
#              module settings: settings retained by an earlier uninstall are
#              restored by the install and saved again by the uninstall, and a
#              fresh run leaves Backup/<id>/db behind. It does not lock the PBX:
#              use it on a disposable PBX or with a module id nobody else uses.
#
# Time limits are wall-clock deadlines: 60 s for the upload merge and 300 s
# for each module operation (PBX_MERGE_TIMEOUT / PBX_OP_TIMEOUT override them);
# every request is capped at the remaining budget.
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
MERGE_TIMEOUT=${PBX_MERGE_TIMEOUT:-60} OP_TIMEOUT=${PBX_OP_TIMEOUT:-300}
CURL=(curl -sS --connect-timeout 10 --max-time 60)
AUTH=()
[[ "${PBX_INSECURE:-}" == 1 ]] && CURL+=(-k)

log() { printf '[%s] %s\n' "$(date +%T)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# api <curl args...>: one request; prints the JSON body, dies on a transport
# error, a timeout or a non-JSON answer. API-level errors are left to callers.
# A later --max-time in the arguments overrides the default 60 s.
api() {
  local body
  body=$("${CURL[@]}" ${AUTH[@]+"${AUTH[@]}"} "$@") || die "request failed or timed out: ${*: -1}"
  jq -e . >/dev/null 2>&1 <<<"$body" || die "non-JSON answer from ${*: -1}: ${body:0:200}"
  printf '%s' "$body"
}

# remaining <deadline>: seconds left until a $SECONDS deadline (dies at 0).
remaining() {
  local left=$(( $1 - SECONDS ))
  (( left > 0 )) || return 1
  (( left > 60 )) && left=60
  echo "$left"
}

# probe <path>: classify a Files API GET of an absolute path on the PBX:
# file | dir | missing. Anything else (no access, auth error, unknown
# message) is an error: the caller must not treat it as absence.
probe() {
  local r msg
  r=$(api -G "$API/files/${1#/}") || exit 1
  [[ $(jq -r .result <<<"$r") == true ]] && { echo file; return; }
  msg=$(jq -c .messages <<<"$r")
  # An existing directory makes file_get_contents() fail with "Is a directory".
  if grep -q 'Is a directory' <<<"$msg"; then echo dir
  # "File not found", or "No such file or directory" while PHP's realpath
  # cache still remembers a just-removed directory.
  elif grep -qE 'File not found|No such file or directory' <<<"$msg"; then echo missing
  else die "cannot check $1: ${msg:0:200}"
  fi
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
#    look at the module directory through the Files API. Fail closed: the
#    modules directory must be positively confirmed, any unexpected answer
#    stops the script.
#    (|| exit: errexit does not apply inside $(...) in bash 3.2 on macOS.)
[[ $(probe "$MODULES_DIR") == dir ]] \
  || die "modules directory $MODULES_DIR not confirmed on the PBX; set PBX_MODULES_DIR"
case $(probe "$MODULES_DIR/$MODULE_ID/module.json" || exit 1) in
  file)    STATE=installed ;;
  missing) STATE=absent ;;
  *)       die "unexpected entry at $MODULES_DIR/$MODULE_ID/module.json" ;;
esac
log "$MODULE_ID is $STATE on the PBX"
if [[ $STATE == installed ]]; then
  [[ "$MODE" == --cycle ]] && die "--cycle refuses to run: $MODULE_ID is already installed"
  [[ "$MODE" == --upgrade ]] || die "$MODULE_ID is already installed; pass --upgrade to install over it"
fi
if [[ "$MODE" == --cycle ]]; then
  # Informational: settings kept by an earlier uninstall(keepSettings=true).
  # The install restores them; the cycle's uninstall keeps them.
  case $(probe "$MODULES_DIR/Backup/$MODULE_ID/db" || exit 1) in
    dir)     log "retained settings found in Backup/$MODULE_ID/db: install restores them, the cycle keeps them" ;;
    missing) log "no retained settings for $MODULE_ID" ;;
    *)       die "unexpected entry at $MODULES_DIR/Backup/$MODULE_ID/db" ;;
  esac
  ACTIVE=$(api -G "$API/modules:getOperations")
  [[ $(jq -r .result <<<"$ACTIVE") == true ]] || die "getOperations failed: $(jq -c .messages <<<"$ACTIVE")"
  [[ $(jq -r '.data.active | length' <<<"$ACTIVE") == 0 ]] \
    || die "--cycle refuses to run: a module operation is in progress: $(jq -c '.data.active' <<<"$ACTIVE")"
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

# 4. Wait until the chunks are merged (wall-clock deadline).
DEADLINE=$(( SECONDS + MERGE_TIMEOUT ))
while :; do
  LEFT=$(remaining "$DEADLINE") || die "upload was not merged within $MERGE_TIMEOUT s"
  ST=$(api --max-time "$LEFT" -G "$API/files:uploadStatus" --data-urlencode "resumableIdentifier=$FILE_ID")
  log "uploadStatus: $(jq -c '.data | {d_status, d_status_progress}' <<<"$ST")"
  [[ $(jq -r .result <<<"$ST") == true ]] || die "upload failed: $(jq -c .messages <<<"$ST")"
  [[ $(jq -r '.data.d_status' <<<"$ST") == UPLOAD_COMPLETE ]] && break
  sleep 1
done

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
# require state=completed, within a wall-clock deadline of OP_TIMEOUT.
# Any valid {id} works, the lookup is by operationId.
wait_op() {
  local id=$1 op=$2 st left deadline=$(( SECONDS + OP_TIMEOUT ))
  while :; do
    left=$(remaining "$deadline") || die "operation $op is not finished after $OP_TIMEOUT s"
    st=$(api --max-time "$left" -G "$API/modules/$id:getOperationStatus" --data-urlencode "operationId=$op")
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

# 7. Smoke-test cycle. Reached only when the module was not installed before
#    the run. keepSettings=true: Core copies the module DB to Backup/<id>/db
#    instead of deleting it, so settings that predate the run (restored from
#    an earlier Backup by the install) are never destroyed.
if [[ "$MODE" == --cycle ]]; then
  start_op "$API/modules/$MODULE_ID:disable"
  wait_op "$MODULE_ID" "$OP"
  log "disabled: $MODULE_ID"
  start_op "$API/modules/$MODULE_ID:uninstall" -d keepSettings=true
  wait_op "$MODULE_ID" "$OP"
  log "uninstalled: $MODULE_ID"
fi
