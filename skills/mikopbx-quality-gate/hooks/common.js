'use strict';

/**
 * Shared helpers for the Claude Code quality-gate hooks.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// `git commit`, also with global options in between: `git -C dir commit`, `git -c k=v commit`.
const GIT_COMMIT_RE = /\bgit\b(?:\s+(?:-[Cc]\s+\S+|--[\w-]+(?:=\S+)?))*\s+commit\b/;

function readHookInput() {
    try {
        return JSON.parse(fs.readFileSync(0, 'utf-8'));
    } catch (e) {
        return null;
    }
}

/** Returns the Bash command if this hook call is a `git commit`, otherwise null. */
function gitCommitCommand(input) {
    if (!input || input.tool_name !== 'Bash') return null;
    const command = String((input.tool_input && input.tool_input.command) || '').trim();
    return GIT_COMMIT_RE.test(command) ? command : null;
}

function projectDir(input) {
    return process.env.CLAUDE_PROJECT_DIR || (input && input.cwd) || process.cwd();
}

function workDir(input) {
    return (input && input.cwd) || projectDir(input);
}

function flagDir(input) {
    return process.env.QUALITY_GATE_FLAG_DIR || path.join(projectDir(input), '.claude');
}

function flagPath(input, name) {
    return path.join(flagDir(input), name);
}

function git(cwd, args) {
    try {
        return execFileSync('git', args, { cwd, encoding: 'utf-8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch (e) {
        return '';
    }
}

module.exports = { GIT_COMMIT_RE, readHookInput, gitCommitCommand, projectDir, workDir, flagDir, flagPath, git };
