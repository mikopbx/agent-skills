<?php
/**
 * Prints the keys of MikoPBX translation catalogs as JSON without running untrusted code.
 *
 * Usage: php catalog-keys.php <file> [<file> ...]
 * Output: {"<file>": {"keys": [...]} | {"error": "..."}, ...}
 *
 * Each file is first checked with the PHP tokenizer (which does not execute anything).
 * Only a standalone literal array passes: `<?php`, optional `declare(strict_types=1);`,
 * comments, `return [` or `return array(`, single-quoted / non-interpolated string keys and
 * values, `=>`, `,`, and the closing bracket with `;`. Anything else - variables, function
 * calls, includes, concatenation, interpolation, heredoc, constants - is rejected and the
 * file is never executed. For files that pass, the keys are taken with the semantics of
 *
 *     php -r 'echo json_encode(array_keys(require $argv[1]));' <file>
 *
 * but the file is NOT opened a second time: the exact bytes that were validated are evaluated
 * from memory (`eval('?>' . $code)`), so a file replaced between validation and loading cannot
 * slip through. Such a literal array cannot run any code besides building the array.
 */

declare(strict_types=1);

const ALLOWED = [
    T_OPEN_TAG, T_WHITESPACE, T_COMMENT, T_DOC_COMMENT, T_RETURN, T_ARRAY,
    T_CONSTANT_ENCAPSED_STRING, T_DOUBLE_ARROW, T_LNUMBER,
];
const ALLOWED_CHARS = ['[', ']', '(', ')', ',', ';', '='];

/** Returns null when the file is a literal catalog, otherwise the reason. */
function rejectReason(string $code): ?string
{
    if (!str_starts_with(ltrim($code), '<?php')) {
        return 'catalog must start with <?php';
    }
    $tokens = token_get_all($code);
    $count = count($tokens);
    $line = 1;
    $prev = null; // previous significant token id
    for ($i = 0; $i < $count; $i++) {
        $t = $tokens[$i];
        if (is_string($t)) {
            if (!in_array($t, ALLOWED_CHARS, true)) {
                return sprintf('line %d: unexpected "%s" - catalogs must be standalone literal arrays', $line, $t);
            }
            $prev = $t;
            continue;
        }
        [$id, $text, $line] = $t;
        if ($id === T_DECLARE) {
            // allow exactly declare(strict_types=1);
            $rest = '';
            for ($j = $i; $j < $count && $tokens[$j] !== ';'; $j++) {
                $rest .= is_string($tokens[$j]) ? $tokens[$j] : $tokens[$j][1];
            }
            if (preg_replace('/\s+/', '', $rest) !== 'declare(strict_types=1)') {
                return "line $line: only declare(strict_types=1) is allowed";
            }
            $i = $j;
            $prev = ';';
            continue;
        }
        if (!in_array($id, ALLOWED, true)) {
            $hint = ($id === T_STRING && $prev === T_CONSTANT_ENCAPSED_STRING) ? ' (unescaped quote inside a string?)' : '';
            return sprintf('line %d: unexpected %s "%s"%s - catalogs must be standalone literal arrays',
                $line, token_name($id), trim($text), $hint);
        }
        if (!in_array($id, [T_WHITESPACE, T_COMMENT, T_DOC_COMMENT], true)) {
            $prev = $id;
        }
        $line += substr_count($text, "\n"); // line of the next single-character token
    }
    return null;
}

$result = [];
foreach (array_slice($argv, 1) as $file) {
    $code = @file_get_contents($file);
    if ($code === false) {
        $result[$file] = ['error' => 'cannot read file'];
        continue;
    }
    $reason = rejectReason($code);
    if ($reason !== null) {
        $result[$file] = ['error' => $reason];
        continue;
    }
    try {
        // Evaluate the validated bytes themselves - never re-read $file.
        $data = (static fn(string $validated) => eval('?>' . $validated))($code);
    } catch (\Throwable $e) {
        $result[$file] = ['error' => sprintf('%s: %s on line %d', get_class($e), $e->getMessage(), $e->getLine())];
        continue;
    }
    if (!is_array($data)) {
        $result[$file] = ['error' => 'catalog does not return an array'];
        continue;
    }
    $result[$file] = ['keys' => array_map('strval', array_keys($data))];
}
echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
