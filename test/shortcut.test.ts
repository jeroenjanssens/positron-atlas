import { describe, expect, it } from 'vitest';
import { keyPlatform, shortcutLabel } from '../src/webview/input/shortcut';

describe('shortcutLabel', () => {
  it('formats the default key for the platform', () => {
    expect(shortcutLabel('view.toggleGrid', 'mac', null)).toBe('⌘G');
    expect(shortcutLabel('view.toggleGrid', 'win', null)).toBe('Ctrl+G');
    expect(shortcutLabel('edit.redo', 'mac', null)).toBe('⌘⇧Z');
    expect(shortcutLabel('view.reset', 'linux', null)).toBe('R');
  });

  it("prefers the user's own keybinding", () => {
    const user = [{ command: 'positronAtlas.nav.view.reset', key: 'ctrl+shift+f' }];
    expect(shortcutLabel('view.reset', 'linux', user)).toBe('Ctrl+Shift+F');
    expect(shortcutLabel('view.top', 'linux', user)).toBe('1');
  });

  it('returns shortcut keys added in I1', () => {
    // tool.pan → V, tool.lasso → L, etc.
    expect(shortcutLabel('tool.pan', 'mac', null)).toBe('V');
    expect(shortcutLabel('tool.lasso', 'mac', null)).toBe('L');
    expect(shortcutLabel('view.toggle3D', 'mac', null)).toBe('D');
    expect(shortcutLabel('view.toggleFullScreen', 'mac', null)).toBe('⇧F');
  });

  it('is null for actions without a shortcut', () => {
    expect(shortcutLabel('no.such.action', 'mac', null)).toBeNull();
    expect(shortcutLabel('select.all', 'mac', null)).toBeNull();
  });

  it('maps Node platforms', () => {
    expect(keyPlatform('darwin')).toBe('mac');
    expect(keyPlatform('win32')).toBe('win');
    expect(keyPlatform('linux')).toBe('linux');
  });
});
