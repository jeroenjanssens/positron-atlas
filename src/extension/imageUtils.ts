/**
 * Pure image-path utilities (B3+S2) — no VS Code dependency so vitest can import them directly.
 */

import * as path from 'node:path';

/** Allowed image file extensions for local paths. */
export const ALLOWED_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg']);

/**
 * Return true if `resolved` is strictly inside `wsRoot` (using path.relative).
 * Rejects sibling directories like /workspace-evil when workspace is /workspace.
 * Uses path.relative instead of 'startsWith' to avoid prefix confusion.
 */
export function isInsideWorkspace(resolved: string, wsRoot: string): boolean {
  if (!wsRoot) return false;
  const rel = path.relative(wsRoot, resolved);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Check that a buffer's magic bytes match its declared raster image format.
 * SVG is a text format; it is accepted without a magic-byte check.
 */
export function checkMagicBytes(buf: Buffer, ext: string): boolean {
  if (ext === 'svg') return true;
  if (buf.length < 4) return false;
  switch (ext) {
    case 'png':
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    case 'jpg':
    case 'jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'gif':
      return buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46; // "GIF"
    case 'webp':
      return (
        buf.length >= 12 &&
        buf[0] === 0x52 &&
        buf[1] === 0x49 &&
        buf[2] === 0x46 &&
        buf[3] === 0x46 && // "RIFF"
        buf[8] === 0x57 &&
        buf[9] === 0x45 &&
        buf[10] === 0x42 &&
        buf[11] === 0x50 // "WEBP"
      );
    case 'bmp':
      return buf[0] === 0x42 && buf[1] === 0x4d; // "BM"
    default:
      return true;
  }
}
