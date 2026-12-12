/**
 * VS Code configuration readers for Positron Atlas.
 * Extracted from atlasPanel.ts so sub-modules can import without circular dependencies.
 */
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { NavigationSettings, Settings, UserKeybinding } from '../shared/protocol';

export function readNavSettings(): NavigationSettings {
  const c = vscode.workspace.getConfiguration('positronAtlas.navigation');
  return {
    preset: c.get('preset', 'dataMap'),
    scrollGesture: c.get('scrollGesture', 'zoom'),
    zoomToCursor: c.get('zoomToCursor', true),
    invertZoom: c.get('invertZoom', false),
    emulateMiddleButton: c.get('emulateMiddleButton', false),
  };
}

export function readSettings(): Settings {
  const c = vscode.workspace.getConfiguration('positronAtlas');
  return {
    maxAnchors: c.get('maxAnchors', 100_000),
    maxAnchorsCpu: c.get('maxAnchorsCpu', 25_000),
    useWebGpu: c.get('useWebGpu', true),
    anchorBudget: c.get('anchorBudget', 10_000_000),
    defaultSamplePct: c.get('defaultSamplePct', 100),
    pcaEnabled: c.get('pcaEnabled', false),
    pcaAutoColumns: c.get('pcaAutoColumns', 100),
    pcaDims: c.get('pcaDims', 50),
    nativeCore: c.get('nativeCore', true),
    maxLazyRows: c.get('maxLazyRows', 10_000_000),
    neighborCacheMB: c.get('neighborCacheMB', 1024),
    cpuEngine: c.get('cpuEngine', 'kernel') as 'auto' | 'browser' | 'kernel',
    nav: readNavSettings(),
  };
}

/** Parse JSONC (JSON with comments and trailing commas). */
export function parseJsonc(raw: string): unknown {
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, '') // block comments
    .replace(/\/\/[^\n]*/g, '') // line comments
    .replace(/,\s*([}\]])/g, '$1'); // trailing commas
  return JSON.parse(stripped);
}

export async function readUserKeybindings(globalStorageUri: vscode.Uri): Promise<UserKeybinding[] | null> {
  try {
    const userDataDir = path.dirname(path.dirname(path.dirname(globalStorageUri.fsPath)));
    let raw: string | null = null;
    const defaultPath = path.join(userDataDir, 'User', 'keybindings.json');
    try {
      raw = await fs.readFile(defaultPath, 'utf8');
    } catch {
      try {
        const profilesDir = path.join(userDataDir, 'User', 'profiles');
        const entries = await fs.readdir(profilesDir);
        let bestMtime = 0;
        let bestPath = '';
        for (const entry of entries) {
          const candidate = path.join(profilesDir, entry, 'keybindings.json');
          try {
            const stat = await fs.stat(candidate);
            if (stat.mtimeMs > bestMtime) {
              bestMtime = stat.mtimeMs;
              bestPath = candidate;
            }
          } catch {
            /* skip */
          }
        }
        if (bestPath) raw = await fs.readFile(bestPath, 'utf8');
      } catch {
        /* no profiles */
      }
    }
    if (!raw) return null;
    const parsed: unknown = parseJsonc(raw);
    if (!Array.isArray(parsed)) return null;
    const result: UserKeybinding[] = [];
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as Record<string, unknown>).command === 'string' &&
        typeof (entry as Record<string, unknown>).key === 'string' &&
        String((entry as Record<string, unknown>).command).startsWith('positronAtlas.nav.')
      ) {
        result.push({
          command: (entry as Record<string, unknown>).command as string,
          key: (entry as Record<string, unknown>).key as string,
        });
      }
    }
    return result;
  } catch {
    return null;
  }
}
