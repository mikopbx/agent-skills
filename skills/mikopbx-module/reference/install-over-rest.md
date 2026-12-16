# Installing a Module over REST API v3

Recipe for installing, enabling, disabling and uninstalling a packaged module on a
running PBX without the browser. Verified on MikoPBX 2026.3.40. The ready-made
script is `scripts/install-module.sh` (path relative to this skill's directory).

## Quick use

```bash
# module.json must be at the zip root
cd ModuleBlackList && zip -r ../ModuleBlackList.zip . -x '.*' && cd ..

PBX_URL=https://pbx.example.com PBX_LOGIN=admin PBX_PASSWORD=... \
  scripts/install-module.sh ModuleBlackList.zip            # upload, install, enable
PBX_URL=... PBX_PASSWORD=... \
  scripts/install-module.sh ModuleBlackList.zip --cycle    # + disable + uninstall
```

`PBX_INSECURE=1` adds `curl -k` (self-signed certificate). The script exits non-zero
and prints `errorMessages` when any step fails. Never hard-code the password; take
it from the environment.

## The sequence (curl)

```bash
API=$PBX_URL/pbxcore/api/v3

# 1. JWT (expiresIn 900 s)
TOKEN=$(curl -s -X POST "$API/auth:login" --data-urlencode login=admin \
  --data-urlencode "password=$PBX_PASSWORD" -d rememberMe=false | jq -r .data.accessToken)
AUTH="Authorization: Bearer $TOKEN"

# 2. Upload, one Resumable.js chunk. FILE_ID: letters+digits, starts with a letter.
FILE_ID=upload$(date +%s); SIZE=$(wc -c < M.zip | tr -d ' ')
curl -s -H "$AUTH" -X POST "$API/files:upload" \
  -F resumableIdentifier=$FILE_ID -F resumableFilename=M.zip \
  -F resumableChunkNumber=1 -F resumableTotalChunks=1 \
  -F resumableChunkSize=$SIZE -F resumableTotalSize=$SIZE -F file=@M.zip
#   -> data.filename = FILE_PATH, data.d_status = MERGING
#   optional: GET $API/files:uploadStatus?resumableIdentifier=$FILE_ID -> UPLOAD_COMPLETE

# 3. Install -> data.operationId
curl -s -H "$AUTH" -X POST "$API/modules:installFromPackage" \
  --data-urlencode "filePath=$FILE_PATH" -d fileId=$FILE_ID

# 4. Poll until data.terminal == true; data.state: running | completed | failed
curl -s -H "$AUTH" "$API/modules/$FILE_ID:getOperationStatus?operationId=$OP"
#   data.moduleUniqueId = real module id, data.errorMessages on failure

# 5. Toggle / remove, each returns operationId, poll the same way
curl -s -H "$AUTH" -X POST "$API/modules/ModuleBlackList:enable"
curl -s -H "$AUTH" -X POST "$API/modules/ModuleBlackList:disable"
curl -s -H "$AUTH" -X POST "$API/modules/ModuleBlackList:uninstall" -d keepSettings=false
```

## Rules

- **Use the Files API upload.** Do not copy the zip into `upload_cache` and create
  `merging_progress` by hand; `files:upload` writes both. `installFromPackage` itself
  waits up to 120 s for the merge.
- **fileId charset.** `files:upload` accepts `[A-Za-z0-9_-]`, but the modules
  resource `{id}` must match `[A-Za-z][A-Za-z0-9]*`. Until `module.json` is read the
  install is polled as `/modules/<fileId>:getOperationStatus`, so a dash gives 404.
- **Status lookup is by `operationId`.** `{id}` only has to be valid: `fileId` before
  the module id is known, the module id afterwards.
- **One operation at a time.** A second command while one runs returns HTTP 409,
  `"Another module operation is still in progress"`, with `data.activeOperation`.
  Wait for `terminal: true` first.
- **`uninstall` needs `keepSettings`** (`true`/`false`). Without it the worker fails
  with `Undefined array key "keepSettings"`.
- `asyncChannelId` is optional (the admin cabinet uses it for nchan progress).
- Re-installing over an installed module upgrades it; an enabled module stays enabled.
- `GET $API/modules:getOperations` lists active and recent operations.

## Do not use

| Endpoint | What happens |
|---|---|
| `/pbxcore/api/modules/core/installFromPackage`, `/core/getInstallationStatus` | Removed. Path matches `/pbxcore/api/modules/{moduleName}/{actionName}` → `Unknown action … PbxExtensionsProcessor` |
| `GET $API/modules:getInstallationStatus` | Reads the legacy installer's progress file → always `PROGRESS_FILE_NOT_FOUND` with the default operations pipeline |
| `GET $API/modules`, `GET $API/modules/{id}` | `Unknown action - getList/getRecord` in 2026.3.40. Check the result via `getOperationStatus` |
