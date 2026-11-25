/**
 * Unit tests for KernelLanguage interface and the Python implementation.
 *
 * These tests run without vscode (using node:path in python.ts, not vscode.Uri.joinPath),
 * so they work in the vitest environment without module stubs.
 */
import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { python, findLanguage, matchLanguage } from '../src/extension/language/languages';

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

  it('findLanguage returns undefined for unknown ids', () => {
    expect(findLanguage('cobol')).toBeUndefined();
  });

  it('matchLanguage picks python for a python session', () => {
    expect(matchLanguage({ languageId: 'python' })).toBe(python);
  });

  it('matchLanguage returns undefined for an unrecognised session', () => {
    expect(matchLanguage({ languageId: 'ruby' })).toBeUndefined();
  });
});
