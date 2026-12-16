#!/usr/bin/env node
'use strict';

/**
 * Claude Code PostToolUse hook (matcher: Bash). Runs only for `git commit`.
 *
 * Removes .review-pass / .translations-pass after a commit that really created a new HEAD,
 * so the next commit needs a new review. A failed commit (hook failure, nothing to commit,
 * conflict) leaves HEAD unchanged and keeps the flags.
 */

const fs = require('fs');
const { readHookInput, gitCommitCommand, flagPath, git } = require('./common');

const input = readHookInput();
if (!gitCommitCommand(input)) process.exit(0);

const headFile = flagPath(input, '.gate-head');
let repoRoot = '';
let headBefore = '';
try {
    [repoRoot, headBefore] = fs.readFileSync(headFile, 'utf-8').split('\n');
} catch (e) {
    process.exit(0); // the gate did not allow a commit, nothing to clean up
}

const headNow = git(repoRoot, ['rev-parse', 'HEAD']);
if (!headNow || headNow === headBefore) process.exit(0);

for (const name of ['.review-pass', '.translations-pass', '.gate-head']) {
    try {
        fs.unlinkSync(flagPath(input, name));
    } catch (e) {
        // already gone
    }
}
process.exit(0);
