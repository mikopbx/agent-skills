#!/usr/bin/env bash
# mikopbx-quality-gate: native git pre-commit hook for MikoPBX Core and module checkouts.
# Works with any agent or by hand. Checks exactly what Git is about to commit (the index,
# including the temporary index of `git commit -a` and pathspec commits):
#   - `php -l` on staged PHP files (lint only, nothing is executed);
#   - translation catalogs via translations/scripts/check-catalogs.js --staged
#     (catalogs that are not literal arrays are rejected, never executed; deleting a whole
#     locale needs CATALOG_ALLOW_REMOVE_LOCALES=<lang>).
# One-commit override for the catalog check: <git dir>/quality-gate/.translations-pass.
# Fails closed: a missing php/node/checker blocks the commit when it would be needed.
#
# Install: see "Any agent" in the mikopbx-quality-gate SKILL.md (scripts/install-git-hook.sh).
# Bypass once (humans only): git commit --no-verify
set -u

SCRIPT_PATH="$0"
if command -v readlink >/dev/null 2>&1; then
    while [ -L "$SCRIPT_PATH" ]; do
        target="$(readlink "$SCRIPT_PATH")"
        case "$target" in /*) SCRIPT_PATH="$target" ;; *) SCRIPT_PATH="$(dirname "$SCRIPT_PATH")/$target" ;; esac
    done
fi
SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
REPO_ROOT="$(git rev-parse --show-toplevel)"
CATALOG_CHECK="${QUALITY_GATE_CATALOG_CHECK:-$SCRIPT_DIR/../../translations/scripts/check-catalogs.js}"
status=0

err() { echo "[pre-commit] $*" >&2; }

staged_php="$(git diff --cached --name-only --diff-filter=ACMR -- '*.php')"
staged_catalogs="$(git diff --cached --name-only --no-renames -- 'src/Common/Messages/*.php' 'Messages/*.php')"

if [ -n "$staged_php" ] && ! command -v php >/dev/null 2>&1; then
    err "php is not in PATH, staged PHP files cannot be checked."
    exit 1
fi

# 1. Syntax of staged PHP files (the staged version, not the working tree)
while IFS= read -r -d '' file; do
    if ! out="$(git show ":$file" | php -l 2>&1)"; then
        err "$file: $(echo "$out" | grep -m1 -i 'error')"
        status=1
    fi
done < <(git diff --cached --name-only --diff-filter=ACMR -z -- '*.php')

# 2. Translation catalogs (also runs for deletions)
# One-commit override shared with the Claude Code hook. The native hook consumes it: it is
# deleted here, so it applies to exactly one commit attempt.
OVERRIDE="$(cd "$REPO_ROOT" && git rev-parse --git-path quality-gate)/.translations-pass"
case "$OVERRIDE" in /*) ;; *) OVERRIDE="$REPO_ROOT/$OVERRIDE" ;; esac
if [ -n "$staged_catalogs" ] && [ -f "$OVERRIDE" ]; then
    err "catalog check skipped once: $OVERRIDE (removed)"
    rm -f "$OVERRIDE"
    staged_catalogs=""
fi
if [ -n "$staged_catalogs" ]; then
    if [ ! -f "$CATALOG_CHECK" ]; then
        err "translation catalogs are staged but $CATALOG_CHECK is missing (install the translations skill or set QUALITY_GATE_CATALOG_CHECK)."
        status=1
    elif ! command -v node >/dev/null 2>&1; then
        err "translation catalogs are staged but node is not in PATH."
        status=1
    elif ! node "$CATALOG_CHECK" --root "$REPO_ROOT" --staged >&2; then
        status=1
    fi
fi

if [ "$status" -ne 0 ]; then
    err "Commit blocked. Fix the problems above and commit again."
fi
exit "$status"
