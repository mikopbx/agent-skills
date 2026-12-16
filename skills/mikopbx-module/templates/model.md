# Template: Models/{Entity}.php

Read the `Models/*.php` of a published reference module (https://github.com/mikopbx)
before generating. The base class is `src/Modules/Models/ModulesModelsBase.php`
in the Core checkout.

## Key Structure

```php
<?php

declare(strict_types=1);

namespace Modules\Module{Feature}\Models;

use MikoPBX\Modules\Models\ModulesModelsBase;
use Phalcon\Mvc\Model\Relation;

/**
 * {Entity} model.
 *
 * @package Modules\Module{Feature}\Models
 *
 * @Indexes(
 *     [name='id', columns=['id'], type='']
 * )
 */
class {Entity} extends ModulesModelsBase
{
    /**
     * @Primary
     * @Identity
     * @Column(type="integer", nullable=false)
     */
    public $id;

    /**
     * @Column(type="string", nullable=true)
     */
    public ?string $name = '';

    /**
     * @Column(type="integer", nullable=true)
     */
    public ?string $enabled = '0';

    /**
     * Initialize model.
     */
    public function initialize(): void
    {
        $this->setSource('m_{Entity}');
        parent::initialize();
    }
}
```

## Column Type Annotations

| PHP Property | Annotation | Default | Notes |
|-------------|-----------|---------|-------|
| `public $id` | `@Column(type="integer", nullable=false)` | — | Primary key, always untyped |
| `public ?string $name = ''` | `@Column(type="string")` | `''` | General text |
| `public ?string $count = '0'` | `@Column(type="integer")` | `'0'` | Numbers stored as string in SQLite |
| `public ?string $enabled = '0'` | `@Column(type="integer")` | `'0'` | 0/1 flag |
| `public ?string $data = ''` | `@Column(type="text")` | `''` | Long text, JSON |
| `public ?int $userid = null` | `@Column(type="integer")` | `null` | Integer foreign keys |

**Important:** Primary key `$id` is always untyped (`public $id;`). Other column properties use `?string` or `?int` with defaults. This follows the Phalcon ORM / MikoPBX core model convention.

## Column Names and PHQL

The PHQL lexer reads some column names as keywords (verified on Phalcon 5.9.3):

- **Never start a column name with `not`** — `note`, `notes`, `note_text`,
  `notify_email`, `not_active` all break unbracketed queries: `note_text = :t:`
  fails with `Column 'e_text' doesn't belong to any of the selected models`.
  Use `comment`, `memo`, `remark`, `alert_email`, `inactive` instead.
- **Never name a column after a PHQL keyword** — `order`, `limit`, `group`,
  `offset`, `from`, `where`, `in`, `is`, `like`, `as`, `on`, `by`, `set`, `values`,
  `case`, `end`, `asc`, `desc`, … (`sort_order`, `max_items`, `group_id` are fine).
- **Never name a column `null`, `true` or `false`** — PHQL turns them into SQL
  literals: `null = :v:` silently returns no rows instead of failing.
- **Always bracket column names in PHQL strings**, whatever the name:
  `'conditions' => '[note_text] = :text:'`, `'order' => '[priority] DESC'`,
  `->where('[status] = :s:')`. Brackets always work.

See anti-pattern #32 in `reference/anti-patterns.md` for the detector.

## Relations

```php
public function initialize(): void
{
    $this->setSource('m_{Entity}');
    parent::initialize();

    // Belongs to core extension
    $this->belongsTo(
        'extension',
        Extensions::class,
        'number',
        ['alias' => 'Extensions', 'foreignKey' => ['allowNulls' => true]]
    );

    // Has many child records
    $this->hasMany(
        'id',
        ChildEntity::class,
        'parent_id',
        ['alias' => 'Children', 'foreignKey' => ['allowNulls' => true, 'action' => Relation::ACTION_CASCADE]]
    );
}
```
