/**
 * Verify that the inlined pixelProjectionMatrix fast-path in projectAll3D
 * produces the same screen coordinates as the vp.project() fallback, within 1e-4.
 * Tests cover both perspective projection (non-zero pw term → non-trivial perspective divide)
 * and orthographic projection (pw = 0 → cw = 1 always, no perspective divide effect),
 * which is what deck.gl OrbitView uses by default in 2D and when orthographic3D = true.
 */
import { describe, expect, it } from 'vitest';

// ---------------------------------------------------------------------------
// Minimal mock of a deck.gl Viewport with a known pixelProjectionMatrix.
// Column-major 4×4.  We use an identity-like transform scaled to screen coords
// plus a small perspective term so the perspective divide is non-trivial.
// ---------------------------------------------------------------------------

function makeMatrix(sx: number, sy: number, tx: number, ty: number, pw: number): number[] {
  // Maps world (x,y,z) → clip:
  //   cx = sx*x + tx
  //   cy = sy*y + ty
  //   cw = pw*z + 1
  // After perspective divide: screen_x = cx/cw, screen_y = cy/cw.
  // Column-major: m[col*4 + row].
  return [
    sx,
    0,
    0,
    0, // col 0
    0,
    sy,
    0,
    0, // col 1
    0,
    0,
    0,
    pw, // col 2
    tx,
    ty,
    0,
    1, // col 3
  ];
}

function projectWithMatrix(m: number[], x: number, y: number, z: number): [number, number] {
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  return [cx / cw, cy / cw];
}

type TestViewport = { pixelProjectionMatrix: number[]; project(xyz: [number, number, number]): [number, number] };

/** Build a fake viewport that behaves like a deck.gl Viewport for our purposes. */
function makeViewport(m: number[]): TestViewport {
  return {
    pixelProjectionMatrix: m,
    project(xyz: [number, number, number]): [number, number] {
      // Simulate vp.project: use the same math but via the array path.
      return projectWithMatrix(m, xyz[0], xyz[1], xyz[2]);
    },
  };
}

// ---------------------------------------------------------------------------
// Pull the projectAll3D logic out for testing without a full ScatterRenderer.
// We replicate the exact implementation so the test proves the formula is right.
// ---------------------------------------------------------------------------

function runProjectAll3D(
  viewport: { pixelProjectionMatrix?: number[]; project: (xyz: [number, number, number]) => [number, number] },
  xyz: Float32Array,
  n: number,
): Float32Array | null {
  const out = new Float32Array(n * 2);
  const m: number[] | undefined = viewport.pixelProjectionMatrix;
  if (m && m.length === 16) {
    for (let i = 0; i < n; i++) {
      const x = xyz[3 * i];
      const y = xyz[3 * i + 1];
      const z = xyz[3 * i + 2];
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      const rcw = 1 / cw;
      out[2 * i] = cx * rcw;
      out[2 * i + 1] = cy * rcw;
    }
    return out;
  }
  for (let i = 0; i < n; i++) {
    const proj = viewport.project([xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]]);
    out[2 * i] = proj[0];
    out[2 * i + 1] = proj[1];
  }
  return out;
}

function pointsFromSeed(seed: number, n: number): Float32Array {
  let s = seed;
  // biome-ignore lint/suspicious/noAssignInExpressions: LCG update-and-read idiom
  const rng = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 20 - 10;
  const xyz = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) xyz[i] = rng();
  return xyz;
}

describe('projectAll3D fast-path matches fallback', () => {
  it('returns identical results when pixelProjectionMatrix is provided', () => {
    const m = makeMatrix(400, -400, 400, 300, 0.1);
    const vp = makeViewport(m);
    const n = 500;
    const xyz = pointsFromSeed(42, n);

    const fastPath = runProjectAll3D(vp, xyz, n)!;

    // Build fallback result by calling vp.project per point.
    const fallback = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const p = vp.project([xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]]);
      fallback[2 * i] = p[0];
      fallback[2 * i + 1] = p[1];
    }

    for (let i = 0; i < n * 2; i++) {
      expect(Math.abs(fastPath[i] - fallback[i])).toBeLessThan(1e-4);
    }
  });

  it('perspective divide is applied correctly (non-uniform z spread)', () => {
    // Points at different depths should have different scaling.
    const m = makeMatrix(100, 100, 100, 100, 0.5);
    const vp = makeViewport(m);
    const n = 4;
    // 4 points at z = 0.1, 0.5, 1.0, 1.5
    const xyz = new Float32Array([1, 1, 0.1, 1, 1, 0.5, 1, 1, 1.0, 1, 1, 1.5]);

    const result = runProjectAll3D(vp, xyz, n)!;

    // For each point (1,1,z): cx = 100+100 = 200, cy = 200, cw = 0.5z+1.
    for (let i = 0; i < n; i++) {
      const z = xyz[3 * i + 2];
      const cw = 0.5 * z + 1;
      expect(Math.abs(result[2 * i] - 200 / cw)).toBeLessThan(1e-5);
      expect(Math.abs(result[2 * i + 1] - 200 / cw)).toBeLessThan(1e-5);
    }
  });

  it('falls back to vp.project when pixelProjectionMatrix is absent', () => {
    const m = makeMatrix(400, -400, 400, 300, 0.1);
    // viewport without pixelProjectionMatrix
    const vp = {
      project(xyz: [number, number, number]): [number, number] {
        return projectWithMatrix(m, xyz[0], xyz[1], xyz[2]);
      },
    };
    const n = 20;
    const xyz = pointsFromSeed(7, n);
    const result = runProjectAll3D(vp, xyz, n)!;

    for (let i = 0; i < n; i++) {
      const [ex, ey] = projectWithMatrix(m, xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]);
      // Float32Array storage introduces ~1e-4 rounding at screen-pixel scale (values ~100–500).
      expect(Math.abs(result[2 * i] - ex)).toBeLessThan(1e-3);
      expect(Math.abs(result[2 * i + 1] - ey)).toBeLessThan(1e-3);
    }
  });

  it('orthographic projection: pw=0 means cw=1 everywhere (no perspective distortion)', () => {
    // OrbitView default and orthographic3D=true both use an orthographic matrix where the
    // w-row of the projection matrix has [0,0,0,1] → cw = 1 for every point.
    // pw=0 in makeMatrix achieves this.
    const m = makeMatrix(400, -400, 400, 300, 0); // pw = 0
    const vp = makeViewport(m);
    const n = 500;
    const xyz = pointsFromSeed(99, n);

    const fastPath = runProjectAll3D(vp, xyz, n)!;

    for (let i = 0; i < n; i++) {
      // With pw=0: cx = 400*x + 400, cy = -400*y + 300, cw = 1 (no perspective).
      const x = xyz[3 * i],
        y = xyz[3 * i + 1];
      const ex = 400 * x + 400;
      const ey = -400 * y + 300;
      expect(Math.abs(fastPath[2 * i] - ex)).toBeLessThan(1e-3);
      expect(Math.abs(fastPath[2 * i + 1] - ey)).toBeLessThan(1e-3);
    }

    // Also verify fast-path matches fallback for orthographic.
    const fallback = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const p = vp.project([xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]]);
      fallback[2 * i] = p[0];
      fallback[2 * i + 1] = p[1];
    }
    for (let i = 0; i < n * 2; i++) {
      expect(Math.abs(fastPath[i] - fallback[i])).toBeLessThan(1e-4);
    }
  });
});
