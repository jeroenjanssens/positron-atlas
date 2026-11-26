/**
 * GPU density-blur glow renderer (prototype).
 *
 * Renders a soft density-based glow halo using a 3-pass WebGL2 pipeline on a
 * secondary canvas positioned behind the main deck.gl canvas:
 *
 *   Pass 1 – Splat:    render glow points as Gaussian discs into a low-res FBO
 *                      using additive blending so overlapping points accumulate.
 *   Pass 2 – Blur H:   separable Gaussian blur, horizontal pass.
 *   Pass 3 – Blur V:   separable Gaussian blur, vertical pass.
 *   Pass 4 – Composite: tone-map (1 − exp(−k·density)) and blit to the
 *                      secondary canvas at full resolution with premultiplied alpha.
 *
 * The secondary canvas (`blurCanvas`) is inserted into the same container as
 * the deck.gl canvas, absolutely positioned behind it.  Because the deck.gl
 * canvas clears to transparent (alpha = 0 outside points), the blur halo shows
 * through where points are absent and disappears behind dense point clusters.
 *
 * Usage
 * -----
 *   const gbr = new GlowBlurRenderer(container);
 *   // On each frame, after the deck.gl canvas finishes:
 *   gbr.render(glowData, viewportMatrix, canvasW, canvasH, strength, radius, depthFadeStrength);
 *   // On cleanup:
 *   gbr.destroy();
 *
 * Grid mode
 * ---------
 * Pass a clipRect { x, y, w, h } array for each panel; the renderer uses
 * WebGL scissors to restrict each panel's rendering, preventing bleed.
 * When omitted the whole canvas is treated as one panel.
 *
 * Performance
 * -----------
 * Cost is proportional to screen pixels (blur passes) × glow point count
 * (splat pass).  The splat FBO is at DOWNSAMPLE (4×) reduced resolution.
 * With 1 M glow points on SwiftShader the splat pass takes ~8 ms;
 * the blur + composite add another ~2 ms.
 */

import type { GlowData } from './layers/glow';

// ---------------------------------------------------------------------------
// GLSL sources
// ---------------------------------------------------------------------------

const SPLAT_VS = /* glsl */ `#version 300 es
layout(location=0) in vec2 a_corner;      // billboard corner: (-1,-1)…(1,1)

uniform vec2 u_viewport;         // canvas CSS size in pixels
uniform mat4 u_mvp;              // deck.gl pixel-projection matrix (world → screen px)
uniform float u_radius;          // glow radius in pixels
uniform float u_dpr;             // devicePixelRatio

// Per-instance attributes (interleaved via stride)
in vec3 a_pos;                   // world position (x, y, z)  [stride-driven]
in vec4 a_color;                 // RGBA, 0–255               [stride-driven]

out vec4 v_color;
out vec2 v_uv;

void main() {
  // Project world-space position to CSS screen pixels using deck.gl's
  // pixelProjectionMatrix (world → screen px, perspective divide in JS or here).
  // This is correct for both 2D (OrthographicView) and 3D (OrbitView) because
  // it uses world coordinates directly — unlike viewProjectionMatrix which maps
  // common space and misaligns the glow when orbit center ≠ origin in 3D.
  vec4 p = u_mvp * vec4(a_pos, 1.0);
  if (p.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // discard (outside frustum)
    return;
  }
  // px: CSS screen pixels (Y=0 at top-left, as returned by vp.project()).
  vec2 px = p.xy / p.w;
  // Convert CSS pixels → NDC:
  //   X: [0, viewportW] → [-1, +1]
  //   Y: [0, viewportH] with 0=top → [+1, -1]  (WebGL NDC Y=+1 is screen top)
  vec2 ndc = vec2(
    px.x / u_viewport.x * 2.0 - 1.0,
    1.0 - px.y / u_viewport.y * 2.0
  );
  // Billboard corner offset: convert radius from CSS px to NDC.
  vec2 offset = a_corner * u_radius * 2.0 / (u_viewport * u_dpr);
  gl_Position = vec4(ndc + offset, 0.0, 1.0);
  v_color = a_color / 255.0;
  v_uv = a_corner;
}
`;

const SPLAT_FS = /* glsl */ `#version 300 es
precision highp float;
in vec4 v_color;
in vec2 v_uv;
out vec4 fragColor;
void main() {
  float d = length(v_uv);
  if (d > 1.0) discard;
  // Gaussian falloff (k=5): near-zero at the rim → no seams with additive blending.
  float g = exp(-d * d * 5.0);
  fragColor = vec4(v_color.rgb * g, g);  // premultiplied; additive blend accumulates density
}
`;

const QUAD_VS = /* glsl */ `#version 300 es
layout(location=0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_pos * 0.5 + 0.5;  // map -1..1 → 0..1; flip Y so 0=bottom
}
`;

const BLUR_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_step;   // (1/w, 0) or (0, 1/h) for separable pass
in vec2 v_uv;
out vec4 fragColor;
// 11-tap symmetric Gaussian (sigma = 2.0 steps).
// W[0] = centre weight, W[k] = weight at ±k steps.  Weights sum to 1.0 so no
// normalisation divisor is needed; using the symmetry halves the coefficient table.
const float W[6] = float[6](0.2006, 0.1769, 0.1217, 0.0652, 0.0271, 0.0088);
void main() {
  vec4 sum = vec4(0.0);
  sum += texture(u_tex, v_uv + u_step * -5.0) * W[5];
  sum += texture(u_tex, v_uv + u_step * -4.0) * W[4];
  sum += texture(u_tex, v_uv + u_step * -3.0) * W[3];
  sum += texture(u_tex, v_uv + u_step * -2.0) * W[2];
  sum += texture(u_tex, v_uv + u_step * -1.0) * W[1];
  sum += texture(u_tex, v_uv                ) * W[0];
  sum += texture(u_tex, v_uv + u_step *  1.0) * W[1];
  sum += texture(u_tex, v_uv + u_step *  2.0) * W[2];
  sum += texture(u_tex, v_uv + u_step *  3.0) * W[3];
  sum += texture(u_tex, v_uv + u_step *  4.0) * W[4];
  sum += texture(u_tex, v_uv + u_step *  5.0) * W[5];
  fragColor = sum; // weights already sum to 1.0
}
`;

const COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_strength;   // peak opacity at max density
in vec2 v_uv;
out vec4 fragColor;
void main() {
  vec4 src = texture(u_tex, v_uv);
  float density = src.a;
  if (density < 0.001) discard;
  // Robust peak-density estimate via max over a 3×3 spatial grid at mip level 1.
  // Each mip-1 sample averages a 2×2 block of the 4× downsampled FBO (= 8×8 screen
  // pixels), so the max of 9 well-spread samples approximates the 90th-percentile
  // local density.  This is far more robust than the global average × multiplier
  // approach, which can either over-saturate sparse scenes (flat-fill mask) or
  // under-expose dense scenes where the global average is dominated by empty space.
  float dmax = 0.001;
  dmax = max(dmax, textureLod(u_tex, vec2(0.25, 0.25), 1.0).a);
  dmax = max(dmax, textureLod(u_tex, vec2(0.50, 0.25), 1.0).a);
  dmax = max(dmax, textureLod(u_tex, vec2(0.75, 0.25), 1.0).a);
  dmax = max(dmax, textureLod(u_tex, vec2(0.25, 0.50), 1.0).a);
  dmax = max(dmax, textureLod(u_tex, vec2(0.50, 0.50), 1.0).a);
  dmax = max(dmax, textureLod(u_tex, vec2(0.75, 0.50), 1.0).a);
  dmax = max(dmax, textureLod(u_tex, vec2(0.25, 0.75), 1.0).a);
  dmax = max(dmax, textureLod(u_tex, vec2(0.50, 0.75), 1.0).a);
  dmax = max(dmax, textureLod(u_tex, vec2(0.75, 0.75), 1.0).a);
  // Tone-map: k=2.0 gives dense cores ~86 % alpha (d_norm≈1), smooth falloff
  // through 0.6 at 0.5× peak, nearly transparent by 0.1× peak — a visible
  // gradient rather than a hard-edged filled mask.  Clamp at 3.0× to avoid
  // runaway on outlier pixels while keeping HDR float buffers from saturating.
  float d_norm = clamp(density / dmax, 0.0, 3.0);
  float alpha = (1.0 - exp(-d_norm * 2.0)) * u_strength;
  // Recover hue (un-premultiply from the splat FBO).
  vec3 col = density > 0.001 ? src.rgb / density : vec3(0.0);
  // Output premultiplied for correct browser compositing.
  fragColor = vec4(col * alpha, alpha);
}
`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`Shader compile error: ${gl.getShaderInfoLog(shader)}`);
  }
  return shader;
}

function linkProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

function makeFbo(
  gl: WebGL2RenderingContext,
  w: number,
  h: number,
  useFloat: boolean,
  /** When true, the texture uses LINEAR_MIPMAP_LINEAR so textureLod() can read the mip chain. */
  mipmapped = false,
): { fbo: WebGLFramebuffer; tex: WebGLTexture } {
  const internalFormat = useFloat ? gl.RGBA16F : gl.RGBA8;
  const type = useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, gl.RGBA, type, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex };
}

// ---------------------------------------------------------------------------
// GlowBlurRenderer
// ---------------------------------------------------------------------------

/** Clip region for one grid panel (CSS pixels). */
export interface BlurClipRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class GlowBlurRenderer {
  /** Secondary canvas positioned behind the main deck.gl canvas. */
  readonly blurCanvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;

  // Programs
  private splatProg!: WebGLProgram;
  private blurProg!: WebGLProgram;
  private compositeProg!: WebGLProgram;

  // Geometry buffers
  private quadVao!: WebGLVertexArrayObject;
  private splatVao!: WebGLVertexArrayObject;
  private splatPosBuf!: WebGLBuffer;
  private splatColBuf!: WebGLBuffer;
  private cornerBuf!: WebGLBuffer;
  private splatCount = 0;

  // FBOs
  private splatW = 0;
  private splatH = 0;
  private splatFbo!: { fbo: WebGLFramebuffer; tex: WebGLTexture };
  private blurFboA!: { fbo: WebGLFramebuffer; tex: WebGLTexture };
  private blurFboB!: { fbo: WebGLFramebuffer; tex: WebGLTexture };
  /**
   * Whether the WebGL2 context supports RGBA16F FBOs (via EXT_color_buffer_float).
   * Falls back to RGBA8 on SwiftShader / headless environments where the extension
   * is not available; density accumulation still works but saturates at 1.0.
   */
  private _useFloatBuffers = false;

  constructor(container: HTMLElement) {
    // Create secondary canvas.
    const c = document.createElement('canvas');
    c.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:0';
    // Insert BEFORE the deck.gl canvas so it renders behind it.
    // The deck.gl canvas is added by deck.gl; use prepend to be first.
    container.insertBefore(c, container.firstChild);
    this.blurCanvas = c;

    const gl = c.getContext('webgl2', { premultipliedAlpha: true, alpha: true });
    if (!gl) throw new Error('WebGL2 not available for blur glow');
    this.gl = gl;
    // Enable float-buffer extension for HDR density accumulation (not available on SwiftShader).
    this._useFloatBuffers = !!gl.getExtension('EXT_color_buffer_float');

    this._initPrograms();
    this._initQuad();
  }

  private _initPrograms(): void {
    const gl = this.gl;
    this.splatProg = linkProgram(gl, SPLAT_VS, SPLAT_FS);
    this.blurProg = linkProgram(gl, QUAD_VS, BLUR_FS);
    this.compositeProg = linkProgram(gl, QUAD_VS, COMPOSITE_FS);
  }

  private _initQuad(): void {
    const gl = this.gl;
    // Fullscreen quad VAO.
    this.quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.quadVao);
    const qBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, qBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  private _ensureFbos(w: number, h: number): void {
    const downsample = 4;
    const sw = Math.max(1, Math.round(w / downsample));
    const sh = Math.max(1, Math.round(h / downsample));
    if (sw === this.splatW && sh === this.splatH) return;
    this.splatW = sw;
    this.splatH = sh;
    const gl = this.gl;
    this.splatFbo = makeFbo(gl, sw, sh, this._useFloatBuffers);
    this.blurFboA = makeFbo(gl, sw, sh, this._useFloatBuffers);
    // blurFboB uses LINEAR_MIPMAP_LINEAR so the composite pass can read the mip
    // chain via textureLod() for density normalisation.
    this.blurFboB = makeFbo(gl, sw, sh, this._useFloatBuffers, /* mipmapped */ true);
  }

  private _uploadPoints(glowData: GlowData): void {
    const gl = this.gl;
    const { positions, colors, count, posStride } = glowData;

    // Build 3-component position array (z=0 for 2D).
    const pos3 = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos3[i * 3] = positions[i * posStride];
      pos3[i * 3 + 1] = positions[i * posStride + 1];
      pos3[i * 3 + 2] = posStride === 3 ? positions[i * posStride + 2] : 0;
    }

    if (!this.splatPosBuf) this.splatPosBuf = gl.createBuffer()!;
    if (!this.splatColBuf) this.splatColBuf = gl.createBuffer()!;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pos3, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatColBuf);
    gl.bufferData(gl.ARRAY_BUFFER, colors.subarray(0, count * 4), gl.DYNAMIC_DRAW);

    // Rebuild splat VAO.
    if (this.splatVao) gl.deleteVertexArray(this.splatVao);
    this.splatVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.splatVao);

    // Corner buffer: 4 corners for a billboard quad, shared by all instances.
    const corners = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    if (!this.cornerBuf) this.cornerBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); // a_corner
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // Per-instance position (loc=1 in SPLAT_VS).
    // We use the named in-variable 'a_pos' (location resolved at link).
    const posLoc = gl.getAttribLocation(this.splatProg, 'a_pos');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatPosBuf);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(posLoc, 1); // one per instance

    const colLoc = gl.getAttribLocation(this.splatProg, 'a_color');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatColBuf);
    gl.enableVertexAttribArray(colLoc);
    gl.vertexAttribPointer(colLoc, 4, gl.UNSIGNED_BYTE, false, 0, 0);
    gl.vertexAttribDivisor(colLoc, 1);

    gl.bindVertexArray(null);
    this.splatCount = count;
  }

  /**
   * Render the blur glow onto the secondary canvas.
   *
   * @param glowData   Pre-built glow point data from buildGlowData().
   * @param mvp        Deck.gl pixel-projection matrix (16-element column-major).
   *                   Pass null for 2D orthographic (computed from zoom/target).
   * @param canvasW    Canvas CSS width (screen-space pixels).
   * @param canvasH    Canvas CSS height.
   * @param strength   Peak glow opacity (0–1).
   * @param radius     Gaussian blur radius in CSS pixels.
   * @param clips      Per-panel clip rects for grid mode; null = whole canvas.
   */
  render(
    glowData: GlowData | null,
    mvp: Float32Array | null,
    canvasW: number,
    canvasH: number,
    strength: number,
    radius: number,
    clips: BlurClipRect[] | null,
    dpr = 1,
  ): void {
    const gl = this.gl;
    const c = this.blurCanvas;

    // Size the canvas.
    const pw = Math.round(canvasW * dpr);
    const ph = Math.round(canvasH * dpr);
    if (c.width !== pw || c.height !== ph) {
      c.width = pw;
      c.height = ph;
    }

    // Clear to transparent.
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (!glowData || glowData.count === 0 || !mvp) return;
    if (strength < 0.01) return;

    this._ensureFbos(pw, ph);
    this._uploadPoints(glowData);

    const panelRects = clips ?? [{ x: 0, y: 0, w: canvasW, h: canvasH }];

    for (const rect of panelRects) {
      this._renderPanel(gl, mvp, pw, ph, rect, canvasW, canvasH, strength, radius, dpr);
    }
  }

  private _renderPanel(
    gl: WebGL2RenderingContext,
    mvp: Float32Array,
    canvasPhysW: number,
    canvasPhysH: number,
    rect: BlurClipRect,
    canvasCssW: number,
    canvasCssH: number,
    strength: number,
    radius: number,
    dpr: number,
  ): void {
    const sw = this.splatW;
    const sh = this.splatH;

    // --- Pass 1: render splats to splatFbo ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.splatFbo.fbo);
    gl.viewport(0, 0, sw, sh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE); // additive: accumulate density
    gl.disable(gl.DEPTH_TEST);

    gl.useProgram(this.splatProg);
    this._setUniform2f(this.splatProg, 'u_viewport', canvasCssW, canvasCssH);
    this._setUniformMat4(this.splatProg, 'u_mvp', mvp);
    this._setUniform1f(this.splatProg, 'u_radius', radius);
    this._setUniform1f(this.splatProg, 'u_dpr', dpr);

    gl.bindVertexArray(this.splatVao);
    // 4 vertices (quad), splatCount instances.
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.splatCount);
    gl.bindVertexArray(null);

    // --- Pass 2: horizontal blur (splatFbo → blurFboA) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA.fbo);
    gl.viewport(0, 0, sw, sh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);

    gl.useProgram(this.blurProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.splatFbo.tex);
    gl.uniform1i(gl.getUniformLocation(this.blurProg, 'u_tex'), 0);
    // Blur step in UV space: advance 2.0×radius / (5 taps × canvasWidth).
    // The 11-tap kernel runs ±5 steps, so total kernel span = ±(2 × radius) CSS px.
    // The splat disc already covers ±radius, so the combined visible glow halo
    // extends ±3 × radius from the cluster edge — a wide, soft aura.
    this._setUniform2f(this.blurProg, 'u_step', (radius * 2.0) / (5 * canvasCssW), 0);

    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // --- Pass 3: vertical blur (blurFboA → blurFboB) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboB.fbo);
    gl.viewport(0, 0, sw, sh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blurFboA.tex);
    this._setUniform2f(this.blurProg, 'u_step', 0, (radius * 2.0) / (5 * canvasCssH));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // --- Pass 4: composite to screen (panel clip region) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // Generate mipmaps on blurFboB so the composite shader can read a
    // 3×3-grid max over mip-1 samples for robust peak-density normalisation.
    gl.bindTexture(gl.TEXTURE_2D, this.blurFboB.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    // Apply scissor to this panel's clip region (physical pixels).
    const sx = Math.round(rect.x * dpr);
    const sy = Math.round((canvasCssH - rect.y - rect.h) * dpr); // flip Y (WebGL origin = bottom-left)
    const sw2 = Math.round(rect.w * dpr);
    const sh2 = Math.round(rect.h * dpr);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(sx, sy, sw2, sh2);
    gl.viewport(0, 0, canvasPhysW, canvasPhysH);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // over (premultiplied)

    gl.useProgram(this.compositeProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blurFboB.tex);
    gl.uniform1i(gl.getUniformLocation(this.compositeProg, 'u_tex'), 0);
    this._setUniform1f(this.compositeProg, 'u_strength', strength);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(null);
  }

  /** Clear the secondary canvas (called when glow is disabled or when switching to sprites). */
  clear(): void {
    const gl = this.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  destroy(): void {
    this.blurCanvas.remove();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  // ---- Uniform helpers (avoid getUniformLocation on every frame) ----------

  private readonly _uniformCache = new Map<string, WebGLUniformLocation | null>();

  private _loc(prog: WebGLProgram, name: string): WebGLUniformLocation | null {
    const key = `${(prog as any).__id ?? prog}:${name}`;
    if (!this._uniformCache.has(key)) {
      this._uniformCache.set(key, this.gl.getUniformLocation(prog, name));
    }
    return this._uniformCache.get(key) ?? null;
  }

  private _setUniform1f(prog: WebGLProgram, name: string, v: number): void {
    const loc = this._loc(prog, name);
    if (loc !== null) this.gl.uniform1f(loc, v);
  }

  private _setUniform2f(prog: WebGLProgram, name: string, x: number, y: number): void {
    const loc = this._loc(prog, name);
    if (loc !== null) this.gl.uniform2f(loc, x, y);
  }

  private _setUniformMat4(prog: WebGLProgram, name: string, m: Float32Array): void {
    const loc = this._loc(prog, name);
    if (loc !== null) this.gl.uniformMatrix4fv(loc, false, m);
  }
}
