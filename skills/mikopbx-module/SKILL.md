---
name: mikopbx-module
description: Generates and improves MikoPBX modules. Creates new modules from a natural-language description, adds functionality (REST API, workers, dialplan hooks, admin UI) to existing modules, and audits module code for anti-patterns and security issues. Use when the user wants to create a new MikoPBX module, add a feature to a module, optimize or review a module, or asks how the MikoPBX module system works.
license: GPL-3.0-or-later
allowed-tools: Bash, Read, Write, Edit, Grep, Glob, Agent
---

# MikoPBX Module Generator & Optimizer

Creating, extending and optimizing modules for MikoPBX 2025.1.1+.

Paths in this skill are either relative to the MikoPBX Core checkout root (for
example `src/Modules/`) or relative to this skill's directory (for example
`scripts/validate-rest-api-translations.php`).

## What This Skill Does

1. **Creating new modules** — generates the full module structure with the required integration patterns from a natural-language description
2. **Extending existing modules** — adds new functionality (REST API, workers, dialplan hooks, etc.)
3. **Optimization and unification** — finds anti-patterns and brings the code up to the reference standards
4. **Consulting** — answers questions about module architecture

## When to Use

- "Create a module for ..."
- "Add a REST API to ModuleXxx"
- "Optimize ModuleXxx"
- "How do I ... in a module?"
- Any request about creating, extending or the architecture of MikoPBX modules

## Target Platform

```
PHP: 8.4
min_pbx_version: 2025.1.1
Framework: Phalcon 5.9.3
NO legacy compatibility (no MikoPBXVersion.php)
```

## Reference Modules

MikoPBX publishes reference modules (including `ModuleTemplate`) at
https://github.com/mikopbx; the module system is documented in
https://github.com/mikopbx/DevelopementDocs. Wherever this skill says "read
the reference module", open the actual source of the published module that
covers the recipe in question — it is the canonical reference, and the
templates in `templates/` only summarize its structure.

## Core Workflow

### Mode 1: Create New Module

#### Phase 1 — Discovery Dialog

Parse user's natural language description and determine:

1. **Module purpose** — what problem it solves
2. **Module name** — suggest `ModuleXxxYyy` following MikoPBX conventions
3. **Target kind** — ask user:
   - **production module** — a module with its own repository, readme pair and publish workflow
   - **example / learning module** — a minimal module that demonstrates one pattern
4. **Required recipes** — analyze description and propose:

| Recipe | Trigger words / signals |
|--------|------------------------|
| base (always) | — |
| ui | "settings", "page", "form", "interface", "UI" (ru: "настройки", "страница", "форма", "интерфейс") |
| rest-api | "API", "REST", "endpoint", "CRUD" (ru: "эндпоинт") |
| dialplan | "calls", "route", "routing", "IVR", "incoming", "outgoing" (ru: "звонки", "маршрут", "входящие", "исходящие") |
| agi | "AGI", "script", "lookup", "CallerID", "before dialing" (ru: "скрипт", "перед набором") |
| workers | "background", "worker", "queue", "events" (ru: "фоновый", "воркер", "очередь", "события") |
| firewall | "port", "firewall", "fail2ban", "security" (ru: "порт", "фаервол", "безопасность") |
| acl | "access", "permissions", "roles", "ACL" (ru: "доступ", "права", "роли") |
| system | "cron", "nginx", "scheduled", "periodic", "startup" (ru: "периодический", "запуск") |

5. **RESTful design gate** — when the `rest-api` recipe is selected, list business
   resources before endpoints. Give each resource its own
   `Lib/RestAPI/{Resource}/` boundary, noun-based path, schema, lifecycle, and
   permissions. Map CRUD to standard HTTP methods. Use `:action` only for a
   domain state transition that cannot be represented as CRUD. Never collect
   unrelated module operations in one controller.
6. **Confirm plan** — present proposed structure and get user approval before generating

**Ask many questions!** It's better to clarify intent than to guess wrong. Examples:
- "Will the module have its own settings page in the admin interface?"
- "Is a REST API needed for external integrations?"
- "Should the module react to call events?"
- "Is there data that needs to be stored in the database?"

#### Phase 2 — Generation

Generate files using reference templates in `templates/` directory. For each recipe, create the corresponding files.

**File generation order:**

1. `module.json` — module metadata
2. `README.md` and `README.ru.md` — equivalent administrator documentation
   (the pair is a production-target requirement; example modules carry at most
   one readme, so do not generate both for them)
3. `.github/workflows/build.yml` — production build and publish automation
   (production target only — example modules are built by a shared workflow of
   the repository that hosts them and must not get their own publish workflow)
4. `Setup/PbxExtensionSetup.php` — installer
5. `Models/*.php` — database models
6. `Lib/{Name}Conf.php` — configuration class with hooks
7. `Lib/{Name}Main.php` — business logic (if needed)
8. `App/Controllers/` — web controllers (if ui recipe)
9. `App/Forms/` — Phalcon forms (if ui recipe)
10. `App/Views/` — Volt templates (if ui recipe)
11. `App/Providers/` — optional per-module Asset/Menu provider helpers (multi-page ui modules only; single-page modules register assets in the controller)
12. `public/assets/js/src/` — ES6+ JavaScript, one file per action (if ui recipe)
13. `public/assets/css/` — CSS styles (if ui recipe)
14. `Lib/RestAPI/` — REST API controllers and actions (if rest-api recipe)
15. `bin/` — Worker scripts (if workers recipe)
16. `agi-bin/` — AGI scripts (if agi recipe)
17. `Messages/` — Translation files (use the translations skill)

**Code references:** When generating code, study the published reference
modules (see "Reference Modules" above) for patterns:
- REST API v3: a reference module with `Lib/RestAPI/{Resource}/` controllers, processors, data structures and actions
- Web UI: a reference module with `App/Controllers`, `App/Forms`, `App/Views` and `public/assets/js/src`
- AMI workers: a reference module with an AMI event worker registered through `getModuleWorkers()`
- REST API v1/v2: legacy patterns using `getPBXCoreRESTAdditionalRoutes()` and `moduleRestAPICallback()`

Read the actual source code from these modules before generating — they are the canonical reference.

#### Phase 3 — Post-Generation Checks

After generating all files, run:

```bash
# 1. PHP syntax check on all generated PHP files
find {module_dir} -name "*.php" -exec php -l {} \;

# 2. Babel transpilation for JS files (if ui recipe)
# Use the babel-compiler skill

# 3. module.json validation
php -r "json_decode(file_get_contents('{module_dir}/module.json'), true) ?: exit(1);"

# 4. Standalone module translation catalogs — matched on the argument, so a
#    `require`/`include` inside a translated value ('Include only internal
#    calls') is ignored while `array_merge(include 'base.php', …)` is caught.
! grep -RE '(require|include)(_once)?[[:space:]]*\(?[[:space:]]*(__DIR__|__FILE__|\$[A-Za-z_]|['"'"'"][^'"'"'"]*\.php)|\b(array_keys|array_combine)[[:space:]]*\(' \
  {module_dir}/Messages/*.php

# 5. Production repository files — production target ONLY. Example modules
#    usually ship no ru readme (or name it differently), so running this on
#    them only produces false failures.
test -f {module_dir}/README.md
test -f {module_dir}/README.ru.md

# 6. Publish workflow — production target ONLY. Example modules have no
#    per-module workflow, so this check must be skipped for them.
test -f {module_dir}/.github/workflows/build.yml

# 7. REST/OpenAPI translations — when the rest-api recipe is present. The
#    script needs the Core catalogs: run it from the Core checkout root or set
#    MIKOPBX_CORE_DIR to the Core checkout. Checks module-owned keys and
#    generated tag keys in both English and Russian catalogs.
#    (script path is relative to this skill's directory)
php scripts/validate-rest-api-translations.php {module_dir}
```

Report results and suggest fixes for any issues found.

#### Phase 4 — Report

```
Module: ModuleBlackList
Location: ModuleBlackList/
Recipes: base, ui, rest-api, dialplan, agi

Files created:
  Setup/PbxExtensionSetup.php
  Lib/BlackListConf.php
  Lib/BlackListMain.php
  Models/BlackListNumbers.php
  App/Controllers/ModuleBlackListController.php
  App/Forms/ModuleBlackListForm.php
  App/Views/ModuleBlackList/index.volt
  public/assets/js/src/module-black-list-index.js
  public/assets/css/module-black-list-index.css
  Lib/RestAPI/Numbers/Controller.php
  Lib/RestAPI/Numbers/Processor.php
  Lib/RestAPI/Numbers/DataStructure.php
  Lib/RestAPI/Numbers/Actions/GetListAction.php
  ...
  agi-bin/check-blacklist.php
  Messages/ru.php (+ 25 languages via the translations skill)
  module.json

Checks:
  PHP syntax: PASS (18/18 files)
  Babel: PASS
  module.json: VALID

Next steps:
  1. Review generated code
  2. Install module in MikoPBX
  3. Test functionality
  4. Customize business logic
```

### Mode 2: Augment Existing Module

#### Phase 1 — Analysis

1. Read module directory structure
2. Identify what's already implemented:
   - Which recipes are present
   - Which hooks are used in Conf.php
   - Models, controllers, workers count
3. Check for anti-patterns (see Anti-Patterns section)
4. Present findings to user

#### Phase 2 — Plan Changes

Based on user request, determine:
- New files to create
- Existing files to modify (especially Conf.php)
- Dependencies between changes

#### Phase 3 — Implementation

Apply changes following the same patterns as Mode 1.
When modifying Conf.php, add new hook methods without breaking existing ones.

#### Phase 4 — Optimization (if requested)

Run anti-pattern checker and suggest improvements.

### Mode 3: Optimize Module

Analyze module code against best practices:

1. **Read all module files**
2. **Check anti-patterns** (see reference/anti-patterns.md)
3. **Report findings** with severity and fix suggestions
4. **Apply fixes** if user approves

## Code Standards

### PHP 8.4 Features to Use

```php
// Typed properties (for non-model classes: Conf, Main, Worker, etc.)
public string $name = '';
public readonly string $moduleUniqueId;

// Constructor promotion
public function __construct(
    private readonly string $moduleUniqueId,
) {}

// Match expressions
$result = match($action) {
    'check' => $this->check(),
    'reload' => $this->reload(),
    default => throw new \InvalidArgumentException("Unknown action: $action"),
};

// Named arguments
PBX::dialplanReload(timeout: 30);

// Enums where appropriate
enum CallDirection: string {
    case Incoming = 'incoming';
    case Outgoing = 'outgoing';
}
```

### Phalcon ORM Model Properties (IMPORTANT)

Model column properties follow Phalcon/SQLite conventions — do NOT apply PHP 8.4 typed properties rules here:

```php
// Primary key — ALWAYS untyped
public $id;

// String columns — nullable with string default
public ?string $name = '';

// Integer columns stored as string in SQLite
public ?string $enabled = '0';

// Integer foreign keys — nullable int
public ?int $userid = null;
```

This pattern matches core models in `src/Common/Models/`. See `Extensions.php`, `Sip.php`, `CallQueues.php` for reference.

### Import Rules

```php
// CORRECT
use Phalcon\Di\Di;

// WRONG - will cause errors
use Phalcon\Di;
```

### Naming Conventions

| Entity | Pattern | Example |
|--------|---------|---------|
| Module ID | `Module{Feature}` | `ModuleBlackList` |
| Namespace | `Modules\{ModuleID}\...` | `Modules\ModuleBlackList\Lib` |
| Config class | `{Feature}Conf` | `BlackListConf` |
| Main class | `{Feature}Main` | `BlackListMain` |
| Model | `{Entity}` | `BlackListNumbers` |
| DB table | `m_{Entity}` | `m_BlackListNumbers` |
| Controller | `Module{Feature}Controller` | `ModuleBlackListController` |
| Worker | `Worker{Feature}{Type}` | `WorkerBlackListAMI` |
| JS file | `module-{kebab-case}-{action}` | `module-black-list-index.js` |
| CSS file | `module-{kebab-case}-{action}` | `module-black-list-index.css` |
| Translation prefix | `module_{feature}_` | `module_black_list_` |
| Sidebar group | `modules` or `integrations` | — |

### File Headers

All PHP files must start with:
```php
<?php

declare(strict_types=1);
```

No closing `?>` tag.

## Recipe Details

See [recipes.md](reference/recipes.md) for detailed recipe specifications.

## Hook Reference

See [hook-reference.md](reference/hook-reference.md) for complete list of hooks with signatures and examples.

## Anti-Patterns

See [anti-patterns.md](reference/anti-patterns.md) for common mistakes to detect and fix.

## Templates

See `templates/` directory for code generation templates.

## Translation Integration

After generating PHP code, use the translations skill to create Messages files
for all 26 languages supported by MikoPBX Core (the locale list is the set of
directories under `src/Common/Messages/` in the Core checkout).

Workflow:
1. Collect all translation keys used in generated code (controllers, views, forms)
2. Create Russian translations first (`Messages/ru.php`)
3. Use the translations skill to translate to the remaining 25 languages

For every REST API resource, also collect the complete OpenAPI contract:

- tag keys generated from `ApiResource::tags`, for example
  `Module Phrase Studio - Voices` → `rest_tag_ModulePhraseStudioVoices`;
- every `ApiOperation` summary and description key;
- every parameter description key;
- every request/response schema field description key;
- module-specific `ApiResponse` keys.

Define every collected key in both `Messages/en.php` and `Messages/ru.php`
before generation is complete. A visible raw identifier such as
`rest_tasks_GetList` or `rest_tag_ModuleExampleTasks` is a validation failure,
not an acceptable fallback. Run
`scripts/validate-rest-api-translations.php` through the post-generation check.

Every module catalog MUST also contain the three registration keys consumed by
MikoPBX Core, even though module-owned PHP, JavaScript, and views do not
reference them:

- `AdditionalMenuItem<ModuleUniqueID>` — sidebar label
- `Breadcrumb<ModuleUniqueID>` — module title and breadcrumb label
- `SubHeader<ModuleUniqueID>` — module description

Validate these keys in all 26 locales. Missing registration keys are rendered
as raw key names in module-management pages.

Every `Messages/<locale>.php` file MUST directly return a standalone literal
array. Never use `require`, `include`, variables, `array_keys`,
`array_combine`, merges, or runtime catalog composition. MikoPBX loads and
processes each catalog itself.

## Production Repository Contract

For production modules:

1. Create equivalent `README.md` (English default) and `README.ru.md` files for
   administrators. Lead with purpose, installation/use, security, privacy,
   troubleshooting, and support; keep contributor commands secondary.
2. Inspect a currently maintained production module published at
   https://github.com/mikopbx before adding automation.
3. Add `.github/workflows/build.yml` using
   `mikopbx/.github-workflows/.github/workflows/extension-publish.yml@master`
   for `develop`, `master`, and `workflow_dispatch`.
4. Add `release_settings.publish_release`, `changelog_enabled`, and
   `create_github_release` to `module.json`.
5. Verify develop creates a prerelease and master performs production
   publication before pushing either branch.

## Installing on a PBX (REST API v3)

To install a built module on a running PBX for testing — "install ModuleXxx.zip",
"enable/disable/uninstall the module", a dev or CI loop — use
`scripts/install-module.sh` (upload via the Files API → `modules:installFromPackage`
→ poll `getOperationStatus` → `:enable`). It refuses to touch a module that is
already installed unless `--upgrade` is given. `--cycle` adds `:disable` and
`:uninstall` with `keepSettings=true` (settings are never deleted). It only runs
when the module was absent and no operation was in progress: use it on a
disposable PBX. See
[install-over-rest.md](reference/install-over-rest.md) for the curl sequence, the
`fileId` charset rule, the 409 conflict and the endpoints that no longer work
(`modules/core/*`, `getInstallationStatus`, `GET /modules`).

## Important Directories

Relative to the MikoPBX Core checkout root:

- **Core module system**: `src/Modules/` (`Config/` holds the hook interfaces and `ConfigClass`, `Setup/` the installer base classes, `Models/` the module model base class)
- **Core Asterisk config generators**: `src/Core/Asterisk/Configs/`
- **Core REST API v3**: `src/PBXCoreREST/Lib/`
- **Core translation catalogs**: `src/Common/Messages/`

Reference and production modules are published at https://github.com/mikopbx
(see "Reference Modules" above).

## Task Activation Patterns

This skill activates when the user says:
- "Create a module ..."
- "Generate a module ..."
- "Add to the module ..."
- "Optimize the module ..."
- "How do I make a module ..."
- "Improve the module ..."
- "Install / enable / uninstall the module on the PBX ..."
