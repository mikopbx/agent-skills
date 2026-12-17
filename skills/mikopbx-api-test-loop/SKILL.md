---
name: mikopbx-api-test-loop
description: Bounded test-fix loop for MikoPBX REST API work in a Docker container - find the container and its web port, call endpoints with curl from inside the container, run the pytest suite, read the PHP and system logs for the failure window, fix the code, lint with php -l, restart, and repeat with hard stop rules (at most 10 iterations, stop when the same error repeats 3 times, never "fix" a test assertion or a security check to make it pass). Use after changing REST endpoints or module API code, when an API test fails, or when asked to make the API tests green.
license: GPL-3.0-or-later
allowed-tools: Bash, Read, Edit, Grep, Glob
---

# MikoPBX REST API test-fix loop

Use together with `api-client` (authenticated requests), `log-analyzer` (log reading),
`api-test-generator` (writing tests) and `endpoint-validator` (static checks of the endpoint).

## Environment

```bash
export MIKOPBX_CONTAINER=mikopbx              # docker ps --format '{{.Names}}'
export MIKOPBX_LOGIN=admin
export MIKOPBX_PASSWORD=...                   # from your environment, never commit it
C=$MIKOPBX_CONTAINER
LOG=/storage/usbdisk1/mikopbx/log             # log root inside the container
```

The web server inside the container listens on the ports from the PBX settings, not necessarily
80/443:

```bash
WEB_PORT=$(docker exec "$C" sqlite3 /cf/conf/mikopbx.db \
  "SELECT value FROM m_PbxSettings WHERE key='WEBPort'")
```

Requests made from inside the container come from `127.0.0.1` and skip authentication, which is
convenient for smoke checks:

```bash
docker exec "$C" curl -s -w '\n%{http_code}\n' "http://127.0.0.1:$WEB_PORT/pbxcore/api/v3/system:ping"
```

For anything that depends on authentication or ACL, call the API from outside with a JWT
(`api-client` handles the token) - otherwise a missing auth check stays invisible.

### curl conventions

- Always set the method explicitly: `-X GET|POST|PUT|PATCH|DELETE`.
- JSON bodies: `-H 'Content-Type: application/json' -d '{...}'`; validate the JSON before sending.
- Capture the status code: `-w '\n%{http_code}\n'`; add `-v` only while debugging headers.
- Test both the success path and the error paths (missing required field, wrong type, unknown
  id, no permission) and check the response structure, not just the code.
- POST creates with defaults, PUT replaces, PATCH changes only the given fields - see
  `endpoint-validator` for the expected semantics.

## The loop

```
iteration = 0; seen = {}
LOOP:
  iteration += 1
  if iteration > 10: STOP - report what is still failing

  1. Health    container running, REST answers system:ping, API workers present
               (docker exec "$C" ps | grep '[W]orkerApiCommands')
  2. Mark      note the time (date '+%Y-%m-%d %H:%M:%S') to cut the logs later
  3. Run       the failing curl call or the test subset:
               python3 -m pytest -v --tb=short -k "<endpoint>" tests/api/...
  4. Read      if all green -> exit with the success report
               else collect failures: test name, assertion, response body
  5. Logs      only the window since the mark:
               docker exec "$C" tail -n 300 $LOG/system/messages | grep -iE 'error|exception|fatal'
               docker exec "$C" tail -n 100 $LOG/php/php-error.log
  6. Classify  PHP fatal/parse  >  DB constraint  >  API validation  >  warnings/notices
  7. Repeat?   signature = first error line without timestamps/PIDs/ids
               seen[signature] += 1
               if seen[signature] == 3: STOP - ask the user (template below)
  8. Fix       root cause in the code under test, smallest change
  9. Lint      php -l on every changed PHP file - never restart with a syntax error
               (inside the container: docker exec "$C" php -l /path/in/container.php)
 10. Restart   if backend PHP changed: restart the PHP workers or the container,
               then wait until system:ping answers again (poll, do not sleep blindly)
```

Run the pytest suite with `python3 -m pytest`, not a bare `pytest` - in many environments only
`python3` is guaranteed to exist and the module form uses the right interpreter.

### What not to fix

- Test assertions - unless the test is demonstrably wrong (contradicts the OpenAPI schema or the
  issue). Say so explicitly in the report when you change a test.
- Expected error handling: a test that expects `422` and gets `422` is passing.
- Security checks: ACL, authentication, input validation, rate limits. Making a test pass by
  weakening them is a defect, not a fix.
- Code outside the task's scope: report it instead.

### Typical failures

| Log / response | Usually means |
|----------------|---------------|
| `PHP Fatal error: Uncaught Error: Call to undefined method` | wrong class/method, missing `use`, stale autoload |
| `PHP Parse error: syntax error` | broken edit - `php -l` was skipped |
| `UNIQUE constraint failed: <table>.<column>` | duplicate test data or missing uniqueness check |
| `FOREIGN KEY constraint failed` | referenced record missing - fixture order or code bug |
| `no such column: ...` | model and database schema out of sync - migration missing |
| `Validation failed: <field> is required` on PATCH | required-field check applied to PATCH |
| worker restarts / `Process terminated` in `system/messages` | crash in the worker - read the PHP log for the trace |

### Stuck template (same error 3 times)

```
ITERATION STUCK - input needed
Error: <signature>
Iterations: <n>, attempts on this error: 3
Tried:
1. <fix 1> -> <result>
2. <fix 2> -> <result>
3. <fix 3> -> <result>
Options: alternative approach / skip this test / stop with a diagnosis / manual intervention
```

## Iteration report

After every iteration, briefly:

```
Iteration <n>/10
Command:  python3 -m pytest -v -k "<filter>"   (or the curl call)
Result:   <passed>/<total>, failing: <names>
Cause:    <log line or response that explains it>
Fix:      <file:line - what changed>   php -l: OK
Restart:  yes/no, ping OK
Next:     <what the next iteration checks>
```

## Final report

```
=== REST API TEST REPORT ===
Container: <name>    Web port: <port>    Date: <date>
Result: PASSED | FAILED (stopped: iteration limit | repeated error | out of scope)

Endpoints tested: <METHOD path> ... (pass/fail each)
Issues found:     <description, file:line>
Fixes applied:    <file:line - change>  (tests changed: <none | which and why>)
Still failing:    <list with the last error>
Reproduce:        <curl commands / pytest command>
```

Do not include tokens or passwords in reports or commits.
