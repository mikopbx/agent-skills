#!/usr/bin/env bash
# Installs git-pre-commit.sh as the native pre-commit hook of the current repository.
# - finds the hooks directory through Git (works in linked worktrees, honours core.hooksPath);
# - never overwrites an existing hook: if one exists, it prints the line to add to it.
#
# Usage (from inside the checkout): bash /path/to/mikopbx-quality-gate/scripts/install-git-hook.sh
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HOOK_SCRIPT="$SCRIPT_DIR/git-pre-commit.sh"
REPO_ROOT="$(git rev-parse --show-toplevel)"

hooks_dir="$(git config --get core.hooksPath || true)"
if [ -n "$hooks_dir" ]; then
    case "$hooks_dir" in /*) ;; *) hooks_dir="$REPO_ROOT/$hooks_dir" ;; esac
else
    hooks_dir="$(git rev-parse --git-path hooks)"
    case "$hooks_dir" in /*) ;; *) hooks_dir="$REPO_ROOT/$hooks_dir" ;; esac
fi
mkdir -p "$hooks_dir"
target="$hooks_dir/pre-commit"

if [ -e "$target" ] || [ -L "$target" ]; then
    if grep -q "mikopbx-quality-gate\|git-pre-commit.sh" "$target" 2>/dev/null; then
        echo "Already installed: $target"
        exit 0
    fi
    echo "A pre-commit hook already exists: $target"
    echo "It was not changed. Add this line to it (before its final exit):"
    echo
    echo "    \"$HOOK_SCRIPT\" || exit 1   # mikopbx-quality-gate"
    exit 1
fi

ln -s "$HOOK_SCRIPT" "$target"
echo "Installed: $target -> $HOOK_SCRIPT"
