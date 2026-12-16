#!/usr/bin/env bash
# Plain git pre-commit hook for MikoPBX Core and module checkouts.
# Works with any agent or by hand: `php -l` on staged PHP files + translation catalog check.
#
# Install:  ln -sf /path/to/skills/mikopbx-quality-gate/scripts/git-pre-commit.sh .git/hooks/pre-commit
# Bypass once (humans only): git commit --no-verify
set -u

SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "$0" 2>/dev/null || echo "$0")")" && pwd)"
REPO_ROOT="$(git rev-parse --show-toplevel)"
CATALOG_CHECK="${QUALITY_GATE_CATALOG_CHECK:-$SCRIPT_DIR/../../translations/scripts/check-catalogs.js}"
status=0

if ! command -v php >/dev/null 2>&1; then
    echo "[pre-commit] php not found, skipping PHP checks" >&2
    exit 0
fi

# 1. Syntax of staged PHP files (the staged version, not the working tree)
while IFS= read -r -d '' file; do
    if ! out="$(git show ":$file" | php -l 2>&1)"; then
        echo "[pre-commit] $file: $(echo "$out" | grep -m1 -i 'error')" >&2
        status=1
    fi
done < <(git diff --cached --name-only --diff-filter=ACMR -z -- '*.php')

# 2. Translation catalogs
if [ -f "$CATALOG_CHECK" ] && command -v node >/dev/null 2>&1; then
    if ! node "$CATALOG_CHECK" --root "$REPO_ROOT" --staged >&2; then
        status=1
    fi
fi

if [ "$status" -ne 0 ]; then
    echo "[pre-commit] Commit blocked. Fix the problems above and commit again." >&2
fi
exit "$status"
