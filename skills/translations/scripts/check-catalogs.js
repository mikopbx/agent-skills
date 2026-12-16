#!/usr/bin/env node
/**
 * Validates MikoPBX translation catalogs against the Russian source.
 *
 * Supported layouts (auto-detected under --root, default: current directory):
 *   core    src/Common/Messages/<lang>/<File>.php   (MikoPBX Core)
 *   module  Messages/<lang>.php                      (extension modules)
 *
 * Checks:
 *   - every catalog loads in PHP (syntax errors, unescaped quotes, non-array return);
 *   - every language has the same keys as ru (missing / extra keys).
 *
 * Key parity is an error for the core layout. For modules a missing key falls back
 * to the core/English text at runtime, so parity is reported as a warning unless
 * --strict is given.
 *
 * Keys are read by PHP itself, not by a hand-written parser:
 *   php -r 'echo json_encode(array_keys(require $argv[1]));' <file>
 * Note: `require` executes the file. Run this only on catalogs you trust
 * (your own working tree), not on unreviewed third-party code.
 *
 * Usage:
 *   node check-catalogs.js [--root DIR] [--staged] [--strict] [--files a.php,b.php]
 *     --staged   check only catalogs touched by `git diff --cached` (pre-commit use)
 *     --strict   treat key parity problems in module catalogs as errors
 *
 * Exit codes: 0 = clean (warnings allowed), 1 = errors found, 3 = usage/environment error.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SOURCE_LANG = 'ru';
const KEYS_SNIPPET = 'echo json_encode(array_keys(require $argv[1]));';

function parseArgs(argv) {
    const opts = { root: process.cwd(), staged: false, strict: false, files: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--root') opts.root = path.resolve(argv[++i] || '.');
        else if (a === '--staged') opts.staged = true;
        else if (a === '--strict') opts.strict = true;
        else if (a === '--files') opts.files = (argv[++i] || '').split(',').filter(Boolean);
        else if (a === '-h' || a === '--help') {
            console.log('Usage: node check-catalogs.js [--root DIR] [--staged] [--strict] [--files a.php,b.php]');
            process.exit(0);
        } else {
            console.error(`Unknown argument: ${a}`);
            process.exit(3);
        }
    }
    return opts;
}

function detectLayout(root) {
    const core = path.join(root, 'src', 'Common', 'Messages');
    if (fs.existsSync(path.join(core, SOURCE_LANG))) return { kind: 'core', dir: core, rel: 'src/Common/Messages/' };
    const mod = path.join(root, 'Messages');
    if (fs.existsSync(path.join(mod, `${SOURCE_LANG}.php`))) return { kind: 'module', dir: mod, rel: 'Messages/' };
    return null;
}

/** Returns { keys: string[] } or { error: string }. */
function readKeys(file) {
    try {
        const out = execFileSync('php', ['-r', KEYS_SNIPPET, file], {
            encoding: 'utf-8',
            timeout: 10000,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const keys = JSON.parse(out);
        if (!Array.isArray(keys)) return { error: 'catalog does not return an array' };
        return { keys: keys.map(String) };
    } catch (e) {
        if (e.code === 'ENOENT') {
            console.error('php is not available in PATH');
            process.exit(3);
        }
        const text = `${e.stdout || ''}${e.stderr || ''}`.split('\n').find(l => /error|warning/i.test(l));
        return { error: (text || e.message).trim().split(file).join(path.basename(file)) };
    }
}

function stagedPaths(root) {
    try {
        return execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
            cwd: root,
            encoding: 'utf-8',
            timeout: 10000,
        }).split('\n').filter(Boolean);
    } catch (e) {
        console.error(`Cannot list staged files: ${e.message}`);
        process.exit(3);
    }
}

function listLanguages(layout) {
    if (layout.kind === 'core') {
        return fs.readdirSync(layout.dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    }
    return fs.readdirSync(layout.dir).filter(f => f.endsWith('.php')).map(f => f.slice(0, -4));
}

function catalogPath(layout, lang, basename) {
    return layout.kind === 'core' ? path.join(layout.dir, lang, basename) : path.join(layout.dir, `${lang}.php`);
}

function preview(list) {
    const head = list.slice(0, 5).map(k => `'${k}'`).join(', ');
    return list.length > 5 ? `${head}, ... and ${list.length - 5} more` : head;
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    const layout = detectLayout(opts.root);
    if (!layout) {
        console.log('No translation catalogs found (src/Common/Messages/ru/ or Messages/ru.php) - nothing to check.');
        return 0;
    }

    // Which catalog groups to check: core = per basename, module = a single group.
    let groups;
    const touched = opts.files || (opts.staged ? stagedPaths(opts.root) : null);
    if (touched) {
        const relevant = touched.filter(f => f.replace(/\\/g, '/').startsWith(layout.rel) && f.endsWith('.php'));
        if (relevant.length === 0) return 0;
        groups = layout.kind === 'core' ? [...new Set(relevant.map(f => path.basename(f)))] : ['*'];
    } else {
        groups = layout.kind === 'core'
            ? fs.readdirSync(path.join(layout.dir, SOURCE_LANG)).filter(f => f.endsWith('.php'))
            : ['*'];
    }

    const languages = listLanguages(layout).filter(l => l !== SOURCE_LANG).sort();
    const parityIsError = layout.kind === 'core' || opts.strict;
    const errors = [];
    const warnings = [];

    for (const group of groups) {
        const label = lang => (layout.kind === 'core' ? `${lang}/${group}` : `${lang}.php`);
        const source = readKeys(catalogPath(layout, SOURCE_LANG, group));
        if (source.error) {
            errors.push(`[${label(SOURCE_LANG)}] ${source.error}`);
            continue;
        }
        const sourceKeys = new Set(source.keys);

        for (const lang of languages) {
            const file = catalogPath(layout, lang, group);
            if (!fs.existsSync(file)) {
                (parityIsError ? errors : warnings).push(`[${label(lang)}] file is missing`);
                continue;
            }
            const target = readKeys(file);
            if (target.error) {
                errors.push(`[${label(lang)}] ${target.error}`);
                continue;
            }
            const targetKeys = new Set(target.keys);
            const missing = source.keys.filter(k => !targetKeys.has(k));
            const extra = target.keys.filter(k => !sourceKeys.has(k));
            const sink = parityIsError ? errors : warnings;
            if (missing.length) sink.push(`[${label(lang)}] missing ${missing.length} key(s) present in ${SOURCE_LANG}: ${preview(missing)}`);
            if (extra.length) sink.push(`[${label(lang)}] ${extra.length} extra key(s) not in ${SOURCE_LANG}: ${preview(extra)}`);
        }
    }

    const print = (title, list) => {
        if (!list.length) return;
        console.log(`${title} (${list.length}):`);
        list.forEach((m, i) => console.log(`  ${i + 1}. ${m}`));
    };
    print('Errors', errors);
    print('Warnings', warnings);
    if (!errors.length && !warnings.length) {
        console.log(`OK: ${groups.length === 1 && groups[0] === '*' ? 'module catalogs' : `${groups.length} catalog file(s)`} consistent across ${languages.length + 1} languages.`);
    }
    return errors.length ? 1 : 0;
}

process.exit(main());
