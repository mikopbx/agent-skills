---
name: mikopbx-playwright
description: Sets up and uses the Playwright test MCP server (playwright-test, headless Chromium) to check the MikoPBX admin interface from an AI agent - an isolated Playwright workspace with a seed test that opens an authenticated page, MCP configs for Claude Code and Codex, and a testing method for Fomantic UI forms, DataTables and AJAX/REST calls. Use when verifying admin UI or module pages after a change, reproducing a front-end bug, or turning an interactive check into a committed Playwright spec.
license: GPL-3.0-or-later
allowed-tools: Bash, Read, Write, Edit
---

# MikoPBX UI checks with Playwright MCP

Files in `assets/` (relative to this skill):

| File | Purpose |
|------|---------|
| `package.json`, `tsconfig.json` | isolated Playwright workspace (`@playwright/test` only) |
| `playwright.config.ts` | headless Chromium, base URL from `MIKOPBX_BASE_URL`, self-signed TLS accepted |
| `tests/seed.spec.ts` | seed test: opens a protected admin page, logs in from the environment when the login form appears, and fails unless the admin layout is shown |
| `mcp.example.json` | MCP server entry for Claude Code (`.mcp.json`) |

## Setup (once per checkout)

```bash
# 1. Copy the workspace into the checkout (any directory name; keep it out of git)
cp -r <skill-dir>/assets .agent-playwright
echo ".agent-playwright/" >> .git/info/exclude

# 2. Install Playwright and Chromium
cd .agent-playwright && npm install && npx playwright install chromium && cd ..

# 3. Check that the seed test reaches the PBX
MIKOPBX_BASE_URL=https://127.0.0.1:8443 npx --prefix .agent-playwright playwright test -c .agent-playwright
```

### Register the MCP server

**Claude Code** - merge `assets/mcp.example.json` into `.mcp.json` in the checkout root, restart
the session and approve the `playwright-test` server.

**Codex** - add to `~/.codex/config.toml` (paths are relative to the directory Codex is started in):

```toml
[mcp_servers.playwright-test]
command = "./.agent-playwright/node_modules/.bin/playwright"
args = ["run-test-mcp-server", "-c", "./.agent-playwright", "--headless"]
```

Other agents: any MCP client can start the same command over stdio.

Pass `MIKOPBX_BASE_URL`, `MIKOPBX_LOGIN` and `MIKOPBX_PASSWORD` through the environment the agent
is started from (or the `env` block of the MCP entry in a local, uncommitted config). Never write
the password into a spec, config or commit.

### Authentication

MikoPBX skips authentication only for requests whose source address is `127.0.0.1`
(`SecurityPlugin::isLocalHostRequest`, REST `AuthenticationMiddleware`). That is the case when the
browser runs **inside** the container or on a PBX host. Through a Docker port mapping
(`-p 8443:443`) or from another machine the request arrives from the Docker gateway or the LAN, so
the login form appears and the seed test logs in with `MIKOPBX_LOGIN` / `MIKOPBX_PASSWORD`.

The seed test fails instead of handing the MCP a login page:
- the login form appears and `MIKOPBX_LOGIN` / `MIKOPBX_PASSWORD` are not set;
- the login does not lead to the admin layout (wrong password, blocked account) within 20 s.
Success means `#top-menu-search` from the main admin layout is visible and the URL is no longer
under `/admin-cabinet/session/`.

Do not rely on the bypass when you test ACL, roles or anything that depends on the logged-in user:
log in explicitly as that user.

## How to run a check

1. **Restate the goal** as observable results: "after Save the record appears in the table",
   "page 2 request carries `offset=`", "validation message is translated".
2. **Plan** atomic steps; one scenario per behaviour.
3. **Drive the page** through the MCP tools (navigate, click, fill, wait, snapshot, network log).
   - Selectors: `id` / `name` first (MikoPBX forms use stable ids), then `data-*`, then stable CSS.
     Avoid generated Fomantic classes and text that changes with the interface language.
   - Wait for state, not time: element visible/enabled, request finished, `.ui.form` no longer
     has `loading`. No fixed sleeps.
4. **Verify** every expected result; capture a screenshot at the decisive step and the console
   log on failure.
5. **Report** (format below). If a check cannot be automated, say why and leave it to a human.
6. **Keep it**: when the check is worth repeating, save it as a spec next to the module or in
   the project's e2e folder - not in the scratch workspace.

### MikoPBX specifics

- Fomantic UI: dropdowns are `div.ui.dropdown` - click the dropdown, then the `.item`; checkboxes
  are `div.ui.checkbox` - click the wrapper, not the hidden `<input>`.
- Forms validate on blur and on submit; errors appear in `.ui.error.message` and on the `.field`.
  Saving is an AJAX call - wait for the save request to finish and the form to leave the
  `loading` state, not for navigation.
- Lists use DataTables with server-side paging: paging, search (debounced ~500 ms) and sorting
  send REST requests with `offset`, `search`, `order`. Check them through the network log.
- Admin-interface REST calls carry `Authorization: Bearer <jwt>` after login.
- Settings changes may be applied by background workers; poll the UI or REST for the result
  instead of asserting immediately.
- Translations are cached in Redis; after editing `Messages/` clear the cache (see the
  `translations` skill) before checking texts.
- Real-time widgets use WebSocket/EventSource; wait for the rendered value, not for the socket.

### Report format

```markdown
## UI check: <target page / feature>
- Base URL: <MIKOPBX_BASE_URL, no credentials>
- Overall: PASSED | FAILED | PARTIAL

| # | Check | Result | Evidence |
|---|-------|--------|----------|
| 1 | Save adds a row to the list | PASSED | screenshot-1.png |
| 2 | Page 2 request has `offset=` | FAILED | request log excerpt |

### Failures
<steps to reproduce, expected vs actual, console errors>

### Not automated
<check> - <reason>, left for manual testing
```

## Troubleshooting

- `run-test-mcp-server` missing: the workspace has an old `@playwright/test`; reinstall from
  `package.json`.
- Certificate errors: keep `ignoreHTTPSErrors: true`, or use the `http://` URL inside a dev network.
- Seed test stays on the login page: wrong credentials, or the account is blocked by fail2ban
  after several failed logins - check `log-analyzer` before retrying.
