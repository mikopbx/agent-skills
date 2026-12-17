#!/usr/bin/env node
/**
 * Validates MikoPBX translation catalogs against the Russian source.
 *
 * Supported layouts (auto-detected):
 *   core    src/Common/Messages/<lang>/<File>.php   (MikoPBX Core)
 *   module  Messages/<lang>.php                      (extension modules)
 *
 * Checks:
 *   - every catalog is a standalone literal array and loads (parse errors, unescaped quotes);
 *   - every language has the same keys as ru (missing / extra keys, missing or orphaned files).
 *
 * Key parity is an error for the core layout. For modules a missing key falls back to the
 * core/English text at runtime, so parity is reported as a warning unless --strict is given.
 *
 * Catalog code is never executed unless the PHP tokenizer proves the file contains nothing but
 * a literal array (see catalog-keys.php). Keys are then read with
 *   php -r 'echo json_encode(array_keys(require $argv[1]));'
 * semantics, so there is no hand-written PHP parser.
 *
 * Usage:
 *   node check-catalogs.js [--root DIR] [--staged] [--strict] [--files a.php,b.php]
 *     --staged   check the Git index (what will be committed), not the working tree;
 *                runs only when staged changes (including deletions) touch catalogs.
 *                Honours GIT_INDEX_FILE, so it is correct inside a native pre-commit hook,
 *                including `git commit -a` and pathspec commits.
 *     --strict   treat key parity problems in module catalogs as errors
 *     --allow-remove-locale en,de
 *                in --staged mode a locale whose catalogs are all deleted (compared with HEAD)
 *                is an error; list the locales you remove on purpose here, or in the
 *                CATALOG_ALLOW_REMOVE_LOCALES environment variable (works through Git hooks:
 *                CATALOG_ALLOW_REMOVE_LOCALES=en git commit ...)
 *     --files    check only the catalog groups of these worktree paths
 *
 * Exit codes: 0 = clean (warnings allowed), 1 = errors found, 3 = usage/environment error.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SOURCE_LANG = 'ru';
const KEYS_SCRIPT = path.join(__dirname, 'catalog-keys.php');
const CORE_REL = 'src/Common/Messages/';
const MODULE_REL = 'Messages/';

function fail(message) {
    console.error(message);
    process.exit(3);
}

function parseArgs(argv) {
    const opts = {
        root: process.cwd(), staged: false, strict: false, files: null,
        allowRemove: new Set((process.env.CATALOG_ALLOW_REMOVE_LOCALES || '').split(',').map(x => x.trim()).filter(Boolean)),
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--root') opts.root = path.resolve(argv[++i] || '.');
        else if (a === '--staged') opts.staged = true;
        else if (a === '--strict') opts.strict = true;
        else if (a === '--files') opts.files = (argv[++i] || '').split(',').filter(Boolean);
        else if (a === '--allow-remove-locale') (argv[++i] || '').split(',').filter(Boolean).forEach(l => opts.allowRemove.add(l.trim()));
        else if (a === '-h' || a === '--help') {
            console.log('Usage: node check-catalogs.js [--root DIR] [--staged] [--strict] [--files a.php,b.php] [--allow-remove-locale en,de]');
            process.exit(0);
        } else fail(`Unknown argument: ${a}`);
    }
    return opts;
}

function git(root, args, extra = {}) {
    return execFileSync('git', args, { cwd: root, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, ...extra });
}

/**
 * Copies every catalog file from the index into a temporary directory so that the rest of the
 * check sees exactly what will be committed (contents, language set, deletions).
 * Returns { dir, touched } or null when no staged change touches catalogs.
 */
function indexSnapshot(root) {
    let changed;
    let listed;
    try {
        changed = git(root, ['diff', '--cached', '--name-only', '-z', '--no-renames']).toString('utf-8').split('\0').filter(Boolean);
        listed = git(root, ['ls-files', '-z', '--cached', '--', CORE_REL, MODULE_REL]).toString('utf-8').split('\0').filter(Boolean);
    } catch (e) {
        fail(`Cannot read the Git index in ${root}: ${e.message}`);
    }
    const isCatalog = f => (f.startsWith(CORE_REL) || f.startsWith(MODULE_REL)) && f.endsWith('.php');
    const touched = changed.filter(isCatalog);
    if (touched.length === 0) return null;

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mikopbx-catalogs-'));
    for (const f of listed.filter(isCatalog)) {
        const target = path.join(dir, f);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, git(root, ['show', `:${f}`]));
    }
    return { dir, touched, previous: headLanguages(root) };
}

/** Locales present in HEAD, per layout: { core: Set, module: Set } (empty before the first commit). */
function headLanguages(root) {
    const result = { core: new Set(), module: new Set() };
    let names = [];
    try {
        names = git(root, ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', CORE_REL, MODULE_REL], { stdio: ['ignore', 'pipe', 'ignore'] })
            .toString('utf-8').split('\0').filter(f => f.endsWith('.php'));
    } catch (e) {
        return result; // no HEAD yet
    }
    for (const f of names) {
        if (f.startsWith(CORE_REL)) {
            const lang = f.slice(CORE_REL.length).split('/')[0];
            if (lang && f.slice(CORE_REL.length).includes('/')) result.core.add(lang);
        } else if (f.startsWith(MODULE_REL) && !f.slice(MODULE_REL.length).includes('/')) {
            result.module.add(path.basename(f, '.php'));
        }
    }
    return result;
}

/** Errors for locales that existed in HEAD and have no catalog left in the index. */
function removedLocales(previous, current, opts) {
    const errors = [];
    for (const lang of [...previous].sort()) {
        if (current.has(lang) || opts.allowRemove.has(lang)) continue;
        errors.push(`[${lang}] locale removed: all its catalogs are deleted in the index. ` +
            `If this is intentional, commit with CATALOG_ALLOW_REMOVE_LOCALES=${lang} (or --allow-remove-locale ${lang}).`);
    }
    return errors;
}

function detectLayout(root) {
    const core = path.join(root, CORE_REL);
    if (fs.existsSync(core)) return { kind: 'core', dir: core, rel: CORE_REL };
    const mod = path.join(root, MODULE_REL);
    if (fs.existsSync(mod)) return { kind: 'module', dir: mod, rel: MODULE_REL };
    return null;
}

function listLanguages(layout) {
    if (layout.kind === 'core') {
        return fs.readdirSync(layout.dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    }
    return fs.readdirSync(layout.dir).filter(f => f.endsWith('.php')).map(f => f.slice(0, -4));
}

function catalogPath(layout, lang, group) {
    return layout.kind === 'core' ? path.join(layout.dir, lang, group) : path.join(layout.dir, `${lang}.php`);
}

/** Reads keys of many files with one PHP process. Returns Map(file -> {keys}|{error}). */
function readKeys(files) {
    if (files.length === 0) return new Map();
    let out;
    try {
        out = execFileSync('php', [KEYS_SCRIPT, ...files], {
            encoding: 'utf-8',
            timeout: 120000,
            maxBuffer: 256 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
    } catch (e) {
        if (e.code === 'ENOENT') fail('php is not available in PATH - the catalog check cannot run');
        fail(`catalog-keys.php failed: ${(e.stderr || e.message || '').toString().trim()}`);
    }
    try {
        return new Map(Object.entries(JSON.parse(out)));
    } catch (e) {
        fail(`catalog-keys.php returned invalid output: ${out.slice(0, 200)}`);
    }
}

function preview(list) {
    const head = list.slice(0, 5).map(k => `'${k}'`).join(', ');
    return list.length > 5 ? `${head}, ... and ${list.length - 5} more` : head;
}

function check(root, opts, touched, previous) {
    const errors = [];
    const warnings = [];
    const layout = detectLayout(root);
    if (!layout) {
        if (previous) {
            errors.push(...removedLocales(previous.core, new Set(), opts), ...removedLocales(previous.module, new Set(), opts));
            if (errors.length) return { errors, warnings, summary: '' };
        }
        if (touched && touched.length) {
            // Every catalog was deleted from the index - nothing left to compare.
            return { errors, warnings, summary: 'all catalogs removed' };
        }
        return { errors, warnings, summary: 'no translation catalogs found' };
    }
    const allLanguages = listLanguages(layout);
    if (previous) errors.push(...removedLocales(previous[layout.kind], new Set(allLanguages), opts));
    const languages = allLanguages.filter(l => l !== SOURCE_LANG).sort();
    const sourceExists = layout.kind === 'core'
        ? fs.existsSync(path.join(layout.dir, SOURCE_LANG))
        : fs.existsSync(path.join(layout.dir, `${SOURCE_LANG}.php`));
    const parityIsError = layout.kind === 'core' || opts.strict;
    const parity = parityIsError ? errors : warnings;

    // Groups to check: core = file basenames, module = the single set of Messages/<lang>.php.
    let groups;
    if (touched) {
        const relevant = touched.filter(f => f.replace(/\\/g, '/').startsWith(layout.rel) && f.endsWith('.php'));
        if (relevant.length === 0) return { errors, warnings, summary: 'no catalogs touched' };
        // a deleted locale directory has no files left to compare - its removal is reported above
        groups = layout.kind === 'core' ? [...new Set(relevant.map(f => path.basename(f)))] : ['*'];
    } else if (layout.kind === 'core') {
        groups = sourceExists ? fs.readdirSync(path.join(layout.dir, SOURCE_LANG)).filter(f => f.endsWith('.php')) : [];
        // also catch groups that exist only in other languages
        for (const lang of languages) {
            for (const f of fs.readdirSync(path.join(layout.dir, lang)).filter(n => n.endsWith('.php'))) {
                if (!groups.includes(f)) groups.push(f);
            }
        }
    } else {
        groups = ['*'];
    }

    const label = (lang, group) => (layout.kind === 'core' ? `${lang}/${group}` : `${lang}.php`);
    const allFiles = [];
    for (const group of groups) {
        for (const lang of [SOURCE_LANG, ...languages]) {
            const f = catalogPath(layout, lang, group);
            if (fs.existsSync(f)) allFiles.push(f);
        }
    }
    const keys = readKeys(allFiles);

    for (const group of groups) {
        const sourceFile = catalogPath(layout, SOURCE_LANG, group);
        if (!fs.existsSync(sourceFile)) {
            const orphans = languages.filter(l => fs.existsSync(catalogPath(layout, l, group)));
            if (orphans.length) {
                errors.push(`[${label(SOURCE_LANG, group)}] source catalog is missing but ${orphans.length} language(s) still have it: ${orphans.slice(0, 8).join(', ')}`);
            }
            continue;
        }
        const source = keys.get(sourceFile);
        if (source.error) {
            errors.push(`[${label(SOURCE_LANG, group)}] ${source.error}`);
            continue;
        }
        const sourceKeys = new Set(source.keys);
        for (const lang of languages) {
            const file = catalogPath(layout, lang, group);
            if (!fs.existsSync(file)) {
                parity.push(`[${label(lang, group)}] file is missing`);
                continue;
            }
            const target = keys.get(file);
            if (target.error) {
                errors.push(`[${label(lang, group)}] ${target.error}`);
                continue;
            }
            const targetKeys = new Set(target.keys);
            const missing = source.keys.filter(k => !targetKeys.has(k));
            const extra = target.keys.filter(k => !sourceKeys.has(k));
            if (missing.length) parity.push(`[${label(lang, group)}] missing ${missing.length} key(s) present in ${SOURCE_LANG}: ${preview(missing)}`);
            if (extra.length) parity.push(`[${label(lang, group)}] ${extra.length} extra key(s) not in ${SOURCE_LANG}: ${preview(extra)}`);
        }
    }
    const what = layout.kind === 'module' ? 'module catalogs' : `${groups.length} catalog file(s)`;
    return { errors, warnings, summary: `${what} consistent across ${languages.length + 1} languages` };
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    let root = opts.root;
    let touched = opts.files;
    let snapshot = null;
    let previous = null;
    if (opts.staged) {
        snapshot = indexSnapshot(opts.root);
        if (!snapshot) return 0; // no catalog changes staged
        root = snapshot.dir;
        touched = snapshot.touched;
        previous = snapshot.previous;
    }
    let result;
    try {
        result = check(root, opts, touched, previous);
    } finally {
        if (snapshot) fs.rmSync(snapshot.dir, { recursive: true, force: true });
    }

    const print = (title, list) => {
        if (!list.length) return;
        console.log(`${title} (${list.length}):`);
        list.forEach((m, i) => console.log(`  ${i + 1}. ${m}`));
    };
    print('Errors', result.errors);
    print('Warnings', result.warnings);
    if (!result.errors.length && !result.warnings.length) console.log(`OK: ${result.summary}${opts.staged ? ' (index)' : ''}.`);
    return result.errors.length ? 1 : 0;
}

process.exit(main());
