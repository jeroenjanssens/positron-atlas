/**
 * Variable-name validation for prepareOverlay.variable.
 *
 * Allowed forms (Python-style; language-neutral — the R helper extends this regex for R-specific forms):
 *   - Simple identifier:              df
 *   - Dotted attribute access:        obj.attr, df.sub.name
 *   - String subscript (single or double quote): d["col"], d['col']
 *   - Integer subscript:              d[0]
 *   - Any combination of the above:  obj.sub["key"][0].attr
 *
 * Rejected: dunder names (any segment starting with __ — e.g. df.__class__,
 * __import__, __builtins__) since no legitimate DataFrame expression needs them.
 *
 * Everything else is rejected so the host never passes untrusted expressions
 * to the kernel's evaluate path.
 */

// (?!__) rejects any identifier or attribute that starts with double-underscore.
const NAME = '(?!__)[A-Za-z_][A-Za-z0-9_]*';
const DOT_ACCESS = `\\.${NAME}`;
// String subscript: ["..."] or ['...'] — no nested quotes, no backslash sequences
const STR_SUBSCRIPT = `\\[(?:"[^"\\\\]*"|'[^'\\\\]*')\\]`;
const INT_SUBSCRIPT = `\\[\\d+\\]`;
const SUFFIX = `(?:${DOT_ACCESS}|${STR_SUBSCRIPT}|${INT_SUBSCRIPT})`;

const ALLOWED_VAR_RX = new RegExp(`^${NAME}${SUFFIX}*$`);

/**
 * Return true if `v` is an allowed overlay variable expression.
 * Keep language-neutral: the R helper adds `df$col`, `env[["x"]]` by extending
 * the SUFFIX pattern.
 */
export function isAllowedOverlayVariable(v: string): boolean {
  return ALLOWED_VAR_RX.test(v);
}

// ---------------------------------------------------------------------------
// R expression allow-list (extends variable validation for R-specific forms)
// ---------------------------------------------------------------------------
//
// R names may start with a letter or `.` (not `_`, not digit).
// They may contain letters, digits, `.` and `_`.
//
// Allowed R accessor forms:
//   $name         — df$col, df$col$nested
//   [["quoted"]]  — x[["name"]] (double bracket, quoted)
//   [[integer]]   — x[[1]]      (double bracket, integer)
//
// Optional pkg:: prefix: `pkg::name`.
//
// Rejected: single brackets [i,j], function calls, backticks, assignments,
// semicolons, operators — anything not matched by the regex.

const R_NAME = '[A-Za-z.][A-Za-z0-9._]*';
// Optional package:: prefix
const R_PKG = `(?:${R_NAME}::)?`;
// $ accessor
const R_DOLLAR = `\\$${R_NAME}`;
// [[ "str" ]] accessor — no backslash sequences, no embedded quotes of same type
const R_DBL_STR = `\\[\\[(?:"[^"\\\\]*"|'[^'\\\\]*')\\]\\]`;
// [[ integer ]] accessor
const R_DBL_INT = `\\[\\[\\d+\\]\\]`;
const R_SUFFIX = `(?:${R_DOLLAR}|${R_DBL_STR}|${R_DBL_INT})*`;

const ALLOWED_R_VAR_RX = new RegExp(`^${R_PKG}${R_NAME}${R_SUFFIX}$`);

/**
 * Return true if `v` is an allowed R overlay variable expression.
 *
 * Accepted:  `df`, `my.df`, `.hidden`, `df$col`, `df[["name"]]`, `x[[1]]`,
 *            `pkg::obj`, `pkg::obj$col`, `df$col[["sub"]]`.
 * Rejected:  calls, operators, semicolons, backticks, `get(`, assignment,
 *            single brackets `[i,j]`, anything outside the grammar above.
 */
export function isAllowedOverlayVariableR(v: string): boolean {
  return ALLOWED_R_VAR_RX.test(v);
}
