/**
 * B3+S2: Image path security tests for src/extension/images.ts.
 *
 * Tests:
 *   1. isInsideWorkspace — containment using path.relative
 *   2. checkMagicBytes   — raster format magic-byte checks
 *   3. symlink containment — realpath unmasks in-workspace symlinks pointing outside
 *
 * To confirm these tests fail without the fix, replace isInsideWorkspace with the
 * old 'startsWith' check: the '/proj-evil' sibling case would incorrectly pass.
 */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isInsideWorkspace, checkMagicBytes } from '../src/extension/imageUtils';

describe('isInsideWorkspace', () => {
  const ws = '/workspace/proj';

  it('accepts a file directly inside the workspace', () => {
    expect(isInsideWorkspace('/workspace/proj/data/img.png', ws)).toBe(true);
  });

  it('accepts a nested file inside the workspace', () => {
    expect(isInsideWorkspace('/workspace/proj/a/b/c/img.jpg', ws)).toBe(true);
  });

  it('rejects the workspace root itself (not strictly inside)', () => {
    expect(isInsideWorkspace('/workspace/proj', ws)).toBe(false);
  });

  it('rejects a sibling directory (/proj-evil attack)', () => {
    // Old 'startsWith' check would let /workspace/proj-evil pass because
    // it starts with /workspace/proj.
    expect(isInsideWorkspace('/workspace/proj-evil/file.png', ws)).toBe(false);
  });

  it('rejects an absolute path outside workspace', () => {
    expect(isInsideWorkspace('/etc/passwd', ws)).toBe(false);
    expect(isInsideWorkspace('/home/user/.ssh/id_rsa', ws)).toBe(false);
  });

  it('rejects a path that escapes via ..', () => {
    // Resolved: /workspace/proj/../other/file.png → /workspace/other/file.png
    expect(isInsideWorkspace('/workspace/other/file.png', ws)).toBe(false);
  });

  it('returns false when workspace root is empty', () => {
    expect(isInsideWorkspace('/any/path', '')).toBe(false);
  });
});

describe('symlink containment (realpath)', () => {
  it('detects an in-workspace symlink pointing to an outside file as outside', async () => {
    // Set up: a workspace dir and a separate "outside" dir.
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-outside-'));
    const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-ws-'));
    try {
      // Create a PNG file outside the workspace.
      const target = path.join(outside, 'secret.png');
      await fs.writeFile(target, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      // Create a symlink inside the workspace that points to the outside file.
      const symlink = path.join(ws, 'looks-inside.png');
      await fs.symlink(target, symlink);

      // Lexical check passes (the symlink path IS inside ws) — this is the gap we fix.
      expect(isInsideWorkspace(symlink, ws)).toBe(true);

      // After fs.realpath() the real target is outside — this is what copyLocal now does.
      const realSymlink = await fs.realpath(symlink);
      const realWs = await fs.realpath(ws);
      expect(isInsideWorkspace(realSymlink, realWs)).toBe(false);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
      await fs.rm(ws, { recursive: true, force: true });
    }
  });
});

describe('checkMagicBytes', () => {
  it('accepts a valid PNG', () => {
    const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(checkMagicBytes(buf, 'png')).toBe(true);
  });

  it('rejects a non-PNG with .png extension', () => {
    // A file starting with "GIF8" claiming to be PNG
    const buf = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    expect(checkMagicBytes(buf, 'png')).toBe(false);
  });

  it('accepts a valid JPEG', () => {
    const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(checkMagicBytes(buf, 'jpg')).toBe(true);
    expect(checkMagicBytes(buf, 'jpeg')).toBe(true);
  });

  it('rejects a non-JPEG with .jpg extension (e.g. ~/.ssh/id_rsa starting with "----")', () => {
    const buf = Buffer.from('-----BEGIN RSA PRIVATE KEY-----');
    expect(checkMagicBytes(buf, 'jpg')).toBe(false);
  });

  it('accepts a valid GIF', () => {
    const buf = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // GIF89a
    expect(checkMagicBytes(buf, 'gif')).toBe(true);
  });

  it('accepts a valid WebP', () => {
    const buf = Buffer.alloc(12);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(100, 4);
    buf.write('WEBP', 8, 'ascii');
    expect(checkMagicBytes(buf, 'webp')).toBe(true);
  });

  it('rejects a fake WebP (wrong RIFF header)', () => {
    const buf = Buffer.alloc(12);
    buf.write('JUNK', 0, 'ascii');
    buf.write('WEBP', 8, 'ascii');
    expect(checkMagicBytes(buf, 'webp')).toBe(false);
  });

  it('accepts a valid BMP', () => {
    const buf = Buffer.from([0x42, 0x4d, 0x00, 0x00]);
    expect(checkMagicBytes(buf, 'bmp')).toBe(true);
  });

  it('accepts SVG without magic bytes (text format)', () => {
    const buf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(checkMagicBytes(buf, 'svg')).toBe(true);
  });

  it('rejects a buffer that is too short', () => {
    expect(checkMagicBytes(Buffer.from([0x89, 0x50]), 'png')).toBe(false);
  });
});
