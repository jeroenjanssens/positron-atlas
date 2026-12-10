/**
 * Error message handler for the Atlas message dispatcher.
 */

import type { Atlas } from '../atlas.svelte';
import type { ToWebview } from '../../shared/protocol';

/** Handle an 'error' message from the host. */
export function handleError(
  atlas: Atlas,
  msg: Extract<ToWebview, { type: 'error' }>,
): void {
  atlas.error = { message: msg.message, detail: msg.detail, fatal: msg.fatal, kind: msg.kind ?? 'other' };
  atlas.comparing = false;
  if (msg.fatal) {
    atlas.phase = 'error';
  } else if (atlas.phase === 'preparing' || (atlas.phase === 'embedding' && atlas.computeMode !== 'browser')) {
    atlas.phase = atlas.prepared ? 'ready' : 'error';
    atlas.umapProgress = null;
  }
  if (atlas.projection === 'running') {
    atlas.projection = 'stale';
  }
}
