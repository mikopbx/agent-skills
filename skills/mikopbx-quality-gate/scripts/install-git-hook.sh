#!/usr/bin/env bash
# Installs git-pre-commit.sh as the native pre-commit hook of the current repository.
# - finds the hooks directory through Git (works in linked worktrees, honours core.hooksPath);
# - never overwrites an existing hook: if one exists, it prints the line to add to it.
#
# Usage (from inside the checkout): bash /path/to/mikopbx-quality-gate/scripts/install-git-hook.sh
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HOOK_SCRIPT="$SCRIPT_DIR/git-pre-commit.sh"
REPO_ROOT="$(git rev-parse --show-toplevel)" || { echo "Not inside a Git work tree." >&2; exit 1; }
# Every Git query below runs from the repository root: `git rev-parse --git-path` answers
# relative to the current directory, and a relative core.hooksPath is relative to the root.
cd "$REPO_ROOT"

hooks_dir="$(git config --get core.hooksPath || true)"
if [ -z "$hooks_dir" ]; then
    hooks_dir="$(git rev-parse --git-path hooks)"
fi
case "$hooks_dir" in /*) ;; *) hooks_dir="$REPO_ROOT/$hooks_dir" ;; esac
mkdir -p "$hooks_dir"
hooks_dir="$(cd "$hooks_dir" && pwd -P)"
target="$hooks_dir/pre-commit"

# Ask Git which hook it will actually run and refuse to report success otherwise.
git_hooks_abs="$(cd "$(git rev-parse --git-path hooks)" 2>/dev/null && pwd -P || true)"
custom="$(git config --get core.hooksPath || true)"
if [ -z "$custom" ] && [ "$git_hooks_abs" != "$hooks_dir" ]; then
    echo "Refusing to install: resolved $hooks_dir, but Git uses ${git_hooks_abs:-<unknown>}." >&2
    exit 1
fi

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
if [ ! -x "$target" ]; then
    echo "Installation failed: $target is not executable." >&2
    exit 1
fi
echo "Installed: $target -> $HOOK_SCRIPT"
