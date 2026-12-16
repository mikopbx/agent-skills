---
name: mikopbx-quality-gate
description: Pre-commit quality gate for MikoPBX Core and module work done by AI agents - a diff review checklist tuned for LLM-generated code (reimplemented helpers, hallucinated defaults, leftover TODOs, broken patterns, security), plus ready-to-install hooks that block `git commit` until the review was done and the translation catalogs are consistent, and a read deny-list that keeps generated and vendored files out of the agent's context. Use before committing, when asked to review a diff, or when setting up agent hooks in a MikoPBX checkout.
license: GPL-3.0-or-later
allowed-tools: Bash, Read, Grep, Glob
---

# MikoPBX Quality Gate

Three parts, usable separately:

1. **Review checklist** (below) - works in any agent. Run it on your own diff before every commit,
   or hand it to a reviewer sub-agent.
2. **Commit hooks** (`hooks/`) - for Claude Code. They block `git commit` until the review was
   done and the translation catalogs pass `translations/scripts/check-catalogs.js`.
   `scripts/git-pre-commit.sh` gives the same checks as a plain git hook for every other agent.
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

### Claude Code

Install this skill and `translations` into the project (`.claude/skills/`), then merge
`reference/claude-code-settings.example.json` into `.claude/settings.json`. The hooks are:

| Hook | Event | What it does |
|------|-------|--------------|
| `hooks/pre-commit-gate.js` | `PreToolUse` on `Bash` | On `git commit`: runs the catalog check on staged `Messages` files and blocks on errors; then blocks until the review flag exists. |
| `hooks/post-commit-cleanup.js` | `PostToolUse` on `Bash` | Deletes the flags only after a commit actually created a new `HEAD`. |

Flow inside the agent: commit is blocked → agent reviews the diff with the checklist above (or a
sub-agent) → fixes criticals → writes `.claude/.review-pass` → retries the commit → after a
successful commit the flag is removed, so the next commit needs a new review.

The review flag is a speed bump, not enforcement: the agent writes it itself. The catalog check
is deterministic. If a catalog problem is intentional (for example a module that deliberately
ships a partial translation), write `.claude/.translations-pass` to skip the catalog check once.

Add the flags to `.gitignore`:

```gitignore
.claude/.review-pass
.claude/.translations-pass
.claude/.gate-head
```

Environment variables:
- `QUALITY_GATE_FLAG_DIR` - where flags live (default `$CLAUDE_PROJECT_DIR/.claude`);
- `QUALITY_GATE_CATALOG_CHECK` - path to `check-catalogs.js` if `translations` is not installed
  next to this skill;
- `QUALITY_GATE_SKIP_REVIEW=1` - keep only the deterministic catalog check.

### Any agent (Codex, Gemini CLI, Cursor, ...) or humans

`scripts/git-pre-commit.sh` runs `php -l` on staged PHP files and the catalog check. Install it as
a git hook in the checkout:

```bash
ln -sf "$(pwd)/.agents/skills/mikopbx-quality-gate/scripts/git-pre-commit.sh" .git/hooks/pre-commit
```

(adjust the path to wherever the skills are installed). Git hooks cannot force a review; ask the
agent in `AGENTS.md` to run the checklist above before committing.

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
