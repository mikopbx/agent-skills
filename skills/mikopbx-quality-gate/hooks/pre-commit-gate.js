#!/usr/bin/env node
'use strict';

/**
 * Claude Code PreToolUse hook (matcher: Bash). Runs only for `git commit`.
 *
 * 1. Translation catalogs: if staged files touch src/Common/Messages/ or Messages/, runs
 *    translations/scripts/check-catalogs.js --staged and blocks the commit on errors.
 *    Skipped once when <flag dir>/.translations-pass exists.
 * 2. Review: blocks the commit until <flag dir>/.review-pass exists, telling the agent to
 *    review the diff first. Disabled with QUALITY_GATE_SKIP_REVIEW=1.
 *
 * When the commit is allowed, the current HEAD is saved to <flag dir>/.gate-head so that
 * post-commit-cleanup.js can tell whether the commit really happened.
 * Exit code 2 blocks the tool call; stderr is shown to the agent.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { readHookInput, gitCommitCommand, workDir, flagDir, flagPath, git } = require('./common');

const input = readHookInput();
if (!gitCommitCommand(input)) process.exit(0);

const cwd = workDir(input);
const repoRoot = git(cwd, ['rev-parse', '--show-toplevel']) || cwd;

function findCatalogCheck() {
    const candidates = [
        process.env.QUALITY_GATE_CATALOG_CHECK,
        path.resolve(__dirname, '..', '..', 'translations', 'scripts', 'check-catalogs.js'),
    ].filter(Boolean);
    return candidates.find(p => fs.existsSync(p)) || null;
}

// --- 1. Translation catalogs ---------------------------------------------------------------
if (!fs.existsSync(flagPath(input, '.translations-pass'))) {
    const checker = findCatalogCheck();
    if (checker) {
        const res = spawnSync(process.execPath, [checker, '--root', repoRoot, '--staged'], {
            encoding: 'utf-8',
            timeout: 120000,
        });
        if (res.status === 1) {
            console.error(`[Quality Gate] Translation catalogs have errors, commit blocked.

${(res.stdout || '').trim()}

How to fix:
- Missing keys: add them to every language (use the "translations" skill); Russian is the source.
- Parse errors: usually an unescaped single quote - write 'It\\'s', not 'It's'.
- Extra keys: remove them, or add the key to the Russian catalog first if it is legitimate.

If the mismatch is intentional, write the file ${path.join(flagDir(input), '.translations-pass')}
and retry the commit.`);
            process.exit(2);
        }
        // status 0 = clean; 3 or a crash = environment problem, do not block on the checker itself
        if (res.status !== 0 && res.status !== 1) {
            console.error(`[Quality Gate] Catalog check could not run (exit ${res.status}): ${(res.stderr || res.error || '').toString().trim()}`);
        }
    }
}

// --- 2. Review -------------------------------------------------------------------------------
const reviewFlag = flagPath(input, '.review-pass');
if (process.env.QUALITY_GATE_SKIP_REVIEW !== '1' && !fs.existsSync(reviewFlag)) {
    console.error(`[Quality Gate] Review required before committing.

1. Look at what is being committed: \`git diff --cached\` (or \`git diff\` if nothing is staged).
2. Review it with the checklist from the "mikopbx-quality-gate" skill, or hand the diff, the
   changed files and the intent of the change to a reviewer sub-agent with that checklist.
3. Fix every Critical finding.
4. Write the file ${reviewFlag} with the content "reviewed".
5. Retry the commit.

Do not create the flag without actually reviewing the diff.`);
    process.exit(2);
}

// Commit allowed: remember HEAD so the cleanup hook can detect a successful commit.
try {
    fs.mkdirSync(flagDir(input), { recursive: true });
    fs.writeFileSync(flagPath(input, '.gate-head'), `${repoRoot}\n${git(repoRoot, ['rev-parse', 'HEAD'])}\n`);
} catch (e) {
    // not fatal
}
process.exit(0);
