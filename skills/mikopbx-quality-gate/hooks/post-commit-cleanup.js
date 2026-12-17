#!/usr/bin/env node
'use strict';

/**
 * Claude Code PostToolUse hook (matcher: Bash). Acts only on `git commit`.
 *
 * Removes .review-pass / .translations-pass of the repository the commit ran in, but only when
 * that repository's HEAD really moved, so the next commit needs a new review. A failed commit
 * (hook failure, nothing to commit, conflict) leaves HEAD unchanged and keeps the flags.
 */

const fs = require('fs');
const path = require('path');
const { readHookInput, analyseCommit, git, repoInfo } = require('./common');

const input = readHookInput();
if (!input || input.tool_name !== 'Bash') process.exit(0);
const command = String((input.tool_input && input.tool_input.command) || '');
const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();

const commit = analyseCommit(command, cwd);
if (!commit || commit.unsupported) process.exit(0);
const repo = repoInfo(commit.dir);
if (!repo) process.exit(0);

const flag = name => path.join(repo.flagDir, name);
let headBefore;
try {
    headBefore = fs.readFileSync(flag('.gate-head'), 'utf-8').trim();
} catch (e) {
    process.exit(0); // the gate did not allow a commit here, nothing to clean up
}

const headNow = git(repo.root, ['rev-parse', '--verify', '-q', 'HEAD']);
if (!headNow || headNow === headBefore) process.exit(0);

for (const name of ['.review-pass', '.translations-pass', '.gate-head']) {
    try {
        fs.unlinkSync(flag(name));
    } catch (e) {
        // already gone
    }
}
process.exit(0);
