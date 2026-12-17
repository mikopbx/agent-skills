# Installing a Module over REST API v3

Recipe for installing, enabling, disabling and uninstalling a packaged module on a
running PBX without the browser. Verified on MikoPBX 2026.3.40. The ready-made
script is `scripts/install-module.sh` (path relative to this skill's directory).

## Quick use

```bash
# module.json must be at the zip root
cd ModuleBlackList && zip -r ../ModuleBlackList.zip . -x '.*' && cd ..

export PBX_URL=https://pbx.example.com PBX_LOGIN=admin PBX_PASSWORD=...   # or PBX_API_KEY=...
scripts/install-module.sh ModuleBlackList.zip            # install + enable; refuses if installed
scripts/install-module.sh ModuleBlackList.zip --upgrade  # install over an installed module
scripts/install-module.sh ModuleBlackList.zip --cycle    # + disable + uninstall (smoke test)
```

- The script reads the module id from `module.json` in the zip and checks whether
  that module is already installed before it changes anything.
- **`--cycle` uninstalls what it installed, but never deletes settings.** It refuses
  to start if the module is installed or any module operation is in progress, and
  it uninstalls with `keepSettings=true`. Settings kept by an earlier uninstall
  (`Backup/<id>/db`) are restored by the install and saved back by the uninstall; a
  fresh run leaves a new `Backup/<id>/db`. It does not lock the PBX (someone could
  install the same id between the check and the install), so run it on a disposable
  PBX or with a module id nobody else uses there.
- `PBX_INSECURE=1` adds `curl -k` (self-signed certificate). `PBX_MODULES_DIR`
  overrides the modules directory (default `/storage/usbdisk1/mikopbx/custom_modules`).
  The script first requires positive proof that this directory exists; any
  unexpected answer (`No access to the file`, auth errors) stops it.
- Every request has `--connect-timeout 10 --max-time 60` (upload: 600 s). The merge
  (60 s) and each operation (300 s) have wall-clock deadlines, and each poll is capped
  at the remaining budget (`PBX_MERGE_TIMEOUT`, `PBX_OP_TIMEOUT`). Any rejected POST,
  failed status request or non-`completed` terminal state stops the script with
  exit 1 and the PBX's message.
- Never hard-code the password or key; take them from the environment.

## The sequence (one shell session)

Each step takes its input from the previous answer. Start the next module command
only after the previous operation reached `terminal: true` with `state: completed`;
the chain below does that and stops at the first failure.

```bash
API=$PBX_URL/pbxcore/api/v3

# 1. JWT (expiresIn 900 s). An API key can be used as TOKEN instead.
TOKEN=$(curl -s -X POST "$API/auth:login" --data-urlencode login=admin \
  --data-urlencode "password=$PBX_PASSWORD" -d rememberMe=false | jq -r .data.accessToken)
AUTH="Authorization: Bearer $TOKEN"

# 2. Upload, one Resumable.js chunk. FILE_ID: letters+digits, starts with a letter.
FILE_ID=upload$(date +%s); SIZE=$(wc -c < M.zip | tr -d ' ')
UPLOAD=$(curl -s -H "$AUTH" -X POST "$API/files:upload" \
  -F resumableIdentifier=$FILE_ID -F resumableFilename=M.zip \
  -F resumableChunkNumber=1 -F resumableTotalChunks=1 \
  -F resumableChunkSize=$SIZE -F resumableTotalSize=$SIZE -F file=@M.zip)
FILE_PATH=$(jq -r .data.filename <<<"$UPLOAD")     # never build this path yourself
#   optional: GET $API/files:uploadStatus?resumableIdentifier=$FILE_ID -> UPLOAD_COMPLETE

# 3. Helpers and the whole sequence as one && chain: the first rejected
#    command or failed operation stops everything after it.
# start <url> [curl args]: POST a module command; set OP, fail if rejected
start() {
  local r; r=$(curl -s --max-time 60 -H "$AUTH" -X POST "$@") || return 1
  OP=$(jq -r '.data.operationId? // empty' <<<"$r")
  [ -n "$OP" ] || { echo "rejected: $(jq -c .messages <<<"$r")" >&2; return 1; }
}
# wait_op <id>: poll OP until terminal within 300 s; fail unless completed
wait_op() {
  local st end=$((SECONDS + 300))
  while [ $SECONDS -lt $end ]; do
    st=$(curl -s --max-time $((end - SECONDS)) -H "$AUTH" \
      "$API/modules/$1:getOperationStatus?operationId=$OP") || return 1
    [ "$(jq -r .result <<<"$st")" = true ] || { echo "status failed: $st" >&2; return 1; }
    if [ "$(jq -r .data.terminal <<<"$st")" = true ]; then
      jq -c .data <<<"$st"
      [ "$(jq -r .data.state <<<"$st")" = completed ]; return
    fi
    sleep 2
  done
  echo "operation $OP not finished in 300 s" >&2; return 1
}

install_and_toggle() {
  start "$API/modules:installFromPackage" \
    --data-urlencode "filePath=$FILE_PATH" -d fileId=$FILE_ID &&
  wait_op $FILE_ID &&
  start "$API/modules/ModuleBlackList:enable"  && wait_op ModuleBlackList &&
  start "$API/modules/ModuleBlackList:disable" && wait_op ModuleBlackList &&
  # keepSettings=true keeps the module DB in Backup/ModuleBlackList for the next install;
  # keepSettings=false deletes the module's settings.
  start "$API/modules/ModuleBlackList:uninstall" -d keepSettings=true && wait_op ModuleBlackList
}
install_and_toggle || echo "stopped at the first failure, see the message above"
```

## Rules

- **Use the Files API upload.** Do not copy the zip into `upload_cache` and create
  `merging_progress` by hand; `files:upload` writes both. `installFromPackage` itself
  waits up to 120 s for the merge.
- **Take `filePath` and `operationId` from the answers.** The upload directory depends
  on the PBX storage configuration.
- **fileId charset.** `files:upload` accepts `[A-Za-z0-9_-]`, but the modules
  resource `{id}` must match `[A-Za-z][A-Za-z0-9]*`. Until `module.json` is read the
  install is polled as `/modules/<fileId>:getOperationStatus`, so a dash gives 404.
- **Status lookup is by `operationId`.** `{id}` only has to be valid: `fileId` before
  the module id is known, the module id afterwards. `data.moduleUniqueId` is the real id.
- **One operation at a time.** A second command while one runs returns HTTP 409,
  `"Another module operation is still in progress"`, with `data.activeOperation`.
- **`installFromPackage` upgrades silently.** If the module is installed, it is replaced
  (settings kept, an enabled module stays enabled). Check first when that is not intended.
- **Checking whether a module is installed.** REST v3 in 2026.3.40 has no working list
  call. `GET $API/files/storage/usbdisk1/mikopbx/custom_modules/<id>/module.json` returns
  `result: true` when it is installed. A missing file answers `File not found`, or a
  `No such file or directory` error right after an uninstall (PHP realpath cache). An
  existing directory answers an `Is a directory` error: use it to confirm the modules
  directory and `Backup/<id>/db`. Treat any other answer as "unknown", never as absent.
- **`uninstall` needs `keepSettings`** (`true`/`false`). Without it the worker fails
  with `Undefined array key "keepSettings"`. `false` deletes the module DB **and** any
  `Backup/<id>/db` kept earlier; `true` saves the DB to `Backup/<id>/db`, and every later
  install of that id restores it (`PbxExtensionSetupBase::installFiles()`).
- `asyncChannelId` is optional (the admin cabinet uses it for nchan progress).
- `GET $API/modules:getOperations` lists active and recent operations.

## Do not use

| Endpoint | What happens |
|---|---|
| `/pbxcore/api/modules/core/installFromPackage`, `/core/getInstallationStatus` | Removed. Path matches `/pbxcore/api/modules/{moduleName}/{actionName}` → `Unknown action … PbxExtensionsProcessor` |
| `GET $API/modules:getInstallationStatus` | Reads the legacy installer's progress file → always `PROGRESS_FILE_NOT_FOUND` with the default operations pipeline |
| `GET $API/modules`, `GET $API/modules/{id}` | `Unknown action - getList/getRecord` in 2026.3.40. Use `getOperationStatus`, and the Files API check above |
