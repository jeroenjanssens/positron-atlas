/**
 * Typed interfaces for deck.gl internals that are not exposed in the public API.
 *
 * deck.gl's public TypeScript types leave gaps for:
 *   - Internal Deck properties (layerManager, viewManager, device, getCanvas, getViewports)
 *   - Binary layer data (the `{ length, attributes }` format, including `normalized`)
 *   - Layer internals accessed by custom subclasses (getAttributeManager, state.model,
 *     context.viewport)
 *
 * Prefer deck.gl's own exported types wherever they exist.  Hand-written types here cover
 * only what deck.gl does not export.
 */

import type { Viewport } from '@deck.gl/core';
import type { TypedArray } from '@math.gl/types';

// ---------------------------------------------------------------------------
// Internal Deck surface (deckEx)
// ---------------------------------------------------------------------------

/**
 * Minimal interface for the internal deck.gl `Deck` surface that is not exposed in its
 * public TypeScript types.  Used by `ScatterRenderer.deckEx` to avoid `as any` casts when
 * accessing these well-known internals.
 *
 * @internal
 */
export interface DeckInterface {
  /** Returns the WebGL canvas element used by deck.gl. */
  getCanvas?(): HTMLCanvasElement | undefined;
  /** Synchronous pick query (internal deck API). */
  pickObject?(opts: { x: number; y: number; radius: number }): unknown;
  /** Layer manager for forcing a layer update before export. */
  layerManager?: { needsUpdate?(): boolean; updateLayers?(): void };
  /** luma.gl device (deck.gl ≥ 9). Provides access to the WebGL2 context. */
  device?: { gl: WebGL2RenderingContext };
  /** Internal view manager — present once deck has initialised. */
  viewManager?: unknown;
  /** Returns all active viewports. */
  getViewports?(): Viewport[];
}

// ---------------------------------------------------------------------------
// Binary layer data
// ---------------------------------------------------------------------------

/**
 * A single binary attribute descriptor for deck.gl's binary data format.
 *
 * deck.gl's `BinaryAttribute` type (`@deck.gl/core`) does not include `normalized`,
 * which is accepted at runtime but absent from the public type declaration.
 * This interface extends the shape deck.gl uses internally.
 */
export interface BinaryLayerAttribute {
  value: TypedArray;
  size: number;
  normalized?: boolean;
  offset?: number;
  stride?: number;
}

/**
 * Binary data format for deck.gl layers: `data = { length, attributes }`.
 *
 * deck.gl's public `LayerData<T>` type accepts this shape at runtime, but the
 * `attributes` values must extend `BinaryAttribute`, which lacks `normalized`.
 * Use `data: binaryData as unknown as LayerDataSource<unknown>` to bypass the
 * public-type mismatch while keeping the intent readable.
 */
export interface BinaryLayerData {
  length: number;
  attributes: Record<string, BinaryLayerAttribute>;
}

// ---------------------------------------------------------------------------
// Layer internals (custom subclasses)
// ---------------------------------------------------------------------------

/**
 * Typed accessor for deck.gl layer internals used by custom `CompositeLayer`
 * subclasses (e.g. `BoxesLayer` in `boxes.ts`).  These are truly internal and
 * have no corresponding public type, so `as unknown as DeckLayerInternals` is
 * the narrowest cast that documents intent.
 *
 * @internal
 */
export interface DeckLayerInternals {
  getAttributeManager?():
    | {
        addInstanced(attrs: Record<string, { size: number; accessor: string; defaultValue?: number }>): void;
      }
    | undefined;
  state?: { model?: { props?: { uniforms?: Record<string, number> } } };
  context?: { viewport?: { cameraPosition?: number[] } };
}
