#!/bin/sh
# Anti-pattern #32: PHQL column references the lexer reads as a keyword.
#
# Usage: sh detect-phql-keyword-columns.sh <module_dir> [extra_column ...]
#
# 1. Collects risky column names: public properties in <module_dir>/Models whose
#    name starts with "not" or equals a PHQL keyword / literal, plus any extra
#    names given on the command line. Pass `note` when the module queries the
#    core Providers, IncomingRoutingTable or OutgoingRoutingTable models.
# 2. Prints every PHP line in the module that mentions such a column without
#    [brackets]. It is not tied to a clause or to one line, so it also finds
#    `'order' => 'notes DESC'`, the last name in a `columns` list, qualified
#    `n.note_text`, and a `conditions` value on the line after its key.
#
# Skipped as non-PHQL: comment lines, Messages/, vendor/, $var / ->prop / ::prop,
# array keys ('notes' =>) and indexes (['notes']), placeholders (:notes:,
# {notes:array}), [notes], `new Element('notes')` form fields. The rest are
# candidates: review each one. Expected noise: prose in strings and raw SQLite
# SQL (migrations) that mention the name; those need no change.
# Matching is case-sensitive (the name as declared in the model).
# Exit code: 1 if candidates were found, 0 otherwise.
# Portable: POSIX sh, grep, awk, sed (BSD and GNU).

dir=${1:-.}
[ $# -gt 0 ] && shift

KW='not|or|and|in|is|like|as|between|limit|order|group|select|from|where|having|offset|asc|desc|on|all|by|set|values|case|when|then|else|end|join|using|distinct|null|true|false'

models="$dir/Models"
[ -d "$models" ] || models="$dir"

cols=$(
  {
    grep -rhoE --include='*.php' 'public[^$;(]*\$[A-Za-z_][A-Za-z0-9_]*[[:space:]]*[;=]' "$models" 2>/dev/null \
      | sed -E 's/.*\$([A-Za-z0-9_]+).*/\1/'
    [ $# -gt 0 ] && printf '%s\n' "$@"
  } | grep -iE "^(not[A-Za-z0-9_]*|$KW)\$" | sort -u
)

[ -n "$cols" ] || { echo "No risky column names found."; exit 0; }
echo "Risky columns: $(echo $cols)"

found=0
for c in $cols; do
  out=$(grep -rnF --include='*.php' --exclude-dir=Messages --exclude-dir=vendor -e "$c" "$dir" 2>/dev/null \
    | awk -v c="$c" '
      {
        i = index($0, ":"); rest = substr($0, i + 1)
        j = index(rest, ":"); loc = substr($0, 1, i + j); s = substr(rest, j + 1)
        if (s ~ /^[ \t]*(\/\/|\*|\/\*|#)/) next
        q = "[\"\047]"
        gsub(q c q "[ \t]*=>", "", s)                    # array keys
        gsub("\\[" q c q "\\]", "", s)                  # array indexes
        gsub("(->|::|[$])" c, "", s)                     # $var, ->prop, ::prop
        gsub("\\[" c "\\]", "", s)                       # bracketed: correct
        gsub(":" c ":", "", s); gsub("[{]" c ":", "", s) # placeholders
        gsub("new [A-Za-z_\\\\]+[(]" q c q, "", s)       # form element names
        if (s ~ ("(^|[^A-Za-z0-9_])" c "([^A-Za-z0-9_(]|$)")) print $0
      }')
  if [ -n "$out" ]; then
    found=1
    printf '%s\n' "$out"
  fi
done
exit $found
