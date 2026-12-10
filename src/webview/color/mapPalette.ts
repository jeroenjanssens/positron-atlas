// A categorical palette that follows the map (after DataMapPlot's palette_from_datamap):
// groups that sit close together on the map get related hues, and outlying groups get more
// chroma and contrast. Colors are made in OKLCH instead of CIECAM02 JCh.

/**
 * Minimum OKLab ΔE between any two assigned "Follows the map" colors.
 *
 * OKLab ΔE is the Euclidean distance in the OKLab perceptual color space.
 * A value of 0.08 is chosen because:
 *  - It is roughly equivalent to CIEDE2000 ≈ 8–10, a threshold widely used for
 *    "clearly distinct" categorical colors.
 *  - At the palette's maximum chroma (C = 0.18) and identical lightness,
 *    two colors 26° apart in hue reach ΔE ≈ 0.08 — a visually unambiguous gap.
 *  - For 10 categories at minimum chroma (C = 0.07), 70° of hue separation gives
 *    ΔE ≈ 0.08; the repulsion pass handles this automatically and gracefully
 *    degrades when the total circle cannot accommodate all pairs at the full threshold.
 */
export const MIN_DELTA_E = 0.08;

/**
 * OKLab ΔE (Euclidean distance in OKLab) between two OKLCH colors.
 * Hue values are in degrees; L and C use the same scale as OKLCH.
 * Exported for use in tests and diagnostics.
 */
export function deltaEOklab(
  l1: number, c1: number, h1Deg: number,
  l2: number, c2: number, h2Deg: number,
): number {
  const h1 = (h1Deg * Math.PI) / 180;
  const h2 = (h2Deg * Math.PI) / 180;
  const da = c1 * Math.cos(h1) - c2 * Math.cos(h2);
  const db = c1 * Math.sin(h1) - c2 * Math.sin(h2);
  return Math.sqrt((l1 - l2) ** 2 + da * da + db * db);
}

export interface MapPaletteOptions {
  /** True for dark plot backgrounds: outlying groups get lighter instead of darker. */
  dark: boolean;
  /** Hue rotation in degrees. */
  hueShift?: number;
  /** Half-width (radians) of the initial angular sector used to rank a group's radius. */
  thetaRange?: number;
  /** Exponent on the radius when spacing hues (DataMapPlot's radius_weight_power). */
  radiusWeightPower?: number;
  /** Most data points used for the radius reference (a regular subsample). */
  maxPoints?: number;
  /**
   * Minimum OKLab ΔE between any two assigned colors.  Defaults to MIN_DELTA_E (0.08).
   * Pass 0 to disable the repulsion pass entirely.
   */
  minDeltaE?: number;
}

/**
 * Hex colors for groups located at `centers` (x, y per group; NaN = not on the map), given the
 * map's points `xy` (n points, interleaved). Groups without a location get `fallback(i)`.
 *
 * - Hue: groups are sorted by angle around the center of the map; each gets a hue proportional to
 *   the cumulative sum of radius^power up to it, so groups near each other get nearby hues and
 *   the hue circle is shared out by how far groups are from the center.
 * - Chroma and lightness: from the group's radius ranked among the radii of the points in its
 *   angular sector. Outlying groups get more chroma, and lightness moves away from the background.
 */
export function mapPalette(
  centers: Float64Array | number[],
  xy: Float32Array,
  n: number,
  opts: MapPaletteOptions,
  fallback: (i: number) => string,
): string[] {
  const k = centers.length / 2;
  const out: string[] = new Array(k);
  // Map center: the middle of the bounding box, as in DataMapPlot.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const step = Math.max(1, Math.floor(n / (opts.maxPoints ?? 20_000)));
  const sample: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = xy[2 * i];
    const y = xy[2 * i + 1];
    if (Number.isNaN(x) || Number.isNaN(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (i % step === 0) sample.push(i);
  }
  const valid: number[] = [];
  for (let g = 0; g < k; g++) {
    if (Number.isFinite(centers[2 * g]) && Number.isFinite(centers[2 * g + 1])) valid.push(g);
    else out[g] = fallback(g);
  }
  if (!isFinite(minX) || valid.length === 0) {
    for (const g of valid) out[g] = fallback(g);
    return out;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const power = opts.radiusWeightPower ?? 1;

  // Polar coordinates of the data sample and of the groups.
  const dataR = new Float64Array(sample.length);
  const dataT = new Float64Array(sample.length);
  sample.forEach((i, j) => {
    const dx = xy[2 * i] - cx;
    const dy = xy[2 * i + 1] - cy;
    dataR[j] = Math.hypot(dx, dy);
    dataT[j] = Math.atan2(dy, dx);
  });
  const gr = valid.map((g) => Math.hypot(centers[2 * g] - cx, centers[2 * g + 1] - cy));
  const gt = valid.map((g) => Math.atan2(centers[2 * g + 1] - cy, centers[2 * g] - cx));

  // Hue: cumulative radius weight in angular order.
  const order = valid.map((_, j) => j).sort((a, b) => gt[a] - gt[b]);
  const weight = new Float64Array(valid.length);
  let acc = 0;
  for (const j of order) {
    acc += Math.max(gr[j], 1e-12) ** power;
    weight[j] = acc;
  }
  const total = acc > 0 ? acc : 1;
  const hueShift = opts.hueShift ?? 0;

  // Chroma and lightness ranges (OKLCH). Lightness moves away from the background as groups get
  // farther from the center: lighter on dark backgrounds, darker on light ones.
  const [cLo, cHi] = [0.07, 0.18];
  const [lCenter, lOuter] = opts.dark ? [0.6, 0.86] : [0.8, 0.5];
  const thetaRange = Math.min(opts.thetaRange ?? Math.PI / 16, Math.PI * (1 - 1e-6));

  // Compute OKLCH for each valid group, storing [L, C, h, groupIndex] for the repulsion pass.
  const lchStore: [number, number, number, number][] = [];
  valid.forEach((g, j) => {
    const q = radiusRank(gr[j], gt[j], dataR, dataT, thetaRange);
    const hue = ((((weight[j] / total) * 360 + hueShift) % 360) + 360) % 360;
    const chroma = cLo + q * (cHi - cLo);
    const lightness = lCenter + q * (lOuter - lCenter);
    lchStore.push([lightness, chroma, hue, g]);
  });

  // --- Minimum-distance repulsion pass -----------------------------------------
  // Phase 1 (linear): Sort by hue, then iteratively push hue-adjacent pairs apart
  // until every adjacent pair has OKLab ΔE ≥ (minDE + 0.007) in smooth OKLCH
  // space.  The +0.007 margin provides headroom for 8-bit sRGB quantisation.
  //
  // Phase 2 (circular, conditional): Run a circular pass to cover the wrap pair
  // (last → first).  Skipped for geometrically infeasible configurations.
  //
  // Phase 3 (hex-level fix-up, conditional): After the OKLCH passes converge, a
  // pair may still have hex ΔE < minDE if gamut clamping maps its colors onto a
  // quantisation plateau.  Phase 3 applies a hex-aware binary search for each such
  // pair.  It is gated on hex-level feasibility (sum of minimum required hex hue
  // gaps ≤ 360°) to prevent cascading for large groups at gamut boundaries.
  const minDE = opts.minDeltaE ?? MIN_DELTA_E;
  if (lchStore.length > 1 && minDE > 0) {
    // The +0.007 margin covers the typical 8-bit quantisation drop (≈ 0.004–0.006).
    const target = minDE + 0.007;
    lchStore.sort((a, b) => a[2] - b[2]);
    const nk = lchStore.length;

    // Pre-compute the sum of minimum OKLCH hue gaps for all k circular-adjacent
    // pairs.  When the sum exceeds 360° the arrangement is geometrically infeasible
    // at the OKLCH target level and any repulsion would cascade into identical colors.
    let totalReq = 0;
    for (let i = 0; i < nk; i++) {
      const [lA, cA, hA] = lchStore[i];
      const [lB, cB] = lchStore[(i + 1) % nk];
      let lo = 0;
      let hi = 180;
      for (let s = 0; s < 40; s++) {
        const mid = (lo + hi) / 2;
        if (deltaEOklab(lA, cA, hA, lB, cB, hA + mid) >= target) hi = mid;
        else lo = mid;
      }
      totalReq += hi;
    }
    const circFeasible = totalReq <= 360;
    // For infeasible configurations running any repulsion would cascade groups
    // around the full circle and stack them on top of each other (identical colours).
    // Skip repulsion entirely and leave the initial hue assignment as-is.
    const maxLinear = circFeasible ? 100 : 0;

    // Phase 1 — linear adjacent pairs.
    for (let iter = 0; iter < maxLinear; iter++) {
      lchStore.sort((a, b) => a[2] - b[2]);
      let changed = false;
      for (let i = 0; i < nk - 1; i++) {
        const [lA, cA, hA] = lchStore[i];
        const [lB, cB, hB] = lchStore[i + 1];
        if (deltaEOklab(lA, cA, hA, lB, cB, hB) >= target) continue;
        // OKLCH binary search: smallest δ ∈ [0, 180] such that OKLCH ΔE ≥ target.
        let lo = 0;
        let hi = 180;
        for (let s = 0; s < 60; s++) {
          const mid = (lo + hi) / 2;
          if (deltaEOklab(lA, cA, hA, lB, cB, hB + mid) >= target) hi = mid;
          else lo = mid;
        }
        lchStore[i + 1][2] = ((hB + hi) % 360 + 360) % 360;
        changed = true;
      }
      if (!changed) break;
    }

    // Phase 2 — circular pass for feasible configurations only.
    // Covers the wrap pair (last → first in sorted order) that phase 1 misses.
    if (circFeasible) {
      for (let iter = 0; iter < 100; iter++) {
        lchStore.sort((a, b) => a[2] - b[2]);
        let changed = false;
        for (let i = 0; i < nk; i++) {
          const iB = (i + 1) % nk;
          const [lA, cA, hA] = lchStore[i];
          const [lB, cB, hB] = lchStore[iB];
          const hBeff = iB === 0 ? hB + 360 : hB;
          if (deltaEOklab(lA, cA, hA, lB, cB, hBeff) >= target) continue;
          let lo = 0;
          let hi = 180;
          for (let s = 0; s < 60; s++) {
            const mid = (lo + hi) / 2;
            if (deltaEOklab(lA, cA, hA, lB, cB, hBeff + mid) >= target) hi = mid;
            else lo = mid;
          }
          lchStore[iB][2] = ((hBeff + hi) % 360 + 360) % 360;
          changed = true;
        }
        if (!changed) break;
      }
    }

    // Phase 3 — hex-level fix-up.
    // After OKLCH phases converge, check whether the hex-rendered colors also meet
    // minDE.  If a pair has OKLCH ΔE ≥ target but lands on a quantisation plateau
    // (the gamut-clamped hex values happen to differ by less than minDE), a
    // hex-aware binary search nudges the upper group's hue until the hex ΔE passes.
    // Gated on hex-level feasibility to avoid an infinite cascade for configurations
    // where the sRGB gamut makes the threshold physically unachievable at large k.
    if (circFeasible) {
      lchStore.sort((a, b) => a[2] - b[2]);
      // Compute the sum of minimum hex hue gaps for each circular-adjacent pair.
      let totalHexReq = 0;
      for (let i = 0; i < nk; i++) {
        const [lA, cA, hA] = lchStore[i];
        const [lB, cB] = lchStore[(i + 1) % nk];
        const [hlA, hcA, hhA] = hexToOklch(oklchToHex(lA, cA, hA));
        let lo = 0;
        let hi = 180;
        for (let s = 0; s < 20; s++) {
          const mid = (lo + hi) / 2;
          const [hlB, hcB, hhB] = hexToOklch(oklchToHex(lB, cB, hA + mid));
          if (deltaEOklab(hlA, hcA, hhA, hlB, hcB, hhB) >= minDE) hi = mid;
          else lo = mid;
        }
        totalHexReq += hi;
      }
      if (totalHexReq <= 360) {
        for (let pass = 0; pass < 10; pass++) {
          lchStore.sort((a, b) => a[2] - b[2]);
          let changed = false;
          for (let i = 0; i < nk; i++) {
            const iB = (i + 1) % nk;
            const [lA, cA, hA] = lchStore[i];
            const [lB, cB, hB] = lchStore[iB];
            const hBeff = iB === 0 ? hB + 360 : hB;
            const [hlA, hcA, hhA] = hexToOklch(oklchToHex(lA, cA, hA));
            const [hlB0, hcB0, hhB0] = hexToOklch(oklchToHex(lB, cB, hBeff));
            if (deltaEOklab(hlA, hcA, hhA, hlB0, hcB0, hhB0) >= minDE) continue;
            // Hex-aware binary search: find the smallest Δ ∈ [0, 180] such that
            // hexDE(A, B at hBeff + Δ) ≥ minDE.
            let lo = 0;
            let hi = 180;
            for (let s = 0; s < 40; s++) {
              const mid = (lo + hi) / 2;
              const [hlBt, hcBt, hhBt] = hexToOklch(oklchToHex(lB, cB, hBeff + mid));
              if (deltaEOklab(hlA, hcA, hhA, hlBt, hcBt, hhBt) >= minDE) hi = mid;
              else lo = mid;
            }
            lchStore[iB][2] = ((hBeff + hi) % 360 + 360) % 360;
            changed = true;
          }
          if (!changed) break;
        }
      }
    }
  }

  // Convert to hex and write into the output array.
  for (const [l, c, h, g] of lchStore) {
    out[g] = oklchToHex(l, c, h);
  }
  return out;
}

/**
 * Rank (0..1) of radius r among the radii of the data points in the angular sector around theta.
 * The sector starts at ±thetaRange and widens up to ±π/2 until it holds points.
 */
function radiusRank(r: number, theta: number, dataR: Float64Array, dataT: Float64Array, thetaRange: number): number {
  for (let s = 0; s < 16; s++) {
    const spread = 2 * thetaRange + ((Math.PI - 2 * thetaRange) * s) / 15;
    let total = 0;
    let below = 0;
    for (let i = 0; i < dataR.length; i++) {
      let d = Math.abs(dataT[i] - theta);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < spread / 2) {
        total++;
        if (dataR[i] < r) below++;
      }
    }
    if (total > 0) return below / total;
  }
  return 0.5;
}

/** OKLCH (L 0..1, C, h degrees) to an sRGB hex color, reducing chroma until it fits the gamut. */
export function oklchToHex(l: number, c: number, h: number): string {
  let lo = 0;
  let hi = c;
  let rgb = oklchToLinearRgb(l, c, h);
  if (!inGamut(rgb)) {
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinearRgb(l, mid, h))) lo = mid;
      else hi = mid;
    }
    rgb = oklchToLinearRgb(l, lo, h);
  }
  return (
    '#' +
    rgb
      .map((v) =>
        Math.round(encodeSrgb(Math.min(1, Math.max(0, v))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function inGamut(rgb: number[]): boolean {
  return rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
}

function oklchToLinearRgb(L: number, C: number, hDeg: number): number[] {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function encodeSrgb(x: number): number {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
}

/** OKLCH [L, C, h°] of a hex color; for tests and debugging. */
export function hexToOklch(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  const lin = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => {
    const x = c / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  const ll = Math.cbrt(0.4122214708 * lin[0] + 0.5363325363 * lin[1] + 0.0514459929 * lin[2]);
  const ml = Math.cbrt(0.2119034982 * lin[0] + 0.6806995451 * lin[1] + 0.1073969566 * lin[2]);
  const sl = Math.cbrt(0.0883024619 * lin[0] + 0.2817188376 * lin[1] + 0.6299787005 * lin[2]);
  const L = 0.2104542553 * ll + 0.7936177850 * ml - 0.0040720468 * sl;
  const a = 1.9779984951 * ll - 2.428592205 * ml + 0.4505937099 * sl;
  const b = 0.0259040371 * ll + 0.7827717662 * ml - 0.808675766 * sl;
  const C = Math.sqrt(a * a + b * b);
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return [L, C, h];
}

/** Hue (degrees) of a hex color in OKLCH; for tests and debugging. */
export function hexHue(hex: string): number {
  return hexToOklch(hex)[2];
}
