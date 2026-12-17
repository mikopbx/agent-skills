'use strict';

/**
 * Shared helpers for the Claude Code quality-gate hooks.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// Loose detector: `git`, optional global options, then `commit`.
const LOOKS_LIKE_COMMIT_RE = /\bgit(?:\s+-\S+(?:\s+[^\s-]\S*)?)*\s+commit\b/;
// Wrappers that can hide a real commit from the parser.
const HIDDEN_EXEC_RE = /\b(?:bash|sh|zsh)\s+-\w*c\b|\beval\b|\bxargs\b|\bexec\b|\$\(|`|\(/;

function readHookInput() {
    try {
        return JSON.parse(fs.readFileSync(0, 'utf-8'));
    } catch (e) {
        return null;
    }
}

/**
 * Minimal shell tokenizer: words with '...' / "..." / backslash quoting, and the separators
 * ; && || | & ( ) and newline as separate tokens. Returns null on unbalanced quotes.
 */
function tokenize(command) {
    const tokens = [];
    let cur = null;
    let i = 0;
    const push = () => { if (cur !== null) { tokens.push(cur); cur = null; } };
    while (i < command.length) {
        const c = command[i];
        if (c === "'" || c === '"') {
            const end = command.indexOf(c, i + 1);
            if (end === -1) return null;
            cur = (cur || '') + command.slice(i + 1, end);
            i = end + 1;
        } else if (c === '\\' && i + 1 < command.length) {
            cur = (cur || '') + command[i + 1];
            i += 2;
        } else if (c === '\n' || c === ';' || c === '(' || c === ')') {
            push(); tokens.push({ sep: c }); i++;
        } else if (c === '&' || c === '|') {
            push();
            const two = command.slice(i, i + 2);
            if (two === '&&' || two === '||') { tokens.push({ sep: two }); i += 2; } else { tokens.push({ sep: c }); i++; }
        } else if (/\s/.test(c)) {
            push(); i++;
        } else {
            cur = (cur || '') + c;
            i++;
        }
    }
    push();
    return tokens;
}

const COMMIT_VALUE_OPTS = new Set(['-m', '-F', '-C', '-c', '-t', '--message', '--file', '--author', '--date',
    '--reuse-message', '--reedit-message', '--fixup', '--squash', '--template', '--cleanup', '--trailer',
    '-S', '--gpg-sign', '--pathspec-from-file']);

/**
 * Analyses a Bash command for `git commit`.
 * Returns null when there is no commit, otherwise
 *   { unsupported: '<reason>' }  - a form the hook cannot analyse safely, or
 *   { dir, implicitPaths, noVerify, env } - dir = directory git runs in, env = VAR=value prefixes,
 *     implicitPaths = the commit takes files beyond the current index (-a, -i, -o, pathspec, -p),
 *     noVerify = native hooks are skipped (-n / --no-verify).
 */
function analyseCommit(command, cwd) {
    if (!LOOKS_LIKE_COMMIT_RE.test(command)) return null;
    const tokens = tokenize(command);
    if (!tokens) return { unsupported: 'unbalanced quotes in the command' };

    // split into simple commands
    const segments = [[]];
    for (const t of tokens) {
        if (typeof t === 'object') segments.push([]); else segments[segments.length - 1].push(t);
    }

    const commits = [];
    let changedDirBefore = false;
    for (const seg of segments) {
        let words = seg.slice();
        const env = {};
        while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) { // VAR=value prefix
            const w = words.shift();
            const eq = w.indexOf('=');
            env[w.slice(0, eq)] = w.slice(eq + 1);
        }
        if (!words.length) continue;
        if (['cd', 'pushd', 'popd'].includes(words[0])) { changedDirBefore = true; continue; }
        if (words[0] !== 'git') continue;

        let dir = cwd;
        let i = 1;
        let reason = null;
        while (i < words.length && words[i].startsWith('-')) {
            const w = words[i];
            if (w === '-C') {
                const v = words[i + 1];
                if (v === undefined || /[$`*?~]/.test(v)) { reason = '`git -C` with a dynamic path'; break; }
                dir = path.resolve(dir, v);
                i += 2;
            } else if (w === '-c') {
                i += 2;
            } else if (w.startsWith('--git-dir') || w.startsWith('--work-tree') || w === '--bare') {
                reason = '`--git-dir` / `--work-tree`';
                break;
            } else {
                i += 1;
            }
        }
        if (reason) { commits.push({ unsupported: reason }); continue; }
        if (words[i] !== 'commit') continue;
        if (changedDirBefore) { commits.push({ unsupported: '`cd` before `git commit` in the same command' }); continue; }

        let implicitPaths = false;
        let noVerify = false;
        for (let j = i + 1; j < words.length; j++) {
            const w = words[j];
            if (w === '--') { if (j + 1 < words.length) implicitPaths = true; break; }
            if (w.startsWith('--')) {
                const name = w.split('=')[0];
                if (['--all', '--include', '--only', '--patch', '--interactive', '--pathspec-from-file'].includes(name)) implicitPaths = true;
                if (name === '--no-verify') noVerify = true;
                if (!w.includes('=') && COMMIT_VALUE_OPTS.has(name)) j++;
                continue;
            }
            if (w.startsWith('-') && w.length > 1) {
                const flags = w.slice(1);
                for (let k = 0; k < flags.length; k++) {
                    const f = flags[k];
                    if ('aiop'.includes(f)) implicitPaths = true;
                    if (f === 'n') noVerify = true;
                    if ('mFCctS'.includes(f)) {
                        if (k === flags.length - 1) j++; // value is the next word
                        break; // rest of the word is the value
                    }
                }
                continue;
            }
            implicitPaths = true; // pathspec
        }
        commits.push({ dir, implicitPaths, noVerify, env });
    }

    if (commits.length === 0) {
        if (!HIDDEN_EXEC_RE.test(command)) return null; // e.g. `echo git commit`, a commit message mentioning it
        return { unsupported: '`git commit` inside a form the hook cannot parse (subshell, `bash -c`, alias, ...)' };
    }
    if (commits.length > 1) return { unsupported: 'more than one `git commit` in one command' };
    return commits[0];
}

function git(cwd, args) {
    try {
        return execFileSync('git', args, { cwd, encoding: 'utf-8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch (e) {
        return '';
    }
}

/** Repository facts for the directory a commit runs in, or null if it is not a Git work tree. */
function repoInfo(dir) {
    if (!fs.existsSync(dir)) return null;
    const root = git(dir, ['rev-parse', '--show-toplevel']);
    if (!root) return null;
    const gitPath = p => {
        const rel = git(root, ['rev-parse', '--git-path', p]);
        return rel ? path.resolve(root, rel) : null;
    };
    return {
        root,
        flagDir: gitPath('quality-gate'), // per work tree, inside .git - never committed
        hooksDir: (() => {
            const custom = git(root, ['config', '--get', 'core.hooksPath']);
            return custom ? path.resolve(root, custom) : gitPath('hooks');
        })(),
    };
}

module.exports = { readHookInput, tokenize, analyseCommit, git, repoInfo };
