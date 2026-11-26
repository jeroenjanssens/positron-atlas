import { describe, expect, it } from 'vitest';
import { detectZone, computeDragRange, ZONE_CURSOR, HIT_PX, type DragStart } from '../src/webview/atlas/histBrush';

// ---- detectZone -------------------------------------------------------------

describe('detectZone', () => {
  // loX=50, hiX=150, hitPx=6
  const lo = 50;
  const hi = 150;

  it('returns "new" outside the selection', () => {
    expect(detectZone(0, lo, hi)).toBe('new');
    expect(detectZone(10, lo, hi)).toBe('new');
    expect(detectZone(200, lo, hi)).toBe('new');
  });

  it('returns "lo" within HIT_PX of the lo handle', () => {
    expect(detectZone(lo - HIT_PX, lo, hi)).toBe('lo');
    expect(detectZone(lo, lo, hi)).toBe('lo');
    expect(detectZone(lo + HIT_PX, lo, hi)).toBe('lo');
  });

  it('returns "hi" within HIT_PX of the hi handle', () => {
    expect(detectZone(hi - HIT_PX, lo, hi)).toBe('hi');
    expect(detectZone(hi, lo, hi)).toBe('hi');
    expect(detectZone(hi + HIT_PX, lo, hi)).toBe('hi');
  });

  it('returns "move" strictly inside (past both hit zones)', () => {
    expect(detectZone(lo + HIT_PX + 1, lo, hi)).toBe('move');
    expect(detectZone(100, lo, hi)).toBe('move');
    expect(detectZone(hi - HIT_PX - 1, lo, hi)).toBe('move');
  });

  it('just outside the hit zone boundary is "new"', () => {
    expect(detectZone(lo - HIT_PX - 1, lo, hi)).toBe('new');
    expect(detectZone(hi + HIT_PX + 1, lo, hi)).toBe('new');
  });

  it('narrow selection: both handles within hitPx — prefers the nearer one', () => {
    // loX=100, hiX=108, hitPx=6 → selection width = 8px < 2*hitPx
    // x=102: dLo=2, dHi=6 → 'lo'
    expect(detectZone(102, 100, 108, 6)).toBe('lo');
    // x=106: dLo=6, dHi=2 → 'hi'
    expect(detectZone(106, 100, 108, 6)).toBe('hi');
    // x=104 (exact midpoint): dLo=4, dHi=4 → tie → 'lo' (lo wins tie)
    expect(detectZone(104, 100, 108, 6)).toBe('lo');
  });

  it('very narrow (width=0): same position → lo wins tie', () => {
    expect(detectZone(50, 50, 50, 6)).toBe('lo');
  });

  it('custom hitPx for touch', () => {
    // With hitPx=12, a point 10px outside the handle is still 'lo'
    expect(detectZone(lo - 10, lo, hi, 12)).toBe('lo');
    // With default hitPx=6 it would be 'new'
    expect(detectZone(lo - 10, lo, hi, 6)).toBe('new');
  });
});

// ---- ZONE_CURSOR ------------------------------------------------------------

describe('ZONE_CURSOR', () => {
  it('maps lo/hi to ew-resize, move to grab, new to crosshair', () => {
    expect(ZONE_CURSOR.lo).toBe('ew-resize');
    expect(ZONE_CURSOR.hi).toBe('ew-resize');
    expect(ZONE_CURSOR.move).toBe('grab');
    expect(ZONE_CURSOR.new).toBe('crosshair');
  });
});

// ---- computeDragRange -------------------------------------------------------

function mkState(overrides: Partial<DragStart> = {}): DragStart {
  return {
    zone: 'move',
    startVal: 5,
    startLo: 2,
    startHi: 8,
    dataLo: 0,
    dataHi: 10,
    ...overrides,
  };
}

describe('computeDragRange — lo zone', () => {
  it('moves the lo handle rightward', () => {
    const s = mkState({ zone: 'lo', startVal: 2, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, 4); // dVal = +2
    expect(lo).toBeCloseTo(4);
    expect(hi).toBeCloseTo(8);
  });

  it('clamps lo at data min', () => {
    const s = mkState({ zone: 'lo', startVal: 2, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, -5); // tries to go to -3
    expect(lo).toBeCloseTo(0); // clamped
    expect(hi).toBeCloseTo(8);
  });

  it('swaps when lo crosses hi', () => {
    const s = mkState({ zone: 'lo', startVal: 2, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, 9); // dVal = +7, newLo = 9 > startHi=8
    expect(lo).toBeCloseTo(8);
    expect(hi).toBeCloseTo(9);
  });

  it('swaps when lo crosses hi and clamps to data max', () => {
    const s = mkState({ zone: 'lo', startVal: 2, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, 15); // dVal = +13, newLo would be 15, clamped to 10
    expect(lo).toBeCloseTo(8);
    expect(hi).toBeCloseTo(10);
  });
});

describe('computeDragRange — hi zone', () => {
  it('moves the hi handle leftward', () => {
    const s = mkState({ zone: 'hi', startVal: 8, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, 6); // dVal = -2
    expect(lo).toBeCloseTo(2);
    expect(hi).toBeCloseTo(6);
  });

  it('clamps hi at data max', () => {
    const s = mkState({ zone: 'hi', startVal: 8, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, 15); // tries to go to 15
    expect(lo).toBeCloseTo(2);
    expect(hi).toBeCloseTo(10); // clamped
  });

  it('swaps when hi crosses lo', () => {
    const s = mkState({ zone: 'hi', startVal: 8, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, 1); // dVal = -7, newHi = 1 < startLo=2
    expect(lo).toBeCloseTo(1);
    expect(hi).toBeCloseTo(2);
  });

  it('swaps when hi crosses lo and clamps to data min', () => {
    const s = mkState({ zone: 'hi', startVal: 8, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, -5); // dVal = -13, newHi would be -5, clamped to 0
    expect(lo).toBeCloseTo(0);
    expect(hi).toBeCloseTo(2);
  });
});

describe('computeDragRange — move zone (edge-shrink, C3)', () => {
  it('translates both handles', () => {
    const s = mkState({ zone: 'move', startVal: 5, startLo: 2, startHi: 8 });
    const [lo, hi] = computeDragRange(s, 7); // dVal = +2
    expect(lo).toBeCloseTo(4);
    expect(hi).toBeCloseTo(10);
  });

  it('shrinks selection when moving past hi edge (C3 edge-shrink)', () => {
    const s = mkState({ zone: 'move', startVal: 5, startLo: 2, startHi: 8 });
    // dVal = +4: newLo = 6 (not clamped), newHi = 12 → clamped to 10
    const [lo, hi] = computeDragRange(s, 9); // currentVal=9, dVal=+4
    expect(lo).toBeCloseTo(6);
    expect(hi).toBeCloseTo(10); // clamped
  });

  it('shrinks selection when moving past lo edge (C3 edge-shrink)', () => {
    const s = mkState({ zone: 'move', startVal: 5, startLo: 2, startHi: 8 });
    // dVal = -4: newLo = -2 → clamped to 0, newHi = 4
    const [lo, hi] = computeDragRange(s, 1); // currentVal=1, dVal=-4
    expect(lo).toBeCloseTo(0); // clamped
    expect(hi).toBeCloseTo(4);
  });

  it('fully against one edge — both clamp to same value (zero-width)', () => {
    const s = mkState({ zone: 'move', startVal: 5, startLo: 2, startHi: 8 });
    // dVal = -8: newLo = -6 → 0, newHi = 0 → 0
    const [lo, hi] = computeDragRange(s, -3); // dVal = -8
    expect(lo).toBeCloseTo(0);
    expect(hi).toBeCloseTo(0);
  });
});

describe('computeDragRange — new zone', () => {
  it('creates a range from startVal to currentVal', () => {
    const s = mkState({ zone: 'new', startVal: 3 });
    const [lo, hi] = computeDragRange(s, 7);
    expect(lo).toBeCloseTo(3);
    expect(hi).toBeCloseTo(7);
  });

  it('handles right-to-left drag (swaps anchor and current)', () => {
    const s = mkState({ zone: 'new', startVal: 7 });
    const [lo, hi] = computeDragRange(s, 3);
    expect(lo).toBeCloseTo(3);
    expect(hi).toBeCloseTo(7);
  });

  it('clamps both endpoints to data range', () => {
    const s = mkState({ zone: 'new', startVal: -5 });
    const [lo, hi] = computeDragRange(s, 15);
    expect(lo).toBeCloseTo(0);
    expect(hi).toBeCloseTo(10);
  });

  it('single-point drag (zero-width range)', () => {
    const s = mkState({ zone: 'new', startVal: 5 });
    const [lo, hi] = computeDragRange(s, 5);
    expect(lo).toBeCloseTo(5);
    expect(hi).toBeCloseTo(5);
  });
});

describe('computeDragRange — clamping in all zones', () => {
  it('never returns values outside [dataLo, dataHi]', () => {
    const zones: DragStart['zone'][] = ['lo', 'hi', 'move', 'new'];
    for (const zone of zones) {
      const s = mkState({ zone, startVal: 5, startLo: 2, startHi: 8 });
      for (const curVal of [-100, -0.001, 0, 10, 10.001, 100]) {
        const [lo, hi] = computeDragRange(s, curVal);
        expect(lo).toBeGreaterThanOrEqual(0);
        expect(hi).toBeLessThanOrEqual(10);
        expect(lo).toBeLessThanOrEqual(hi);
      }
    }
  });
});
