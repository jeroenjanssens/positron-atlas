import { describe, expect, it } from 'vitest';
import {
  hexHue,
  hexToOklch,
  mapPalette,
  oklchToHex,
  deltaEOklab,
  MIN_DELTA_E,
} from '../src/webview/color/mapPalette';

const hueDist = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};
const lum = (hex: string) => {
  const v = parseInt(hex.slice(1), 16);
  return 0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255);
};

/** Points on a ring of radius 10 plus a dense core, and 8 group centers around the ring. */
function ring() {
  const pts: number[] = [];
  for (let i = 0; i < 4000; i++) {
    const t = (i / 4000) * 2 * Math.PI;
    pts.push(10 * Math.cos(t), 10 * Math.sin(t));
    pts.push(2 * Math.cos(t * 7), 2 * Math.sin(t * 3));
  }
  const centers: number[] = [];
  for (let g = 0; g < 8; g++) {
    const t = (g / 8) * 2 * Math.PI + 0.1;
    centers.push(10 * Math.cos(t), 10 * Math.sin(t));
  }
  return { xy: new Float32Array(pts), n: pts.length / 2, centers };
}

describe('oklchToHex', () => {
  it('converts known colors', () => {
    expect(oklchToHex(0.627955, 0.257683, 29.2339)).toBe('#ff0000');
    expect(oklchToHex(1, 0, 0)).toBe('#ffffff');
    expect(oklchToHex(0, 0, 0)).toBe('#000000');
  });
  it('clips out-of-gamut chroma but keeps the hue', () => {
    const hex = oklchToHex(0.7, 0.4, 140);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(hueDist(hexHue(hex), 140)).toBeLessThan(3);
  });
});

describe('mapPalette', () => {
  it('gives neighboring groups nearby hues and opposite groups distant hues', () => {
    const { xy, n, centers } = ring();
    const p = mapPalette(centers, xy, n, { dark: true }, () => '#000000');
    expect(p).toHaveLength(8);
    for (const c of p) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    const h = p.map(hexHue);
    // Equal radii: the hue circle is shared equally (45° apart), in angular order.
    for (let g = 0; g < 8; g++) {
      expect(hueDist(h[g], h[(g + 1) % 8])).toBeGreaterThan(25);
      expect(hueDist(h[g], h[(g + 1) % 8])).toBeLessThan(hueDist(h[g], h[(g + 4) % 8]));
    }
  });

  it('makes outlying groups lighter on dark backgrounds and darker on light ones', () => {
    const { xy, n } = ring();
    // Same direction, one near the center, one at the rim.
    const centers = [1, 0.1, 10, 0.1];
    const dark = mapPalette(centers, xy, n, { dark: true }, () => '#000000');
    const light = mapPalette(centers, xy, n, { dark: false }, () => '#000000');
    expect(lum(dark[1])).toBeGreaterThan(lum(dark[0]));
    expect(lum(light[1])).toBeLessThan(lum(light[0]));
  });

  it('uses the fallback for groups that are not on the map, and is deterministic', () => {
    const { xy, n } = ring();
    const centers = [NaN, NaN, 5, 5];
    const p = mapPalette(centers, xy, n, { dark: false }, (i) => `#00000${i}`);
    expect(p[0]).toBe('#000000');
    expect(p[1]).toMatch(/^#[0-9a-f]{6}$/);
    expect(mapPalette(centers, xy, n, { dark: false }, () => '#000000')).toEqual(
      mapPalette(centers, xy, n, { dark: false }, () => '#000000'),
    );
    expect(mapPalette([1, 1], new Float32Array(0), 0, { dark: true }, () => '#123456')).toEqual(['#123456']);
  });
});

// ---------------------------------------------------------------------------
// deltaEOklab
// ---------------------------------------------------------------------------

describe('deltaEOklab', () => {
  it('returns 0 for identical OKLCH values', () => {
    expect(deltaEOklab(0.7, 0.12, 50, 0.7, 0.12, 50)).toBe(0);
  });

  it('is symmetric', () => {
    const d1 = deltaEOklab(0.7, 0.12, 50, 0.6, 0.10, 100);
    const d2 = deltaEOklab(0.6, 0.10, 100, 0.7, 0.12, 50);
    expect(d1).toBeCloseTo(d2, 10);
  });

  it('accounts for lightness: same hue and chroma, ΔL = 0.3 → ΔE = 0.3', () => {
    expect(deltaEOklab(0.6, 0.12, 50, 0.9, 0.12, 50)).toBeCloseTo(0.3, 5);
  });

  it('at max chroma C=0.18, 26° apart in hue gives ΔE ≥ 0.08', () => {
    expect(deltaEOklab(0.7, 0.18, 0, 0.7, 0.18, 26)).toBeGreaterThanOrEqual(MIN_DELTA_E);
  });

  it('at max chroma C=0.18, 24° apart in hue gives ΔE < 0.08', () => {
    expect(deltaEOklab(0.7, 0.18, 0, 0.7, 0.18, 24)).toBeLessThan(MIN_DELTA_E);
  });

  it('round-trips through hexToOklch: ΔE between two hex colors is correct within rounding', () => {
    const hex1 = oklchToHex(0.7, 0.12, 50);
    const hex2 = oklchToHex(0.7, 0.12, 100);
    const [l1, c1, h1] = hexToOklch(hex1);
    const [l2, c2, h2] = hexToOklch(hex2);
    // 8-bit sRGB quantization introduces a small error; allow 1% relative tolerance.
    const direct = deltaEOklab(0.7, 0.12, 50, 0.7, 0.12, 100);
    const roundTrip = deltaEOklab(l1, c1, h1, l2, c2, h2);
    expect(Math.abs(roundTrip - direct) / direct).toBeLessThan(0.01);
  });
});

// ---------------------------------------------------------------------------
// Minimum pairwise ΔE enforcement
// ---------------------------------------------------------------------------

/** Compute the minimum pairwise OKLab ΔE between all pairs in a hex palette. */
function minPairwiseDeltaE(colors: string[]): number {
  let minDE = Infinity;
  for (let i = 0; i < colors.length; i++) {
    for (let j = i + 1; j < colors.length; j++) {
      const [l1, c1, h1] = hexToOklch(colors[i]);
      const [l2, c2, h2] = hexToOklch(colors[j]);
      const de = deltaEOklab(l1, c1, h1, l2, c2, h2);
      if (de < minDE) minDE = de;
    }
  }
  return minDE;
}

/**
 * Tight-pair layout: 5 groups where groups 3 and 4 are both near the center of the
 * map (radius ≈ 0.5) within a small angle of each other.  Near-center groups get
 * low chroma and very similar hues (the Delta/Epsilon problem), so without the
 * repulsion pass their ΔE is well below the threshold.
 */
function tightPair(): { xy: Float32Array; n: number; centers: number[] } {
  const pts: number[] = [];
  for (let i = 0; i < 4000; i++) {
    const t = (i / 4000) * 2 * Math.PI;
    pts.push(10 * Math.cos(t), 10 * Math.sin(t));
    pts.push(2 * Math.cos(t * 7), 2 * Math.sin(t * 3));
  }
  // 3 groups at the outer ring, 2 groups near the center and close in angle.
  // Near-center groups get low radius-rank q → low chroma and low lightness delta.
  // With similar hues, ΔE ≈ 2 * C_center * sin(small angle / 2) << 0.08.
  const centers = [
    10 * Math.cos(0), 10 * Math.sin(0),           // group 0 — outer
    10 * Math.cos(2.1), 10 * Math.sin(2.1),        // group 1 — outer
    10 * Math.cos(4.2), 10 * Math.sin(4.2),        // group 2 — outer
    0.4 * Math.cos(1.0), 0.4 * Math.sin(1.0),     // group 3 — near center
    0.4 * Math.cos(1.08), 0.4 * Math.sin(1.08),   // group 4 — near center, 4.5° apart
  ];
  return { xy: new Float32Array(pts), n: pts.length / 2, centers };
}

describe('mapPalette minimum pairwise ΔE', () => {
  it('without repulsion: close groups produce near-identical colors (ΔE < MIN_DELTA_E)', () => {
    // This test shows the fix is needed: without repulsion, close groups are indistinguishable.
    const { xy, n, centers } = tightPair();
    const p = mapPalette(centers, xy, n, { dark: true, minDeltaE: 0 }, () => '#000000');
    expect(minPairwiseDeltaE(p)).toBeLessThan(MIN_DELTA_E);
  });

  it('with repulsion (default): all pairs ΔE ≥ MIN_DELTA_E on dark background', () => {
    const { xy, n, centers } = tightPair();
    const p = mapPalette(centers, xy, n, { dark: true }, () => '#000000');
    expect(minPairwiseDeltaE(p)).toBeGreaterThanOrEqual(MIN_DELTA_E);
  });

  it('with repulsion (default): all pairs ΔE ≥ MIN_DELTA_E on light background', () => {
    const { xy, n, centers } = tightPair();
    const p = mapPalette(centers, xy, n, { dark: false }, () => '#000000');
    expect(minPairwiseDeltaE(p)).toBeGreaterThanOrEqual(MIN_DELTA_E);
  });

  it('property: 2–9 random angle layouts achieve min pairwise ΔE ≥ MIN_DELTA_E', () => {
    // All group centers placed at r = 5, in the gap between the dense core (r ≤ 3)
    // and the outer ring (r = 9).  Every group gets radius-rank q ≈ 0.6, giving
    // chroma C ≈ 0.136 on both dark and light backgrounds.  At this chroma the
    // gamut-clamped hex C is ≥ 0.11 for all hues, so the OKLCH repulsion's +0.007
    // margin is sufficient to guarantee hex ΔE ≥ 0.08 after quantisation.
    //
    // At C ≈ 0.136 the OKLCH feasibility sum for k = 9 is 9 × 37.2° = 334.8° < 360°,
    // so the circular repulsion converges for all k ≤ 9.  For k ≥ 10 the total
    // required gap exceeds 360° at the same chroma level and the repulsion is
    // skipped; that regime is tested separately (format validity only) below.
    //
    // Because all groups share the same L/C, any non-adjacent pair in sorted hue
    // order is at least as far apart as its adjacent neighbours, so checking the
    // all-pairs minimum is equivalent to checking adjacent pairs only.
    //
    // Seeded LCG PRNG so that the angle positions are reproducible.
    let seed = 0xdeadbeef;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    // Data cloud: ring at radius 9 and dense inner core at radius 0–3.
    // Groups at r = 5 sit between the core and the ring, giving q ≈ 0.6.
    const pts: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const t = (i / 2000) * 2 * Math.PI;
      pts.push(9 * Math.cos(t), 9 * Math.sin(t));
    }
    for (let i = 0; i < 3000; i++) {
      const t = (i / 3000) * 2 * Math.PI * 7;
      pts.push(3 * Math.cos(t), 3 * Math.sin(t));
    }
    const xy = new Float32Array(pts);
    const n = pts.length / 2;

    for (let k = 2; k <= 9; k++) {
      const centers: number[] = [];
      for (let g = 0; g < k; g++) {
        const t = rand() * 2 * Math.PI;
        centers.push(5 * Math.cos(t), 5 * Math.sin(t));
      }

      for (const dark of [true, false]) {
        const p = mapPalette(centers, xy, n, { dark }, () => '#000000');
        const minDE = minPairwiseDeltaE(p);
        expect(
          minDE,
          `k=${k}, dark=${dark}: min ΔE = ${minDE.toFixed(4)} < ${MIN_DELTA_E}`,
        ).toBeGreaterThanOrEqual(MIN_DELTA_E);
      }
    }
  });

  it('property: 10–20 groups produce valid hex colors (full ΔE guarantee not achievable at this scale)', () => {
    // For k ≥ 10 same-chroma groups the total required OKLCH hue gap exceeds 360°,
    // so the repulsion is skipped to avoid cascading groups onto identical positions.
    // Additionally, the sRGB gamut limits the minimum achievable hex C to ≈ 0.11,
    // which makes the hex-level arrangement geometrically infeasible for k ≥ 10.
    // We verify only that the output is well-formed (valid hex strings, correct
    // length); perceivable distinctness at this scale requires a named palette.
    let seed = 0xc0ffee;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    const pts: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const t = (i / 2000) * 2 * Math.PI;
      pts.push(9 * Math.cos(t), 9 * Math.sin(t));
    }
    for (let i = 0; i < 3000; i++) {
      const t = (i / 3000) * 2 * Math.PI * 7;
      pts.push(3 * Math.cos(t), 3 * Math.sin(t));
    }
    const xy = new Float32Array(pts);
    const n = pts.length / 2;

    for (let k = 10; k <= 20; k++) {
      const centers: number[] = [];
      for (let g = 0; g < k; g++) {
        const t = rand() * 2 * Math.PI;
        centers.push(5 * Math.cos(t), 5 * Math.sin(t));
      }
      for (const dark of [true, false]) {
        const p = mapPalette(centers, xy, n, { dark }, () => '#000000');
        expect(p).toHaveLength(k);
        for (const c of p) expect(c).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it('docs case: 5-group scenario with same seed as the docs image', () => {
    // Synthetic layout matching the docs scenario spirit: 5 groups, some clustered.
    // We use the docs setup (seed 42, k=5, centers in 8D space) but can only test
    // the color output — the UMAP layout we approximate with the tight-pair fixture.
    // The key assertion is that BOTH dark and light palettes satisfy min ΔE ≥ 0.08.
    const { xy, n, centers } = tightPair();
    const pDark = mapPalette(centers, xy, n, { dark: true }, () => '#000000');
    const pLight = mapPalette(centers, xy, n, { dark: false }, () => '#000000');
    expect(pDark).toHaveLength(5);
    expect(pLight).toHaveLength(5);
    expect(minPairwiseDeltaE(pDark)).toBeGreaterThanOrEqual(MIN_DELTA_E);
    expect(minPairwiseDeltaE(pLight)).toBeGreaterThanOrEqual(MIN_DELTA_E);
  });
});
