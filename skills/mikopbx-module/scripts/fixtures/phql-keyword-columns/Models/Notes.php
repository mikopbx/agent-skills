<?php
// Fixture for detect-phql-keyword-columns.sh (anti-pattern #32).
namespace Modules\ModuleFixture\Models;

use MikoPBX\Modules\Models\ModulesModelsBase;

class Notes extends ModulesModelsBase
{
    /** @Primary @Identity @Column(type="integer", nullable=false) */
    public $id;

    /** @Column(type="string", nullable=true) */
    public ?string $note_text = '';

    /** @Column(type="string", nullable=true) */
    public ?string $notes = '';

    /** @Column(type="integer", nullable=true) */
    public ?string $null = '0';

    /** @Column(type="integer", nullable=true) */
    public ?string $priority = '0';

    public function initialize(): void
    {
        $this->setSource('m_Notes');
        parent::initialize();
    }
}
