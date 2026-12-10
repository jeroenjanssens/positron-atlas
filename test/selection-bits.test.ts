/**
 * Tests for the bit-packing helpers used by selection.ts (src/webview/select/lasso.ts).
 *
 * lasso.test.ts covers the basic packBits behaviour. This file adds:
 *   - n not divisible by 8 (1, 7, 9, 17 …): trailing bits do not corrupt adjacent bytes
 *   - empty mask (all zeros) round-trip
 *   - full mask (all ones) round-trip
 *   - anchor-to-row mapping via invertSelection with a scope array
 */
import { describe, expect, it } from 'vitest';
import { asByteMask, packBits, unpackBits, countSelected, invertSelection } from '../src/webview/select/lasso';

// ---------------------------------------------------------------------------
// packBits — edge sizes
// ---------------------------------------------------------------------------

describe('packBits — size edge cases', () => {
  it('n=1: single selected point → byte 1', () => {
    expect([...packBits(asByteMask(Uint8Array.from([1])))]).toEqual([1]);
  });

  it('n=1: single unselected point → byte 0', () => {
    expect([...packBits(asByteMask(Uint8Array.from([0])))]).toEqual([0]);
  });

  it('n=7: seven bits fit in one byte, MSB untouched', () => {
    // bits 0-6 all set → 0b01111111 = 127
    expect([...packBits(asByteMask(Uint8Array.from([1, 1, 1, 1, 1, 1, 1])))]).toEqual([127]);
  });

  it('n=8: eight bits fill exactly one byte', () => {
    // all set → 255
    expect([...packBits(asByteMask(Uint8Array.from([1, 1, 1, 1, 1, 1, 1, 1])))]).toEqual([255]);
  });

  it('n=9: ninth bit goes into second byte, low bit only', () => {
    // bits 0-7 set, bit 8 set → [255, 1]
    const mask = asByteMask(new Uint8Array(9).fill(1));
    expect([...packBits(mask)]).toEqual([255, 1]);
  });

  it('n=9: only bit 8 set → [0, 1]', () => {
    const mask = asByteMask(new Uint8Array(9));
    mask[8] = 1;
    expect([...packBits(mask)]).toEqual([0, 1]);
  });

  it('n=17: three bytes, correct layout', () => {
    // bits 0,8,16 → byte0=1, byte1=1, byte2=1
    const mask = asByteMask(new Uint8Array(17));
    mask[0] = 1;
    mask[8] = 1;
    mask[16] = 1;
    expect([...packBits(mask)]).toEqual([1, 1, 1]);
  });

  it('n not divisible by 8: trailing padding bits are zero', () => {
    // 10 points, only index 9 set → byte0=0, byte1=0b00000010=2
    const mask = asByteMask(new Uint8Array(10));
    mask[9] = 1;
    const packed = packBits(mask);
    expect(packed.length).toBe(2);
    expect(packed[0]).toBe(0);
    // bit 9 in the second byte: position 1 (index 9 & 7 = 1)
    expect(packed[1]).toBe(2); // 1 << 1
    // Upper 6 bits of packed[1] must be 0 (no phantom bits from outside n=10)
    expect(packed[1] & 0xfc).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// packBits — empty / full masks
// ---------------------------------------------------------------------------

describe('packBits — empty and full masks', () => {
  it('empty mask (all zeros) packs to all-zero bytes', () => {
    for (const n of [1, 7, 8, 9, 17, 100]) {
      const mask = asByteMask(new Uint8Array(n));
      const packed = packBits(mask);
      expect(
        packed.every((b) => b === 0),
        `n=${n}`,
      ).toBe(true);
    }
  });

  it('full mask (all ones) packs to expected bytes', () => {
    // n=8: all 255
    expect([...packBits(asByteMask(new Uint8Array(8).fill(1)))]).toEqual([255]);
    // n=16: [255, 255]
    expect([...packBits(asByteMask(new Uint8Array(16).fill(1)))]).toEqual([255, 255]);
    // n=10: byte0=255, byte1=0b11 (bits 8 and 9) = 3
    expect([...packBits(asByteMask(new Uint8Array(10).fill(1)))]).toEqual([255, 3]);
  });

  it('countSelected on empty mask is 0', () => {
    expect(countSelected(new Uint8Array(100))).toBe(0);
  });

  it('countSelected on full mask equals n', () => {
    expect(countSelected(new Uint8Array(100).fill(1))).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// invertSelection with scope (anchor-to-full-row mapping)
// ---------------------------------------------------------------------------

describe('invertSelection — anchor scope', () => {
  it('inverts only the rows that are in scope (the anchor rows)', () => {
    // 10 rows total; anchors are rows 0, 2, 5, 9
    const scope = Uint32Array.from([0, 2, 5, 9]);
    // Currently none selected → after invert all scope rows selected
    const result = invertSelection(null, 10, scope)!;
    expect(result).not.toBeNull();
    expect(result[0]).toBe(1); // in scope, was 0
    expect(result[2]).toBe(1); // in scope, was 0
    expect(result[5]).toBe(1); // in scope, was 0
    expect(result[9]).toBe(1); // in scope, was 0
    expect(result[1]).toBe(0); // not in scope
    expect(result[3]).toBe(0); // not in scope
  });

  it('inverts only scope rows; non-scope rows always 0', () => {
    const scope = Uint32Array.from([0, 1, 3]);
    // rows 0 and 1 are selected
    const mask = asByteMask(Uint8Array.from([1, 1, 0, 0, 0]));
    const result = invertSelection(mask, 5, scope)!;
    // scope rows: 0 (was 1 → 0), 1 (was 1 → 0), 3 (was 0 → 1)
    expect(result[0]).toBe(0);
    expect(result[1]).toBe(0);
    expect(result[2]).toBe(0); // non-scope
    expect(result[3]).toBe(1);
    expect(result[4]).toBe(0); // non-scope
  });

  it('returns null when inverting full scope (all scope rows already selected)', () => {
    const scope = Uint32Array.from([0, 1]);
    const mask = asByteMask(Uint8Array.from([1, 1, 0]));
    // Both scope rows selected; invert → both deselected → null
    expect(invertSelection(mask, 3, scope)).toBeNull();
  });

  it('invertSelection without scope is a full invert', () => {
    const mask = asByteMask(Uint8Array.from([1, 0, 0, 1]));
    const result = invertSelection(mask, 4)!;
    expect([...result]).toEqual([0, 1, 1, 0]);
  });
});

// ---------------------------------------------------------------------------
// ByteMask → packBits → BitMask → unpackBits round-trip
// ---------------------------------------------------------------------------

describe('ByteMask / BitMask round-trip', () => {
  it('unpackBits(packBits(mask), n) is identical to the original mask for n=1', () => {
    const original = asByteMask(Uint8Array.from([1]));
    expect([...unpackBits(packBits(original), 1)]).toEqual([...original]);
  });

  it('round-trips n=8 (exact byte boundary)', () => {
    const original = asByteMask(Uint8Array.from([1, 0, 1, 0, 1, 0, 1, 0]));
    expect([...unpackBits(packBits(original), 8)]).toEqual([...original]);
  });

  it('round-trips n=10 (trailing bits are trimmed)', () => {
    const original = asByteMask(new Uint8Array(10));
    for (let i = 0; i < 10; i++) original[i] = i % 3 === 0 ? 1 : 0;
    expect([...unpackBits(packBits(original), 10)]).toEqual([...original]);
  });

  it('round-trips n=100 (mixed pattern)', () => {
    const original = asByteMask(new Uint8Array(100));
    for (let i = 0; i < 100; i++) original[i] = i % 7 < 3 ? 1 : 0;
    expect([...unpackBits(packBits(original), 100)]).toEqual([...original]);
  });
});
