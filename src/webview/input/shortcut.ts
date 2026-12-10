/**
 * The keyboard shortcut of an action as shown to the user: the user's own binding from
 * keybindings.json when there is one, else the default, formatted for the platform.
 */
import { defaultKey, findBinding, formatKey, type BindingEntry } from './bindings';
export { formatKey };

export type KeyPlatform = 'mac' | 'win' | 'linux';

/** The platform names used by formatKey, from Node's process.platform. */
export function keyPlatform(platform: string): KeyPlatform {
  return platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : 'linux';
}

/** The raw key chord of an action ('cmd+z', 'r', …), or null when it has none. */
export function shortcutKey(
  entry: BindingEntry,
  platform: KeyPlatform,
  userKeybindings: ReadonlyArray<{ command: string; key: string }> | null | undefined,
): string | null {
  const override = userKeybindings?.find((kb) => kb.command === `positronAtlas.nav.${entry.actionId}`);
  return override ? override.key : defaultKey(entry, platform);
}

/** The formatted shortcut of an action ('⌘Z', 'Ctrl+Z', 'R'), or null when it has none. */
export function shortcutLabel(
  actionId: string,
  platform: KeyPlatform,
  userKeybindings: ReadonlyArray<{ command: string; key: string }> | null | undefined,
): string | null {
  const entry = findBinding(actionId as BindingEntry['actionId']);
  if (!entry) return null;
  const key = shortcutKey(entry, platform, userKeybindings);
  return key ? formatKey(key, platform) : null;
}

/**
 * The settings-search shortcut (Cmd/Ctrl+F) formatted for the given platform.
 * Returns '⌘F' on macOS and 'Ctrl+F' on Windows and Linux.
 */
export function settingsSearchShortcut(platform: KeyPlatform): string {
  return platform === 'mac' ? formatKey('cmd+f', 'mac') : formatKey('ctrl+f', platform);
}
