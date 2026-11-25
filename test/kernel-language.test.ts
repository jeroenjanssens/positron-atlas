/**
 * Unit tests for KernelLanguage interface and the Python implementation.
 *
 * These tests run without vscode (using node:path in python.ts, not vscode.Uri.joinPath),
 * so they work in the vitest environment without module stubs.
 */
import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { python, r, findLanguage, matchLanguage } from '../src/extension/language/languages';
import { rStr } from '../src/extension/language/r';

describe('KernelLanguage interface — Python implementation', () => {
  it('has id = "python"', () => {
    expect(python.id).toBe('python');
  });

  it('matchesSession returns true for languageId python', () => {
    expect(python.matchesSession({ languageId: 'python' })).toBe(true);
  });

  it('matchesSession returns false for other languageIds', () => {
    expect(python.matchesSession({ languageId: 'r' })).toBe(false);
    expect(python.matchesSession({ languageId: 'javascript' })).toBe(false);
  });

  it('helperPath returns a path that includes the helper filename', () => {
    const p = python.helperPath({ fsPath: '/ext' });
    expect(path.basename(p)).toBe('positron_atlas_kernel.py');
  });

  it('bootstrapCode contains the helper path', () => {
    const helperPath = '/some/path/positron_atlas_kernel.py';
    const code = python.bootstrapCode(helperPath, '1.2.3');
    expect(code).toContain(helperPath);
    expect(code).toContain('1.2.3');
  });

  it('cleanupAllCode references cleanup_all', () => {
    const code = python.cleanupAllCode();
    expect(code).toContain('cleanup_all');
  });

  it('callCode generates a JSON-safe call expression', () => {
    const code = python.callCode('ping', []);
    expect(code).toContain('ping');
    // Should be a valid Python expression (not a statement).
    expect(code.trim()).not.toMatch(/^import |^exec\b/);
  });

  it('callCode handles tricky string arguments safely', () => {
    const tricky = `we"ird\\n'name`;
    const code = python.callCode('describe', [tricky]);
    // The tricky string must appear encoded — not raw — in the generated code.
    expect(code).not.toContain(tricky);
  });

  it('viewFrameCode references the variable name', () => {
    const code = python.viewFrameCode('my_df');
    expect(code).toContain('my_df');
  });

  it('isValidExpression accepts simple names and subscripts', () => {
    expect(python.isValidExpression('df')).toBe(true);
    expect(python.isValidExpression('df.sub')).toBe(true);
    expect(python.isValidExpression('df["col"]')).toBe(true);
    expect(python.isValidExpression('df[0]')).toBe(true);
  });

  it('isValidExpression rejects dunder names and injection attempts', () => {
    expect(python.isValidExpression('df.__class__')).toBe(false);
    expect(python.isValidExpression('__import__("os")')).toBe(false);
    expect(python.isValidExpression('df; drop')).toBe(false);
  });

  it('parseError returns a message string', () => {
    const result = python.parseError(new Error('something went wrong'));
    expect(typeof result.message).toBe('string');
    expect(result.message.length).toBeGreaterThan(0);
  });
});

describe('KernelLanguage registry', () => {
  it('findLanguage returns python for "python"', () => {
    expect(findLanguage('python')).toBe(python);
  });

  it('findLanguage returns r for "r"', () => {
    expect(findLanguage('r')).toBe(r);
  });

  it('findLanguage returns undefined for unknown ids', () => {
    expect(findLanguage('cobol')).toBeUndefined();
  });

  it('matchLanguage picks python for a python session', () => {
    expect(matchLanguage({ languageId: 'python' })).toBe(python);
  });

  it('matchLanguage picks r for an r session', () => {
    expect(matchLanguage({ languageId: 'r' })).toBe(r);
  });

  it('matchLanguage returns undefined for an unrecognised session', () => {
    expect(matchLanguage({ languageId: 'ruby' })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// R KernelLanguage implementation
// ---------------------------------------------------------------------------

describe('KernelLanguage interface — R implementation', () => {
  it('has id = "r"', () => {
    expect(r.id).toBe('r');
  });

  it('matchesSession returns true for languageId r', () => {
    expect(r.matchesSession({ languageId: 'r' })).toBe(true);
  });

  it('matchesSession returns false for python and other languageIds', () => {
    expect(r.matchesSession({ languageId: 'python' })).toBe(false);
    expect(r.matchesSession({ languageId: 'javascript' })).toBe(false);
  });

  it('helperPath returns a path that includes the R helper filename', () => {
    const p = r.helperPath({ fsPath: '/ext' });
    expect(path.basename(p)).toBe('positron_atlas_kernel.R');
    expect(p).toContain('r');
  });

  it('bootstrapCode loads the helper into a private env', () => {
    const helperPath = '/some/path/positron_atlas_kernel.R';
    const code = r.bootstrapCode(helperPath, '1.2.3');
    expect(code).toContain(helperPath);
    expect(code).toContain('1.2.3');
    expect(code).toContain('.positron_atlas_env');
    expect(code).toContain('sys.source');
    expect(code).toContain('baseenv');
  });

  it('bootstrapCode emits a clear error when jsonlite is missing', () => {
    const code = r.bootstrapCode('/path/kernel.R', '0.1.0');
    expect(code).toContain('jsonlite');
    expect(code).toContain('install.packages');
  });

  it('cleanupAllCode calls cleanup_all if present', () => {
    const code = r.cleanupAllCode();
    expect(code).toContain('cleanup_all');
    expect(code).toContain('.positron_atlas_env');
  });

  it('callCode embeds fn name and JSON-encoded args', () => {
    const code = r.callCode('ping', []);
    expect(code).toContain('ping');
    expect(code).toContain('.positron_atlas_env');
    expect(code).toContain('jsonlite::fromJSON');
    expect(code).toContain('do.call');
  });

  it('callCode falls back gracefully when helper is not loaded', () => {
    const code = r.callCode('ping', []);
    expect(code).toContain('__not_loaded__');
  });

  it('callCode encodes double quotes safely', () => {
    const code = r.callCode('describe', ['say "hello"']);
    // Raw double quote must not appear unescaped in the R string literal.
    // After the payload wrapper quotes, the raw form would be: "say "hello"" — invalid.
    // We check that the raw string does NOT appear verbatim in the generated code.
    expect(code).not.toMatch(/say "hello"/);
  });

  it('callCode encodes backslashes safely', () => {
    const code = r.callCode('describe', ['C:\\Users\\name']);
    // A raw Windows path would appear as C:\Users\name — unsafe in R strings.
    expect(code).not.toContain('C:\\Users\\name');
  });

  it('callCode encodes newlines and unicode safely', () => {
    const code = r.callCode('describe', ['line1\nline2', '中文']);
    // The code is multi-line R, so literal newlines exist as code structure.
    // But the JSON payload R string literal must not contain a raw (un-escaped) newline
    // inside the string content. The \n in the arg becomes \\n in JSON, then \\n in R.
    // We verify by checking the generated R string literal does not contain a literal
    // newline within the double-quoted payload (search for newline between the quotes).
    const payloadMatch = code.match(/"(\[.*\])"/s);
    expect(payloadMatch).not.toBeNull();
    expect(payloadMatch![1]).not.toContain('\n');
    expect(code).toContain('中文'); // unicode is safe in R strings as-is
  });

  it('viewFrameCode uses View()', () => {
    const code = r.viewFrameCode('my_df');
    expect(code).toBe('View(my_df)');
  });

  it('isValidExpression accepts R identifier forms', () => {
    expect(r.isValidExpression('df')).toBe(true);
    expect(r.isValidExpression('my.df')).toBe(true);
    expect(r.isValidExpression('.hidden')).toBe(true);
    expect(r.isValidExpression('df$col')).toBe(true);
    expect(r.isValidExpression('df$col$nested')).toBe(true);
    expect(r.isValidExpression('df[["name"]]')).toBe(true);
    expect(r.isValidExpression("df[['name']]")).toBe(true);
    expect(r.isValidExpression('df[[1]]')).toBe(true);
    expect(r.isValidExpression('pkg::obj')).toBe(true);
    expect(r.isValidExpression('pkg::obj$col')).toBe(true);
    expect(r.isValidExpression('pkg::obj[["col"]]')).toBe(true);
  });

  it('isValidExpression rejects calls, operators, semicolons, backticks, assignment', () => {
    expect(r.isValidExpression('')).toBe(false);
    expect(r.isValidExpression('system("ls")')).toBe(false);
    expect(r.isValidExpression('1 + 1')).toBe(false);
    expect(r.isValidExpression('df; system("ls")')).toBe(false);
    expect(r.isValidExpression('get("df")')).toBe(false);
    expect(r.isValidExpression('`df`')).toBe(false);
    expect(r.isValidExpression('df <- 1')).toBe(false);
    expect(r.isValidExpression('df[1,]')).toBe(false);
    expect(r.isValidExpression('_bad')).toBe(false);
  });

  it('parseError extracts message from a plain R error object (not an Error instance)', () => {
    // Mimics the evaluateCode error shape from R sessions (plain JS object).
    const rError = { code: 'ERROR', data: null, message: 'object not found', name: 'RuntimeError' };
    const result = r.parseError(rError);
    expect(result.message).toBe('object not found');
  });

  it('parseError handles Error instances', () => {
    const result = r.parseError(new Error('timeout'));
    expect(result.message).toBe('timeout');
  });
});

// ---------------------------------------------------------------------------
// rStr escaping
// ---------------------------------------------------------------------------

describe('rStr — R string literal escaping', () => {
  it('wraps in double quotes', () => {
    expect(rStr('hello')).toBe('"hello"');
  });

  it('escapes double quotes', () => {
    expect(rStr('say "hello"')).toBe('"say \\"hello\\""');
  });

  it('escapes backslashes before double quotes', () => {
    // Important: backslash must be escaped before the quote escape.
    expect(rStr('C:\\path')).toBe('"C:\\\\path"');
  });

  it('round-trips JSON.stringify output safely', () => {
    // This is the main use case: a JSON payload is embedded in R code.
    const args = ['col "name"', 'C:\\Users\\name', 'line1\nline2'];
    const payload = JSON.stringify(args);
    const rLiteral = rStr(payload);
    // The R literal must start and end with double quote.
    expect(rLiteral.startsWith('"')).toBe(true);
    expect(rLiteral.endsWith('"')).toBe(true);
    // No unescaped double quotes inside (would break the R string literal).
    const inner = rLiteral.slice(1, -1);
    // All double quotes must be preceded by backslash.
    // Find unescaped " — count \" vs raw "
    const unescaped = inner.replace(/\\"/g, '').match(/"/g);
    expect(unescaped).toBeNull();
  });
});
