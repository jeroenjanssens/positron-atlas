/**
 * deck.gl LayerExtension helpers used by the renderer.
 *
 * PremultiplyExtension: premultiplies fragment color by alpha for max-blended
 * faded-point layers (overlapping faint points do not add up to solid colour).
 *
 * DepthFadeExtension: fades far points based on view-space depth (3D only).
 * Uses gl_FragCoord.w normalised by the orbit-target reference value so the
 * fade curve is stable across pan/rotate.  Strength 0 = off, 1 = full effect.
 *
 * Both are GPU-only: zero CPU overhead at any point count.
 */

import { LayerExtension } from '@deck.gl/core';

/**
 * Premultiplies the fragment color by its alpha. Used with max blending for faded
 * (filtered) points, so overlapping faint points do not add up to a solid color.
 */
export class PremultiplyExtension extends LayerExtension {
  static override extensionName = 'PremultiplyExtension';

  override getShaders() {
    return {
      modules: [
        {
          name: 'premultiply',
          inject: {
            'fs:DECKGL_FILTER_COLOR': `
            color.rgb *= color.a;
          `,
          },
        },
      ],
    };
  }
}

/** Shared instance: extensions compare by identity, so one instance avoids shader rebuilds. */
export const premultiply = new PremultiplyExtension();

/**
 * deck.gl LayerExtension that fades far points based on view-space depth.
 * Injects into fs:DECKGL_FILTER_COLOR to scale both RGB and alpha by distance.
 * GPU-only: zero CPU overhead at any point count.
 *
 * Uses gl_FragCoord.w (= 1/w_clip) normalised by the value at the orbit target.
 *
 * Key derivation: deck.gl's OrbitView builds its view matrix as
 *   M = lookAt(eye=[0,-f,0]) * rotateX * rotateZ * scale(ps)
 * where f = focalDistance = fovyToAltitude(fov).  Because rotations and
 * scale(ps) leave the homogeneous point [0,0,0,1] unchanged, the orbit target
 * maps to eye-space [0,0,-f,1], giving w_clip = f and
 *   gl_FragCoord.w_target = 1/f
 * This is INDEPENDENT of zoom or camera position.  The perspective matrix has
 *   pm[5] = cot(fov_y/2) = 2*f  (column-major element [1][1])
 * so u_dfOrbitW = 2/pm[5] = 1/f ≈ 0.93 for the default fov=50°.
 *
 * Note: vp.cameraPosition is in world space at distance f/ps from the target,
 * so 1/|cameraPosition| = ps/f — wrong by factor ps (the projection scale).
 * The draw() callback reads projectionMatrix[5] to get the correct value.
 *
 * deck.gl uses ONE / ONE_MINUS_SRC_ALPHA blending (premultiplied-alpha blend).
 * Modifying only color.a leaves the RGB contribution unchanged.  We therefore
 * scale color.rgb by the same fade factor so far points visibly darken.
 *
 * Fade curve at strength=1 (u_dfOrbitW ≈ 0.93 for default fov=50°):
 *   - Points at or closer than the orbit target:  no fade (100 % brightness).
 *   - Points at 1.5× orbit distance behind target: ~50 % brightness.
 *   - Points at 2× orbit distance behind target:   15 % brightness (minimum).
 *
 * The fade activates as soon as a point is any distance behind the orbit target,
 * scales with zoom (larger zoom = more pronounced depth variation), and is
 * unaffected by panning/rotation.
 *
 * The strength parameter (0–1) linearly scales the fade amount; 0 = off.
 */
export class DepthFadeExtension extends LayerExtension<{ strength: number }> {
  static override extensionName = 'DepthFadeExtension';

  constructor(opts: { strength: number } = { strength: 0 }) {
    super(opts);
  }

  // deck.gl calls getShaders as extension.getShaders.call(layerInstance, extensionInstance),
  // so 'this' = layer and the extension is the first argument.
  override getShaders(extension: DepthFadeExtension) {
    const s = extension.opts.strength.toFixed(4);
    return {
      modules: [
        {
          // Module name is unique per strength so deck.gl's shader cache is correct.
          name: `depth-fade-${s}`,
          inject: {
            // Declare the per-frame reference-depth uniform at the top of the fragment shader.
            'fs:#decl': 'uniform float u_dfOrbitW;',
            'fs:DECKGL_FILTER_COLOR': `
              // Depth fade: normalise fragment depth by the orbit-target reference.
              // u_dfOrbitW = gl_FragCoord.w for a fragment AT the orbit target = 1/focalDistance.
              // norm > 1 → closer than orbit target (no fade).
              // norm < 1 → farther than orbit target (fade in).
              float _df_norm = u_dfOrbitW > 0.0 ? gl_FragCoord.w / u_dfOrbitW : 1.0;
              // Ramp: 0 at norm=1 → 1 at norm=0.5 (= 2× orbit distance).
              float _df_t = clamp((1.0 - _df_norm) / 0.5, 0.0, 1.0);
              // Scale factor: 1 for near points → 0.15 at maximum fade.
              float _df_fade = 1.0 - _df_t * ${s} * 0.85;
              // Fade both RGB and alpha so far points darken under premultiplied-alpha blending.
              color.rgb *= _df_fade;
              color.a   *= _df_fade;
            `,
          },
        },
      ],
    };
  }

  // Called each frame before the layer's own draw() call (deck.gl runs extension
  // callbacks first, then calls ScatterplotLayer.draw → model.draw).
  //
  // We write u_dfOrbitW into model.props.uniforms so that luma.gl v9's
  // _applyUniforms() picks it up and sets it on the compiled WebGLProgram,
  // even when _updatePipeline() recompiles the shader on the same frame.
  override draw(_params: unknown, extension: DepthFadeExtension): void {
    if (extension.opts.strength <= 0) return;

    const layer = this as unknown as {
      context?: {
        viewport?: {
          cameraPosition?: number[];
          projectionMatrix?: ArrayLike<number>;
        };
      };
      getModels?: () => Array<{ props?: { uniforms?: Record<string, unknown> } }>;
    };

    const vp = layer.context?.viewport;
    // Guard: cameraPosition is only defined for perspective viewports.
    if (!vp?.cameraPosition) return;

    // u_dfOrbitW must equal gl_FragCoord.w for a fragment AT the orbit target so
    // that _df_norm = 1 there (no fade).
    //
    // Derivation: for deck.gl's OrbitView, M = lookAt(eye=[0,-f,0]) * rotX * rotZ * scale(ps).
    // Because rotX, rotZ and scale(ps) all leave the homogeneous point [0,0,0,1]
    // unchanged, the orbit target maps to eye-space [0, 0, -f, 1], giving
    // w_clip = f and gl_FragCoord.w_target = 1/f.
    //
    // The perspective matrix has pm[5] = cot(fov_y/2) = 2*f (column-major [1][1]).
    // This matches deck.gl's own internal focalDistance formula:
    //   focalDistance = projectionMatrix ? projectionMatrix[5] / 2 : fovyToAltitude(fovy)
    // so u_dfOrbitW = 2/pm[5] = 1/f ≈ 0.93 for the default fov=50°.
    //
    // This value is constant (independent of zoom/pan/rotation), so the depth
    // fade curve is stable across all camera movements.
    const pm = vp.projectionMatrix;
    // pm[5] = cot(fov_y/2) = 2 * focalDistance; fallback for fov=50° ≈ 1.072
    const focalDist = pm && pm[5] ? pm[5] / 2 : 1.072;
    if (!(focalDist > 0)) return;
    const v = 1.0 / focalDist;

    // Write the value into model.props.uniforms.  luma.gl's _applyUniforms()
    // iterates shaderLayout.uniforms and calls gl.uniform1f for every entry
    // found in this dict — so this is applied on every model.draw(), including
    // the first draw after a pipeline recompile.
    const models = layer.getModels?.() ?? [];
    for (const model of models) {
      if (model.props?.uniforms != null) {
        model.props.uniforms['u_dfOrbitW'] = v;
      }
    }
  }
}
