# Template: UI Recipe Files

## Before generating, READ these canonical examples:

In the published reference module with an admin page (https://github.com/mikopbx,
e.g. `ModuleTemplate`):

- Controller: `App/Controllers/Module{Feature}Controller.php`
- Form: `App/Forms/Module{Feature}Form.php`
- View: `App/Views/Module{Feature}/index.volt`
- JavaScript: `public/assets/js/src/module-{kebab}-index.js`

Optional patterns found only in larger production modules:

- Base Controller (only when shared controller logic exists): `App/Controllers/{Feature}BaseController.php`
- AssetProvider: `App/Providers/AssetProvider.php`
- MenuProvider: `App/Providers/MenuProvider.php`

The Core side lives in the Core checkout: `src/AdminCabinet/Controllers/BaseController.php`,
`src/AdminCabinet/Forms/BaseForm.php`, `src/AdminCabinet/Providers/AssetProvider.php`.

NOTE: the minimal reference module has no per-module `App/Providers/` classes —
its `App/Providers/` directory holds only `.gitkeep`, and it registers assets
inline in the controller via the **core** `MikoPBX\AdminCabinet\Providers\AssetProvider`
constants (`HEADER_CSS`, `FOOTER_JS`). Per-module provider classes are an
optional convenience used by multi-page production modules.

## File Inventory

When `ui` recipe is selected, generate these files:

1. `App/Controllers/Module{Feature}Controller.php`
2. `App/Controllers/{Feature}BaseController.php` — only when there is shared
   controller logic to hold (see "Base controller" below); skip it otherwise
3. `App/Forms/Module{Feature}Form.php`
4. `App/Views/Module{Feature}/index.volt`
5. `public/assets/js/src/module-{kebab}-{action}.js` (one file per controller action)
6. `public/assets/css/module-{kebab}-{action}.css`

Optional — only when the module has several pages or a long asset list, and
only if the user agrees:

7. `App/Providers/AssetProvider.php` — static `addCss()` / `addJs()` helpers
   wrapping the core `AssetProvider` collections
8. `App/Providers/MenuProvider.php` — path constants for the module's pages

Default (single-page module): register assets directly in the controller,
exactly as the reference module's controller does.

## Key Patterns

### Controller

```php
// Namespace: Modules\Module{Feature}\App\Controllers
// Extends (default): MikoPBX\AdminCabinet\Controllers\BaseController
// Extends (only if the module has one): {Feature}BaseController,
//         which itself extends MikoPBX\AdminCabinet\Controllers\BaseController
// Standard actions: indexAction(), saveAction(), deleteAction()
```

Keep `indexAction()` limited to registering assets and assigning view
variables. Store its template at
`App/Views/Module{Feature}/index.volt`; `BaseController::beforeExecuteRoute()`
automatically resolves it as
`Modules/Module{Feature}/Module{Feature}/index`.

When an explicit template override is required, use the complete module cache
path beginning with `Modules/Module{Feature}/`. A relative call such as
`$this->view->pick('Module{Feature}/index')` searches the core AdminCabinet
view root and renders an empty module body.

### Base controller — when to generate one

Default: every module controller extends the core
`MikoPBX\AdminCabinet\Controllers\BaseController` directly. Page count is not
the criterion — several published modules ship two controllers and still extend
the core class directly.

Generate `{Feature}BaseController` only when there is shared controller logic to
put in it: a common `initialize()` (logo path, `submitMode`, `moduleDir`) plus
shared helpers such as `addModuleAssets()`, form building or data lookups. That
happens either because several controllers reuse it (a user-management module
where seven controllers extend one base controller) or to keep that boilerplate
out of one large controller. Such a base controller always extends
`MikoPBX\AdminCabinet\Controllers\BaseController`.

### View (Volt)

Module views are fragments rendered inside the admin cabinet layout — no
`extends` or `block` wrappers:

```volt
{# Standard module page: the form the controller assigns as `form` #}
<form method="post" action="module-{kebab}/module-{kebab}/save" role="form"
      class="ui large form" id="module-{kebab}-form">
    {{ form.render('id') }}
    {# Form fields here, e.g.: #}
    <div class="ten wide field">
        <label>{{ t._('module_{feature}_FieldLabel') }}</label>
        {{ form.render('field_name') }}
    </div>
    <div class="ui submit button" id="submitbutton">{{ t._('bt_Save') }}</div>
</form>
```

### JavaScript (ES6+)

```javascript
// Follow the reference module's JS structure
// Uses jQuery + Fomantic-UI
// Initialize on document ready
// Form validation via Fomantic-UI rules
// AJAX save via PbxApi
```

### CSS

```css
/* Minimal module-specific styles */
/* Use Fomantic-UI classes for layout */
```

## Post-Generation

After creating JS source file, run babel transpilation:
```bash
# Via the babel-compiler skill
```
