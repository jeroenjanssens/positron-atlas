/**
 * PNG export compositing: draws the title overlay, leader lines and annotation
 * callout boxes on top of the deck.gl canvas.
 *
 * All coordinates are in CSS pixels; we multiply by devicePixelRatio when drawing
 * on the physical-pixel output canvas.
 */

import type { AnnotationData, TitleOptions } from '../../shared/protocol';
import type { Shape } from '../atlas/shapes';
import { shapeToPolygon } from '../atlas/shapes';
import { hexToRgb as hexToRgbTriple } from '../color/colormaps';
import type { AroundLabel } from '../labels/around';
import { imageToRgba } from '../logic';

export interface CompositeOptions {
  /** CSS-pixel dimensions of the visible area. */
  cssWidth: number;
  cssHeight: number;
  /** Device pixel ratio (default: window.devicePixelRatio). */
  dpr?: number;
  /** Title overlay settings. */
  title?: TitleOptions;
  /** Shapes to composite onto the PNG. */
  shapes?: Shape[];
  /** projectWorld function to convert map → screen coords. */
  projectWorld?: (wx: number, wy: number) => [number, number] | null;
  /** Annotations with their anchor and box screen positions (box position pre-projected). */
  annotations?: Array<{ ann: AnnotationData; screenX: number; screenY: number; boxX: number; boxY: number }>;
  /** Around-the-map labels with screen positions (computed by computeAroundLabels). */
  aroundLabels?: AroundLabel[];
  /** Leader line settings. */
  leaderStyle?: 'straight' | 'curved' | 'wedge';
  leaderColor?: 'cluster' | 'grey';
  leaderWidth?: number;
  /** Label font family for drawing text. */
  labelFontFamily?: string;
  /** Whether to invert image thumbnails (false | true | 'auto').
   *  'auto' resolves to true when the VS Code body has class vscode-dark or vscode-high-contrast. */
  imageInvert?: boolean | 'auto';
  /** When set, draw the orientation gizmo in the bottom-left corner of the export. */
  gizmo?: {
    rotationOrbit: number;
    rotationX: number;
  };
}

/**
 * Draw the title and annotations onto an already-drawn canvas (the deck.gl output).
 * Modifies `ctx` in-place. All inputs are CSS pixels; drawing is scaled by dpr.
 * Returns a promise because logo and annotation images are loaded asynchronously.
 */
export async function compositeOverlay(ctx: CanvasRenderingContext2D, opts: CompositeOptions): Promise<void> {
  const dpr = opts.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1);
  const invertImages = resolveInvertOption(opts.imageInvert);

  // ---- Shapes ---------------------------------------------------------------
  if (opts.shapes?.length && opts.projectWorld) {
    drawShapesOnCanvas(ctx, opts.shapes, opts.projectWorld, dpr);
  }

  // ---- Title / subtitle --------------------------------------------------------
  const t = opts.title;
  if (t && (t.title.trim() || t.subtitle.trim())) {
    const titleSize = (t.fontSize || 24) * dpr;
    const subtitleSize = Math.round(titleSize * 0.6);
    const fontFamily = t.fontFamily ? `'${t.fontFamily}', sans-serif` : 'sans-serif';
    const color = t.color || '#cccccc';

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 4 * dpr;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = dpr;

    let y = (36 + titleSize / dpr) * dpr; // 36 css px top padding
    const x = 12 * dpr;

    // Draw logo if present — await decode() for reliable rendering.
    if (t.logoData) {
      const logoW = (t.logoWidth > 0 ? t.logoWidth : 48) * dpr;
      const img = new Image();
      img.src = t.logoData;
      try {
        await img.decode();
        const h = (img.naturalHeight / img.naturalWidth) * logoW;
        ctx.drawImage(img, x, (36 - h / dpr / 2) * dpr, logoW, h);
        y += h + 6 * dpr;
      } catch {
        // Logo failed to decode; skip it.
      }
    }

    if (t.title.trim()) {
      ctx.font = `700 ${titleSize}px ${fontFamily}`;
      ctx.fillStyle = color;
      ctx.fillText(t.title, x, y);
      y += titleSize * 1.2;
    }
    if (t.subtitle.trim()) {
      ctx.font = `400 ${subtitleSize}px ${fontFamily}`;
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.75;
      ctx.fillText(t.subtitle, x, y);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // ---- Orientation gizmo -------------------------------------------------------
  if (opts.gizmo) {
    drawGizmoOnCanvas(ctx, opts.gizmo.rotationOrbit, opts.gizmo.rotationX, opts.cssWidth, opts.cssHeight, dpr);
  }

  // ---- Annotations (leader lines + callout boxes) ------------------------------
  const anns = opts.annotations ?? [];
  if (!anns.length) return;

  for (const { ann, screenX, screenY, boxX, boxY } of anns) {
    const ax = screenX * dpr;
    const ay = screenY * dpr;
    // Box position is pre-projected in world coords (worldX + offsetX, worldY + offsetY).
    const bx = boxX * dpr;
    const by = boxY * dpr;

    const badgeColor = ann.style === 'badge' && ann.color ? ann.color : null;
    const lineColor = badgeColor ?? 'rgba(200,200,200,0.8)';

    if (ann.style === 'image' && ann.imagePixels && ann.imageShape) {
      // ---- Pixel-column image callout ------------------------------------------
      const [imgW, imgH] = ann.imageShape;
      const rgba = imageToRgba(ann.imagePixels, imgW, imgH, false);
      const imgCanvas = document.createElement('canvas');
      imgCanvas.width = imgW;
      imgCanvas.height = imgH;
      const ig = imgCanvas.getContext('2d')!;
      ig.putImageData(new ImageData(rgba, imgW, imgH), 0, 0);

      const dispSize = 64 * dpr;
      const scale = Math.min(dispSize / imgW, dispSize / imgH);
      const dw = Math.round(imgW * scale);
      const dh = Math.round(imgH * scale);
      const pad = 4 * dpr;
      const boxW = dw + pad * 2;
      const boxH = dh + pad * 2;

      // Leader line to box center.
      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1.5 * dpr;
      ctx.setLineDash([4 * dpr, 3 * dpr]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx + boxW / 2, by + boxH / 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = lineColor;
      ctx.beginPath();
      ctx.arc(ax, ay, 3 * dpr, 0, Math.PI * 2);
      ctx.fill();

      // Box background.
      ctx.fillStyle = 'rgba(37,37,38,0.92)';
      ctx.strokeStyle = 'rgba(70,70,70,0.9)';
      ctx.lineWidth = 1 * dpr;
      roundRect(ctx, bx, by, boxW, boxH, 4 * dpr);
      ctx.fill();
      ctx.stroke();

      // Draw the scaled pixel image with pixelated rendering.
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(imgCanvas, bx + pad, by + pad, dw, dh);
      ctx.imageSmoothingEnabled = true;
      ctx.restore();
    } else if (ann.style === 'image' && ann.imageDataUrl) {
      // ---- Image-URL thumbnail callout ------------------------------------
      const img = new Image();
      img.src = ann.imageDataUrl;
      try {
        await img.decode();
        const dispSize = 64 * dpr;
        const scale = Math.min(dispSize / (img.naturalWidth || 1), dispSize / (img.naturalHeight || 1), 1);
        const dw = Math.max(1, Math.round(img.naturalWidth * scale));
        const dh = Math.max(1, Math.round(img.naturalHeight * scale));
        const pad = 4 * dpr;
        const boxW = dw + pad * 2;
        const boxH = dh + pad * 2;

        ctx.save();
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1.5 * dpr;
        ctx.setLineDash([4 * dpr, 3 * dpr]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx + boxW / 2, by + boxH / 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = lineColor;
        ctx.beginPath();
        ctx.arc(ax, ay, 3 * dpr, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(37,37,38,0.92)';
        ctx.strokeStyle = 'rgba(70,70,70,0.9)';
        ctx.lineWidth = 1 * dpr;
        roundRect(ctx, bx, by, boxW, boxH, 4 * dpr);
        ctx.fill();
        ctx.stroke();

        ctx.imageSmoothingEnabled = true;
        if (invertImages) {
          ctx.filter = 'invert(1)';
        }
        ctx.drawImage(img, bx + pad, by + pad, dw, dh);
        ctx.filter = 'none';
        ctx.restore();
      } catch {
        // Thumbnail unavailable; skip drawing this annotation image.
      }
    } else {
      // ---- Text callout --------------------------------------------------------
      // Leader line.
      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1.5 * dpr;
      ctx.setLineDash([4 * dpr, 3 * dpr]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      // Connect to center of callout box (approximate: 80px wide, 28px tall CSS).
      ctx.lineTo(bx + 40 * dpr, by + 14 * dpr);
      ctx.stroke();
      ctx.setLineDash([]);
      // Anchor dot.
      ctx.fillStyle = lineColor;
      ctx.beginPath();
      ctx.arc(ax, ay, 3 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Callout box.
      const label = ann.text || `Row ${ann.row}`;
      const pad = 6 * dpr;
      const fontSize = 12 * dpr;
      ctx.save();
      ctx.font = `400 ${fontSize}px sans-serif`;
      const textW = ctx.measureText(label).width;
      const boxW = textW + pad * 2;
      const boxH = fontSize * 1.4 + pad * 2;

      // Box background.
      ctx.fillStyle = badgeColor ? `rgba(${hexToRgb(badgeColor)},0.25)` : 'rgba(37,37,38,0.92)';
      ctx.strokeStyle = badgeColor ?? 'rgba(70,70,70,0.9)';
      ctx.lineWidth = 1 * dpr;
      roundRect(ctx, bx, by, boxW, boxH, 4 * dpr);
      ctx.fill();
      ctx.stroke();

      // Text.
      ctx.fillStyle = '#cccccc';
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 2 * dpr;
      ctx.fillText(label, bx + pad, by + pad + fontSize);
      ctx.restore();
    }
  }

  // ---- Around-the-map labels + leader lines --------------------------------
  const aroundLabels = opts.aroundLabels ?? [];
  if (aroundLabels.length) {
    const lw = (opts.leaderWidth ?? 1.5) * dpr;
    const fontFamily = opts.labelFontFamily || 'sans-serif';
    const leaderStyle = opts.leaderStyle ?? 'straight';

    for (const al of aroundLabels) {
      const ax = al.anchorX * dpr;
      const ay = al.anchorY * dpr;
      const lx = al.screenX * dpr;
      const ly = al.screenY * dpr;
      const fontSize = al.size * dpr;

      const lineColor =
        opts.leaderColor === 'grey'
          ? 'rgba(170,170,170,0.85)'
          : al.clusterColor
            ? al.clusterColor + 'cc'
            : 'rgba(170,170,170,0.85)';

      // ---- Leader line ----
      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.fillStyle = lineColor;
      ctx.lineWidth = lw;

      if (leaderStyle === 'wedge') {
        // Filled isoceles triangle / wedge.
        const dx = lx - ax;
        const dy = ly - ay;
        const len = Math.hypot(dx, dy);
        if (len > 1) {
          const nx = -dy / len;
          const ny = dx / len;
          const tailW = lw * 2.2;
          ctx.beginPath();
          ctx.moveTo(ax + nx * tailW, ay + ny * tailW);
          ctx.lineTo(lx, ly);
          ctx.lineTo(ax - nx * tailW, ay - ny * tailW);
          ctx.closePath();
          ctx.fill();
        }
      } else if (leaderStyle === 'curved') {
        const mx = (ax + lx) / 2;
        const my = (ay + ly) / 2;
        const dx = lx - ax;
        const dy = ly - ay;
        const len = Math.hypot(dx, dy);
        const perp = len > 0 ? 0.2 : 0;
        const cpx = mx - dy * perp;
        const cpy = my + dx * perp;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(cpx, cpy, lx, ly);
        ctx.stroke();
      } else {
        // Straight line.
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(lx, ly);
        ctx.stroke();
      }
      // Anchor dot.
      ctx.beginPath();
      ctx.arc(ax, ay, lw * 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // ---- Label text ----
      ctx.save();
      ctx.font = `${al.weight ?? 600} ${fontSize}px '${fontFamily}', sans-serif`;
      const tw = ctx.measureText(al.text).width;
      const pad = 5 * dpr;

      // Background halo / badge.
      if (al.badge) {
        const [br, bg, bb, ba] = al.badge;
        ctx.fillStyle = `rgba(${br},${bg},${bb},${ba / 255})`;
        roundRect(ctx, lx - tw / 2 - pad, ly - fontSize / 2 - pad / 2, tw + pad * 2, fontSize + pad, 3 * dpr);
        ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,1)`;
      } else {
        // Soft shadow as halo.
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 3 * dpr;
        const [r, g, b, a] = al.color;
        ctx.fillStyle = `rgba(${r},${g},${b},${a / 255})`;
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(al.text, lx, ly);
      ctx.restore();
    }
  }
}

/** Draw shapes onto the export canvas using 2D canvas operations. */
function drawShapesOnCanvas(
  ctx: CanvasRenderingContext2D,
  shapes: Shape[],
  projectWorld: (wx: number, wy: number) => [number, number] | null,
  dpr: number,
): void {
  for (const shape of shapes) {
    ctx.save();
    const sc = shape.style.strokeColor;
    const fc = shape.style.fillColor;
    ctx.strokeStyle = `rgba(${sc[0]},${sc[1]},${sc[2]},${sc[3] / 255})`;
    ctx.fillStyle = `rgba(${fc[0]},${fc[1]},${fc[2]},${fc[3] / 255})`;
    ctx.lineWidth = shape.style.strokeWidth * dpr;
    ctx.globalAlpha = shape.style.opacity;
    if (shape.style.dash?.length) ctx.setLineDash(shape.style.dash.map((d) => d * dpr));

    if (shape.kind === 'text') {
      // biome-ignore lint/suspicious/noExplicitAny: Shape union lacks narrowed per-kind types; kind check guarantees TextShape fields
      const t = shape as any;
      const s = projectWorld(t.x, t.y);
      if (s) {
        ctx.font = `${(t.fontSize ?? 14) * dpr}px ${t.fontFamily ?? 'sans-serif'}`;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText(t.text, s[0] * dpr, s[1] * dpr);
      }
    } else if (shape.kind === 'line' || shape.kind === 'arrow') {
      // biome-ignore lint/suspicious/noExplicitAny: Shape union lacks narrowed per-kind types; kind check guarantees LineShape fields
      const pts = (shape as any).points as [number, number][];
      if (pts.length >= 2) {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const s = projectWorld(pts[i][0], pts[i][1]);
          if (!s) continue;
          if (i === 0) ctx.moveTo(s[0] * dpr, s[1] * dpr);
          else ctx.lineTo(s[0] * dpr, s[1] * dpr);
        }
        ctx.stroke();
        // Draw arrowhead(s) based on style.arrowHead.
        const ah = shape.style.arrowHead ?? (shape.kind === 'arrow' ? 'end' : 'none');
        const drawArrowTip = (tipPt: [number, number], fromPt: [number, number]) => {
          const s1 = projectWorld(tipPt[0], tipPt[1]);
          const s2 = projectWorld(fromPt[0], fromPt[1]);
          if (!s1 || !s2) return;
          const angle = Math.atan2(s1[1] - s2[1], s1[0] - s2[0]);
          const len = 10 * dpr;
          ctx.beginPath();
          ctx.moveTo(s1[0] * dpr, s1[1] * dpr);
          ctx.lineTo(
            (s1[0] - len * Math.cos(angle - Math.PI / 6)) * dpr,
            (s1[1] - len * Math.sin(angle - Math.PI / 6)) * dpr,
          );
          ctx.lineTo(
            (s1[0] - len * Math.cos(angle + Math.PI / 6)) * dpr,
            (s1[1] - len * Math.sin(angle + Math.PI / 6)) * dpr,
          );
          ctx.closePath();
          ctx.fillStyle = ctx.strokeStyle;
          ctx.fill();
        };
        if ((ah === 'end' || ah === 'both') && pts.length >= 2) drawArrowTip(pts[pts.length - 1], pts[pts.length - 2]);
        if ((ah === 'start' || ah === 'both') && pts.length >= 2) drawArrowTip(pts[0], pts[1]);
      }
    } else {
      // Closed shapes: use shapeToPolygon to get vertices.
      // biome-ignore lint/suspicious/noExplicitAny: Shape union lacks narrowed per-kind types; closed-kind check guarantees ClosedShape fields
      const poly = shapeToPolygon(shape as any);
      if (poly && poly.length >= 3) {
        ctx.beginPath();
        for (let i = 0; i < poly.length; i++) {
          const s = projectWorld(poly[i][0], poly[i][1]);
          if (!s) continue;
          if (i === 0) ctx.moveTo(s[0] * dpr, s[1] * dpr);
          else ctx.lineTo(s[0] * dpr, s[1] * dpr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function resolveInvertOption(imageInvert: boolean | 'auto' | undefined): boolean {
  if (imageInvert === true) return true;
  if (imageInvert === 'auto') {
    if (typeof document === 'undefined') return false;
    const cl = document.body.classList;
    return cl.contains('vscode-dark') || cl.contains('vscode-high-contrast');
  }
  return false;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hexToRgb(color: string): string {
  // Parse rgba() strings directly (they carry the channel values).
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(color);
  if (m) return `${m[1]},${m[2]},${m[3]}`;
  // Fall back to the shared hex parser (handles #rgb, #rrggbb; grey for invalid).
  return hexToRgbTriple(color).join(',');
}

/**
 * Draw the orientation gizmo onto the export canvas.
 *
 * Replicates the GizmoOverlay.svelte projection logic on a 2D canvas context.
 * Position: bottom-left corner, same geometry as the SVG overlay (76×76 px
 * square, 8 px from left, 28 px above the bottom).
 */
function drawGizmoOnCanvas(
  ctx: CanvasRenderingContext2D,
  rotationOrbit: number,
  rotationX: number,
  _cssWidth: number,
  cssHeight: number,
  dpr: number,
): void {
  // Gizmo geometry constants (CSS px, same as GizmoOverlay.svelte).
  const SIZE = 76;
  const C = SIZE / 2;
  const L = 24; // positive arm length
  const D = 6; // positive dot radius
  const NL = 13; // negative stub length
  const ND = 3; // negative dot radius
  const LEFT_CSS = 8;
  const BOTTOM_CSS = 28;

  // Axes: label, positive color, negative color, unit direction.
  const AXES = [
    { label: 'X', pos: '#e04444', neg: '#7a2020', dir: [1, 0, 0] as [number, number, number] },
    { label: 'Y', pos: '#40bb40', neg: '#1e601e', dir: [0, 1, 0] as [number, number, number] },
    { label: 'Z', pos: '#4080e0', neg: '#1a3a80', dir: [0, 0, 1] as [number, number, number] },
  ];

  /** Project a direction vector onto gizmo screen space. */
  function proj(dx: number, dy: number, dz: number): [number, number, number] {
    const θ = rotationOrbit * (Math.PI / 180);
    const φ = rotationX * (Math.PI / 180);
    const cosθ = Math.cos(θ);
    const sinθ = Math.sin(θ);
    const cosφ = Math.cos(φ);
    const sinφ = Math.sin(φ);
    const sx = dx * cosθ + dy * sinθ;
    const sy = (dx * sinθ - dy * cosθ) * sinφ - dz * cosφ;
    const depth = -(dx * sinθ - dy * cosθ) * cosφ + dz * sinφ;
    return [sx, sy, depth];
  }

  // Build projected axis data, sorted back-to-front.
  const axisData = AXES.map((a) => {
    const [sx, sy, depth] = proj(a.dir[0], a.dir[1], a.dir[2]);
    const [nsx, nsy] = proj(-a.dir[0], -a.dir[1], -a.dir[2]);
    const ex = C + sx * L;
    const ey = C + sy * L;
    const nex = C + nsx * NL;
    const ney = C + nsy * NL;
    // Label offset past the dot.
    const TEXT_OFF = 8;
    const lex = ex + (sx >= 0 ? TEXT_OFF : -TEXT_OFF + 2);
    const ley = ey + (sy >= 0 ? TEXT_OFF : -TEXT_OFF + 2);
    return { ...a, ex, ey, nex, ney, lex, ley, depth };
  }).sort((a, b) => a.depth - b.depth);

  // Physical-pixel origin of the gizmo square.
  const originX = LEFT_CSS * dpr;
  const originY = (cssHeight - BOTTOM_CSS - SIZE) * dpr;

  ctx.save();
  ctx.translate(originX, originY);

  // Scale all geometry by dpr.
  const scale = dpr;

  // Background disc.
  ctx.beginPath();
  ctx.arc(C * scale, C * scale, (C - 2) * scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fill();

  // Draw axes back-to-front for correct occlusion.
  for (const a of axisData) {
    // Negative stub.
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = a.neg;
    ctx.lineWidth = 1.5 * scale;
    ctx.beginPath();
    ctx.moveTo(C * scale, C * scale);
    ctx.lineTo(a.nex * scale, a.ney * scale);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(a.nex * scale, a.ney * scale, ND * scale, 0, Math.PI * 2);
    ctx.fillStyle = a.neg;
    ctx.fill();

    // Positive arm.
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = a.pos;
    ctx.lineWidth = 2.5 * scale;
    ctx.beginPath();
    ctx.moveTo(C * scale, C * scale);
    ctx.lineTo(a.ex * scale, a.ey * scale);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(a.ex * scale, a.ey * scale, D * scale, 0, Math.PI * 2);
    ctx.fillStyle = a.pos;
    ctx.fill();

    // Axis label.
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = a.pos;
    ctx.font = `600 ${10 * scale}px system-ui, sans-serif`;
    // Determine alignment from projected direction.
    const [sx] = proj(a.dir[0], a.dir[1], a.dir[2]);
    const [, sy] = proj(a.dir[0], a.dir[1], a.dir[2]);
    ctx.textAlign = sx > 0.1 ? 'left' : sx < -0.1 ? 'right' : 'center';
    ctx.textBaseline = sy > 0.1 ? 'top' : sy < -0.1 ? 'bottom' : 'middle';
    ctx.fillText(a.label, a.lex * scale, a.ley * scale);
  }

  ctx.restore();
}
