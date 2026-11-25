/**
 * Cross-check that BINDINGS in src/webview/input/bindings.ts, the positronAtlas.nav.*
 * commands in package.json, and the package.json keybindings are all consistent.
 *
 * Rules checked:
 *  1. Every unique actionId in BINDINGS has a matching positronAtlas.nav.<actionId> command.
 *  2. Every positronAtlas.nav.* command corresponds to an actionId in BINDINGS.
 *  3. Every positronAtlas.nav.* keybinding targets a command that exists in the commands list.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BINDINGS } from '../src/webview/input/bindings';

const root = resolve(__dirname, '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

/** Unique actionIds from bindings.ts (duplicates exist for multi-key / multi-preset entries). */
const bindingActionIds: Set<string> = new Set(BINDINGS.map((b) => b.actionId));

/** All contributed commands that start with positronAtlas.nav. */
const navCommands: string[] = (pkg.contributes.commands as { command: string }[])
  .map((c) => c.command)
  .filter((id) => id.startsWith('positronAtlas.nav.'));

/** The suffix after positronAtlas.nav. for each command. */
const navCommandSuffixes: Set<string> = new Set(
  navCommands.map((id) => id.replace(/^positronAtlas\.nav\./, '')),
);

/** All positronAtlas.nav.* keybinding commands. */
const navKeybindingCommands: string[] = (pkg.contributes.keybindings as { command: string }[])
  .map((k) => k.command)
  .filter((id) => id.startsWith('positronAtlas.nav.'));

describe('BINDINGS ↔ package.json commands (both directions)', () => {
  it('every actionId in bindings.ts has a positronAtlas.nav.<actionId> command', () => {
    for (const actionId of bindingActionIds) {
      expect(
        navCommandSuffixes.has(actionId),
        `bindings.ts actionId '${actionId}' has no matching positronAtlas.nav.${actionId} command in package.json`,
      ).toBe(true);
    }
  });

  it('every positronAtlas.nav.* command has a matching actionId in bindings.ts', () => {
    for (const suffix of navCommandSuffixes) {
      expect(
        bindingActionIds.has(suffix),
        `package.json command 'positronAtlas.nav.${suffix}' has no matching actionId in bindings.ts`,
      ).toBe(true);
    }
  });
});

describe('BINDINGS ↔ package.json keybindings', () => {
  it('every positronAtlas.nav.* keybinding targets a contributed command', () => {
    const contributedSet = new Set(navCommands);
    for (const cmd of navKeybindingCommands) {
      expect(
        contributedSet.has(cmd),
        `keybinding command '${cmd}' is not in the contributes.commands list`,
      ).toBe(true);
    }
  });

  it('every positronAtlas.nav.* keybinding command has an actionId in bindings.ts', () => {
    for (const cmd of navKeybindingCommands) {
      const suffix = cmd.replace(/^positronAtlas\.nav\./, '');
      expect(
        bindingActionIds.has(suffix),
        `keybinding '${cmd}' has no matching actionId in bindings.ts`,
      ).toBe(true);
    }
  });
});
