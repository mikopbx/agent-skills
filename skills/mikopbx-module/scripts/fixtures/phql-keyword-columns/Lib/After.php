<?php
// AFTER: nothing in this file may be reported.
use Modules\ModuleFixture\Models\Notes;
use MikoPBX\Common\Models\Providers;

$a = Notes::findFirst(['conditions' => '[note_text] = :text:', 'bind' => ['text' => $text]]);
$b = Notes::find(['order' => '[notes] DESC']);
$c = Notes::find(['columns' => 'id, [note_text]']);
$d = Notes::find([
    'conditions' =>
        'id > 0 AND [notes] IS NOT NULL AND status NOT IN ({s:array})',
]);
$e = $this->modelsManager->createBuilder()
    ->from(['n' => Notes::class])
    ->where('n.[note_text] = :t:', ['t' => $t]);
$f = Notes::find(['conditions' => '[null] = :v:', 'bind' => ['v' => 7]]);
$g = Providers::find(['conditions' => '[note] LIKE :q:', 'bind' => ['q' => '%x%']]);
$h = Notes::find(['conditions' => '[notes] = :notes:', 'bind' => ['notes' => $notes]]);
$i = Notes::findFirstByNoteText($text);
$j = $row->note_text . $row->notes;
$k = new TextArea('notes', ['rows' => 3]);
// note: comments mentioning notes or note_text are ignored
