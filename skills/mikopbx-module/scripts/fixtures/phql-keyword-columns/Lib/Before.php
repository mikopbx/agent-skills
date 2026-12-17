<?php
// BEFORE: every statement below must be reported (one line each, marked HIT).
use Modules\ModuleFixture\Models\Notes;
use MikoPBX\Common\Models\Providers;

$a = Notes::findFirst(['conditions' => 'note_text = :text:', 'bind' => ['text' => $text]]); // HIT
$b = Notes::find(['order' => 'notes DESC']); // HIT
$c = Notes::find(['columns' => 'id, note_text']); // HIT
$d = Notes::find([
    'conditions' =>
        'id > 0 AND notes IS NOT NULL', // HIT
]);
$e = $this->modelsManager->createBuilder()
    ->from(['n' => Notes::class])
    ->where('n.note_text = :t:', ['t' => $t]); // HIT
$f = Notes::find(['conditions' => 'null = :v:', 'bind' => ['v' => 7]]); // HIT
$g = Providers::find(['conditions' => 'note LIKE :q:', 'bind' => ['q' => '%x%']]); // HIT
