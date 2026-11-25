/**
 * S1: host-side validation of prepareOverlay.variable.
 *
 * Checks that the allow-list in src/extension/varName.ts accepts safe
 * expressions and rejects everything else.
 *
 * To confirm the tests fail without the fix, temporarily remove the
 * `isAllowedOverlayVariable` guard from atlasPanel.ts or return true for all
 * inputs: the "rejected" cases would then not throw, and the "accepted" cases
 * already pass.
 */
import { describe, expect, it } from 'vitest';
import { isAllowedOverlayVariable, isAllowedOverlayVariableR } from '../src/extension/varName';

describe('isAllowedOverlayVariable', () => {
  it.each([
    // Simple names
    ['df', true],
    ['_df', true],
    ['my_df_2', true],
    // Dotted attribute access
    ['df.sub', true],
    ['obj.attr.sub', true],
    ['_a._b._c', true],
    // Double-quoted string subscript
    ['df["col"]', true],
    ['df["my col"]', true],
    ['df["a"]["b"]', true],
    // Single-quoted string subscript
    ["df['col']", true],
    // Integer subscript
    ['df[0]', true],
    ['df[123]', true],
    // Mixed combinations
    ['df.sub["key"]', true],
    ['df["key"].attr', true],
    ['df[0].attr', true],
    ['obj.a["b"][0].c', true],
    // Rejected: empty string
    ['', false],
    // Rejected: starts with digit
    ['1df', false],
    // Rejected: Python call expressions
    ['df()', false],
    ['func(df)', false],
    // Rejected: arithmetic / operators
    ['df + other', false],
    ['df*2', false],
    // Rejected: semicolons / newlines (injection attempts)
    ['df; import os', false],
    ['df\nimport os', false],
    // Rejected: dunder names — no legitimate DataFrame expression needs __attr__
    ['df.__class__', false],
    ['__import__', false],
    ['df.__dict__', false],
    ['__builtins__', false],
    // Rejected: escaped quotes inside subscript
    ['df["a\\"b"]', false],
    // Rejected: nested subscript (double brackets, R-style)
    ['df[["col"]]', false],
    // Rejected: dollar sign (R form, not yet supported; R3 extends the regex)
    ['df$col', false],
    // Rejected: f-strings
    ['df[f"col"]', false],
    // Rejected: variable in subscript
    ['df[x]', false],
    // Rejected: slice
    ['df[0:5]', false],
    // Rejected: attribute with leading digit
    ['df.0col', false],
  ])('"%s" → %s', (input, expected) => {
    expect(isAllowedOverlayVariable(input)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// R-specific allow-list (R3)
// ---------------------------------------------------------------------------

describe('isAllowedOverlayVariableR', () => {
  it.each([
    // Simple R names (can start with . or letter)
    ['df', true],
    ['my.df', true],
    ['.hidden_var', true],
    ['df2', true],
    // $ accessor
    ['df$col', true],
    ['df$col$nested', true],
    ['my.df$x', true],
    // [[ "str" ]] accessor — double bracket string
    ['df[["name"]]', true],
    ["df[['name']]", true],
    // [[ int ]] accessor — double bracket integer
    ['df[[1]]', true],
    ['df[[12]]', true],
    // pkg:: prefix
    ['pkg::obj', true],
    ['base::pi', true],
    ['pkg::obj$col', true],
    ['pkg::obj[["col"]]', true],
    // Combinations
    ['df$col[["sub"]]', true],
    ['pkg::df$col[[1]]', true],
    // Rejected: empty
    ['', false],
    // Rejected: starts with digit
    ['1df', false],
    // Rejected: starts with underscore (R names must start with letter or .)
    ['_bad', false],
    // Rejected: function calls
    ['system("ls")', false],
    ['get("df")', false],
    // Rejected: operators
    ['df + other', false],
    // Rejected: semicolons
    ['df; rm(df)', false],
    // Rejected: assignment
    ['df <- 1', false],
    // Rejected: single bracket row/col indexing
    ['df[1,]', false],
    ['df[df$x > 2,]', false],
    // Rejected: backticks
    ['`df`', false],
    // Rejected: single bracket (not double bracket)
    ['df["col"]', false],
    // R double-bracket with escape sequences in string
    ['df[["a\\"b"]]', false],
  ])('"%s" → %s', (input, expected) => {
    expect(isAllowedOverlayVariableR(input)).toBe(expected);
  });
});
