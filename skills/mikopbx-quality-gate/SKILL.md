---
name: mikopbx-quality-gate
description: Pre-commit quality gate for MikoPBX Core and module work done by AI agents - a diff review checklist tuned for LLM-generated code (reimplemented helpers, hallucinated defaults, leftover TODOs, broken patterns, security), plus ready-to-install hooks that check the translation catalogs and PHP syntax of what is committed and ask for a review before each commit, and a read deny-list that keeps generated and vendored files out of the agent's context. Use before committing, when asked to review a diff, or when setting up agent hooks in a MikoPBX checkout.
license: GPL-3.0-or-later
allowed-tools: Bash, Read, Grep, Glob
---

# MikoPBX Quality Gate

Three parts, usable separately:

1. **Review checklist** (below) - works in any agent. Run it on your own diff before every commit,
   or hand it to a reviewer sub-agent.
2. **Commit hooks** - a native git `pre-commit` hook (`scripts/git-pre-commit.sh`, any agent)
   that checks the translation catalogs and PHP syntax of what is committed, and Claude Code
   hooks (`hooks/`) that also ask for a review before every commit. See the guarantees table in
   section 2: catalogs and lint are deterministic, the review is not enforced.
3. **Read deny-list** (`reference/claude-code-settings.example.json`) - keeps compiled JS,
   vendored code, databases and sound files out of the context window.

Paths below are relative to this skill's directory unless they start with `src/`, `sites/` or
`Messages/` (those are relative to the Core or module checkout).

## 1. Review the diff

### Input

Before reviewing, collect:
- what the change is meant to do (issue, spec, commit message);
- the diff: `git diff --cached` (staged) or `git diff <base>...HEAD`;
- the list of changed files with line ranges.

A reviewer sub-agent sees nothing else - pass all of it in the prompt, and ask for the full report
as the final answer (sub-agent output written to a file is easy to lose).

### Process

1. Read the changed hunks, then only as much surrounding code as each hunk needs.
2. For every new helper, constant, config key or pattern, search for an existing one
   (`rg -n "<name or idea>" src/`). Reimplementation is the most common LLM defect.
3. Compare with how the project already solves the same problem: hooks in
   `src/Modules/Config`, REST actions with the 7-phase save pattern, `PbxExtensionUtils`,
   `Processes::mwExec*`, `SystemMessages`, Fomantic UI form patterns. See the `mikopbx-module` and
   `endpoint-validator` skills for the canonical patterns.
4. Classify findings by real impact (below). Do not concern-troll: dev-only tooling does not
   need protection from its own developer; a missing try/catch on a non-critical path is a
   warning, not a blocker.

### What to look for

**LLM slop - check first**
- Reimplementing a helper, scaffold or utility that already exists.
- Ignoring established conventions (naming, translation prefixes, directory layout, DI services).
- Redundant patterns next to existing ones (a second cache layer, a second config reader).
- Placeholders, `TODO`, stub returns, commented-out code.
- Comments that narrate the edit ("moved to X", "new implementation") instead of explaining code.
- Hallucinated defaults or fallbacks (invented setting names, magic ports, fake API fields).
- Duplicate environment variables or settings instead of reusing existing ones.
- Broken indentation/scoping, invalid JSON/YAML (trailing commas), PHP that fails `php -l`.

**Critical - blocks the commit**
- Secrets or credentials in code, tests, fixtures or logs.
- Missing input validation/sanitization on REST, AGI or form input; missing ACL check.
- Injection: SQL/PHQL built from strings, shell commands built without `escapeshellarg`,
  Asterisk dialplan/AMI strings from user input.
- Path traversal (file names from requests), XSS (unescaped output in Volt/JS), CSRF.
- Logic errors, crashes on the normal path, race conditions between workers, data corruption,
  broken REST/API contracts, infinite loops.
- Deleted safeguards (removed checks, `@` error suppression added, catch-all that swallows).

**Warning - should be fixed**
- Unhandled edge cases, resource leaks (file handles, DB/Redis/AMI connections), no timeouts on
  network calls, logging insufficient to debug a failure.
- Database queries in loops (N+1), unbounded memory growth in workers, blocking I/O in
  Beanstalk/AMI workers, missing indexes for new queries.
- Inconsistent error handling or validation compared with neighbouring code.
- Upgrade path: a model or settings change that breaks existing installations (module: check
  `installDB()` / `createSettingsTableByModelsAnnotations()` in the setup class handle the old schema).
- New UI strings not in `Messages/ru` first; compiled JS (Core `sites/admin-cabinet/assets/js/pbx`, module `public/assets/js`)
  not rebuilt from `assets/js/src` (see `babel-compiler`).

**Suggestion - optional**
- An existing utility that would simplify the code; a test worth adding; docs or config to update.

### Report format

```markdown
# Code Review: <short description>

## Summary
<1-2 sentences: does it work, is it safe, major concerns>

## Critical (N)
### 1. <title>
**File**: `path/to/file.php:45-52`
**Issue**: <what is wrong>
**Impact**: <what breaks, for whom>
**Fix / existing pattern**: <concrete fix, or `other/file.php:30-40` doing it right>

## Warnings (N)
...

## Suggestions (N)
...

## Patterns followed
- <what the change does right, briefly>

## Verdict
<commit / fix criticals first / rework>
```

Keep it specific: exact lines, the existing code to follow, the real impact. Respect the
project's existing choices; flag inconsistencies, do not impose outside "best practices".

## 2. Commit hooks

### What is guaranteed

| Check | Guarantee | Where it runs |
|-------|-----------|---------------|
| Translation catalogs | Deterministic. Checks the Git index - exactly what is committed. Deleted catalogs count: a deleted `ru` catalog other languages still have, a deleted file of one language (Core), and a locale whose catalogs are all deleted compared with `HEAD` are errors; removing a locale on purpose needs `CATALOG_ALLOW_REMOVE_LOCALES=<lang> git commit ...`. Fails closed: if the checker, `node` or `php` is missing or crashes while catalogs are being committed, the commit is blocked. | Claude Code hook for plain `git commit`; native git hook for every commit |
| `php -l` on staged PHP | Deterministic, index content, lint only (nothing is executed). | native git hook |
| Review | **Not enforced.** The agent creates the review flag itself; the hook only makes skipping the review a deliberate act. | Claude Code hook |

### Trusted code boundary

Loading a PHP catalog with `require` executes it. The catalog checker therefore never executes a
file unless the PHP tokenizer (which runs nothing) has proved it is a standalone literal array:
only `<?php`, `declare(strict_types=1);`, comments, `return [...]`/`return array(...)`, literal
strings and numbers, `=>` and `,`. Variables, calls, includes, concatenation, interpolated
strings and heredocs are rejected with an error, without running the file. The file is read
once: the validated bytes themselves are evaluated from memory, never re-opened from disk, so a
file replaced between validation and loading cannot slip through. In `--staged` mode those bytes
come from a private export of the Git index. Core and module catalogs are literal arrays already
(all 416 Core catalogs pass), so this costs nothing.

What still runs: the skill's own scripts, Git, `php -l` (lint), and the repository's other Git
hooks. Install the hooks in checkouts you work on yourself. When you review someone else's
branch, do it in a separate clone without your hooks (or with `core.hooksPath` pointing to an
empty directory), and never point `QUALITY_GATE_CATALOG_CHECK` at a script from the checkout
under review.

### Claude Code

Install this skill and `translations` into the project (`.claude/skills/`), then merge
`reference/claude-code-settings.example.json` into `.claude/settings.json`. The hooks are:

| Hook | Event | What it does |
|------|-------|--------------|
| `hooks/pre-commit-gate.js` | `PreToolUse` on `Bash` | On `git commit`: resolves the repository the commit runs in, runs the catalog check on the index, then blocks until the review flag exists. |
| `hooks/post-commit-cleanup.js` | `PostToolUse` on `Bash` | Deletes that repository's flags only after its `HEAD` actually moved. |

Flags live in the Git directory of the repository being committed:
`$(git rev-parse --git-path quality-gate)/` (usually `.git/quality-gate/`). They are bound to
that work tree, are never committed and need no `.gitignore` entry. The hook prints the exact
path when it blocks.

Flow inside the agent: commit is blocked → agent reviews the diff with the checklist above (or a
sub-agent) → fixes criticals → creates `.review-pass` in the flag directory → retries the commit →
after a successful commit the flag is removed, so the next commit needs a new review.

Command forms:
- `git commit ...` and `git -C <literal path> commit ...` are analysed for the repository they
  actually commit to.
- `git commit -a`, `-i`, `-o`, `-p` or with pathspecs: Git builds the final index itself, so
  the catalog check must run in the native hook (below). If catalogs may be included and the
  native hook is not installed, or `--no-verify` is used, the commit is blocked.
- Forms the hook cannot analyse - `cd dir && git commit`, `bash -c "git commit"`, subshells,
  several commits in one command, `--git-dir`/`--work-tree` - are blocked with a request to run
  a plain `git commit` / `git -C <dir> commit`.

If a catalog problem is intentional (for example a module that deliberately ships a partial
translation), create `.translations-pass` in the flag directory to skip the catalog check for one
commit. Both hooks honour it: the Claude Code hook skips its check, and the native hook skips its
check and deletes the flag (so it covers exactly one commit attempt; if that commit then fails
for another reason, create the flag again). The Claude Code cleanup hook also removes it after a
successful commit.

Environment variables:
- `QUALITY_GATE_CATALOG_CHECK` - path to `check-catalogs.js` if `translations` is not installed
  next to this skill;
- `QUALITY_GATE_SKIP_REVIEW=1` - keep only the deterministic catalog check.

### Any agent (Codex, Gemini CLI, Cursor, ...) or humans

`scripts/git-pre-commit.sh` runs `php -l` on staged PHP files and the catalog check against the
index Git is about to commit (also for `commit -a` and pathspec commits). It fails closed when
`php`, `node` or the checker is missing and the check is needed. Install it from inside the
checkout:

```bash
bash <skills dir>/mikopbx-quality-gate/scripts/install-git-hook.sh
```

The installer finds the hooks directory through Git (linked worktrees, `core.hooksPath`) and never
overwrites an existing `pre-commit` hook - it prints the line to add to it instead. Use it in
Claude Code too: it is what covers `commit -a` and pathspec commits.

Git hooks cannot force a review; ask the agent in `AGENTS.md` to run the checklist above before
committing. `git commit --no-verify` skips native hooks.

## 3. Read deny-list

The `permissions.deny` block in `reference/claude-code-settings.example.json` stops the agent from
reading files that waste context and are never edited by hand in Core:

- `vendor/`, `node_modules/`, `build/`;
- compiled admin JS `sites/admin-cabinet/assets/js/pbx/` and `assets/js/vendor/` - edit
  `assets/js/src/` and rebuild instead;
- `*.min.js`, `*.min.css`;
- `resources/db/`, `resources/sounds-base/`, `resources/rootfs/`;
- test reports (`tests/AdminCabinet/reports/`, `.hypothesis/`).

For a module, deny its compiled JS with `Read(/public/assets/js/*.js)` (a single `*` does not
match `public/assets/js/src/`, so the sources stay readable) and `Read(/vendor/**)`. Other agents have their own ignore mechanisms (`.cursorignore`, `.geminiignore`, ...) -
the same list applies.
