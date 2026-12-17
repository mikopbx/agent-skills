#!/usr/bin/env node
'use strict';

/**
 * Claude Code PreToolUse hook (matcher: Bash). Acts only on `git commit`.
 *
 * 1. Resolves the repository the commit runs in (`git -C <dir>` is followed). Command forms it
 *    cannot analyse safely (`cd x && git commit`, `bash -c`, several commits, --git-dir) are
 *    blocked with an explanation instead of being guessed.
 * 2. Translation catalogs - fail closed:
 *    - plain commit (the index is what gets committed): if staged changes touch catalogs,
 *      runs translations/scripts/check-catalogs.js --staged; blocks on errors, and also when
 *      the checker, PHP or the checker itself fails.
 *    - `-a`, `-i`, `-o`, `-p` or pathspec commits: the final index exists only inside Git, so
 *      the check must run in the native pre-commit hook (scripts/git-pre-commit.sh). If
 *      catalogs may be committed and that hook is not installed, or `--no-verify` is used,
 *      the commit is blocked.
 *    Override for one commit: create <git dir>/quality-gate/.translations-pass.
 * 3. Review: blocks until <git dir>/quality-gate/.review-pass exists
 *    (QUALITY_GATE_SKIP_REVIEW=1 disables this step).
 *
 * The flags live inside the repository's Git directory, so they are bound to that work tree
 * and are never committed. When the commit is allowed, HEAD is saved for post-commit-cleanup.js.
 * Exit code 2 blocks the tool call; stderr is shown to the agent.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { readHookInput, analyseCommit, git, repoInfo } = require('./common');

const CATALOG_PREFIXES = ['src/Common/Messages/', 'Messages/'];
const isCatalog = f => f.endsWith('.php') && CATALOG_PREFIXES.some(p => f.startsWith(p));

function block(message) {
    console.error(`[Quality Gate] ${message}`);
    process.exit(2);
}

const input = readHookInput();
if (!input || input.tool_name !== 'Bash') process.exit(0);
const command = String((input.tool_input && input.tool_input.command) || '');
const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();

const commit = analyseCommit(command, cwd);
if (!commit) process.exit(0);
if (commit.unsupported) {
    block(`Cannot verify this commit: ${commit.unsupported}.
Run the commit as its own command: \`git commit ...\` from the repository directory, or
\`git -C <repo dir> commit ...\` with a literal path.`);
}

const repo = repoInfo(commit.dir);
if (!repo) process.exit(0); // not a work tree - git itself will refuse

const flag = name => path.join(repo.flagDir, name);

// --- 1. Translation catalogs ------------------------------------------------------------------
function findCatalogCheck() {
    return [
        process.env.QUALITY_GATE_CATALOG_CHECK,
        path.resolve(__dirname, '..', '..', 'translations', 'scripts', 'check-catalogs.js'),
    ].filter(Boolean).find(p => fs.existsSync(p)) || null;
}

function nativeHookInstalled() {
    const hook = path.join(repo.hooksDir, 'pre-commit');
    try {
        return /mikopbx-quality-gate|git-pre-commit\.sh/.test(fs.readFileSync(hook, 'utf-8'));
    } catch (e) {
        return false;
    }
}

const overrideFlag = flag('.translations-pass');
if (!fs.existsSync(overrideFlag)) {
    const lines = args => git(repo.root, args).split('\n').filter(Boolean);
    const staged = lines(['diff', '--cached', '--name-only', '--no-renames']);

    if (commit.implicitPaths) {
        // -a / pathspec: Git builds the final index itself. Catalogs may be included if any
        // staged or modified tracked file is a catalog.
        const candidates = staged.concat(lines(['diff', '--name-only', '--no-renames']));
        if (candidates.some(isCatalog) && (!nativeHookInstalled() || commit.noVerify)) {
            block(`This commit (-a / -i / -o / -p / pathspec) may include translation catalogs, and the
catalog check can see the final index only from Git's native pre-commit hook.
${commit.noVerify ? '--no-verify would skip that hook.' : `The native hook is not installed in ${repo.hooksDir}.`}

Either stage the files (\`git add ...\`) and run a plain \`git commit\`, or install the hook
(see "Any agent" in the mikopbx-quality-gate skill) and commit without --no-verify.
To skip the catalog check for this one commit, create ${overrideFlag}.`);
        }
    } else if (staged.some(isCatalog)) {
        const checker = findCatalogCheck();
        if (!checker) {
            block(`Staged changes touch translation catalogs, but translations/scripts/check-catalogs.js
was not found next to this skill. Install the "translations" skill or set QUALITY_GATE_CATALOG_CHECK.
To skip the catalog check for this one commit, create ${overrideFlag}.`);
        }
        const env = { ...process.env };
        if (commit.env.CATALOG_ALLOW_REMOVE_LOCALES !== undefined) env.CATALOG_ALLOW_REMOVE_LOCALES = commit.env.CATALOG_ALLOW_REMOVE_LOCALES;
        const res = spawnSync(process.execPath, [checker, '--root', repo.root, '--staged'], {
            env,
            encoding: 'utf-8',
            timeout: 120000,
        });
        if (res.status === 1) {
            block(`Translation catalogs in the index have errors, commit blocked.

${(res.stdout || '').trim()}

How to fix:
- Missing keys: add them to every language (use the "translations" skill); Russian is the source.
- "unexpected T_STRING ... unescaped quote": write 'It\\'s', not 'It's'.
- "must be standalone literal arrays": catalogs may contain only literal strings - no
  variables, calls, includes or concatenation. The checker refuses to execute such files.
- Extra keys: remove them, or add the key to the Russian catalog first if it is legitimate.
- "locale removed": deleting every catalog of a language must be explicit:
  \`CATALOG_ALLOW_REMOVE_LOCALES=<lang> git commit ...\`.

If the mismatch is intentional, create ${overrideFlag} and retry the commit.`);
        }
        if (res.status !== 0) {
            const detail = `${res.stderr || ''}${res.error ? res.error.message : ''}`.trim();
            block(`The catalog check could not run (exit ${res.status}${res.signal ? `, ${res.signal}` : ''}): ${detail || 'no output'}
Fix the environment (PHP in PATH, the translations skill installed) and retry.
To skip the catalog check for this one commit, create ${overrideFlag}.`);
        }
    }
}

// --- 2. Review --------------------------------------------------------------------------------
const reviewFlag = flag('.review-pass');
if (process.env.QUALITY_GATE_SKIP_REVIEW !== '1' && !fs.existsSync(reviewFlag)) {
    block(`Review required before committing in ${repo.root}.

1. Look at what is being committed: \`git -C ${repo.root} diff --cached\`
   (for -a / pathspec commits also \`git diff\` or the given paths).
2. Review it with the checklist from the "mikopbx-quality-gate" skill, or hand the diff, the
   changed files and the intent of the change to a reviewer sub-agent with that checklist.
3. Fix every Critical finding.
4. Create the file ${reviewFlag} with the content "reviewed"
   (mkdir -p "${repo.flagDir}" first if needed).
5. Retry the commit.

Do not create the flag without actually reviewing the diff.`);
}

// Commit allowed: remember HEAD so the cleanup hook can detect a successful commit.
try {
    fs.mkdirSync(repo.flagDir, { recursive: true });
    fs.writeFileSync(flag('.gate-head'), `${git(repo.root, ['rev-parse', '--verify', '-q', 'HEAD'])}\n`);
} catch (e) {
    // not fatal: without it the flags simply stay until the next successful commit check
}
process.exit(0);
