# Template: Lib/{Feature}Conf.php

Read the `Lib/{Feature}Conf.php` of the published reference modules
(https://github.com/mikopbx) before generating:
- Basic: the settings-page reference module
- AMI: the AMI worker reference module
- REST API v3: the REST API v3 reference module

The base class is `src/Modules/Config/ConfigClass.php` in the Core checkout.

## Key Structure

```php
<?php

declare(strict_types=1);

namespace Modules\Module{Feature}\Lib;

use MikoPBX\Modules\Config\ConfigClass;
use Modules\Module{Feature}\Models\{Entity};

class {Feature}Conf extends ConfigClass
{
    /**
     * Called when a database model record is changed.
     *
     * React to changes in your module's models or core models.
     */
    public function modelsEventChangeData(array $data): void
    {
        // Example: reload dialplan when module settings change
        if ($data['model'] === {Entity}::class) {
            PBX::dialplanReload();
        }
    }

    /**
     * Called after module is enabled.
     */
    public function onAfterModuleEnable(): void
    {
        PBX::dialplanReload();
    }

    /**
     * Called after module is disabled.
     */
    public function onAfterModuleDisable(): void
    {
        PBX::dialplanReload();
    }

    // Add recipe-specific hooks below.
    // See hook-reference.md for complete list.
}
```

## Adding Recipe Hooks

Add only the methods needed. ConfigClass has safe empty defaults for all hooks.

### Dialplan hooks
See `reference/hook-reference.md` → AsteriskConfigInterface section

### Worker registration
```php
public function getModuleWorkers(): array
{
    return [
        [
            'type'   => WorkerSafeScriptsCore::CHECK_BY_BEANSTALK,
            'worker' => Worker{Feature}Main::class,
        ],
    ];
}
```

### Firewall rules
```php
public function getDefaultFirewallRules(): array
{
    return [
        'Module{Feature}' => [
            'rules' => [
                ['name' => '{Feature}Port', 'protocol' => 'tcp', 'portfrom' => 8080, 'portto' => 8080],
            ],
            'action' => 'allow',
        ],
    ];
}
```
