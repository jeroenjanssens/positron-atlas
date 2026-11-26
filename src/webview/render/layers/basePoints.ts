/**
 * Base point-set layer builder.
 *
 * Returns ScatterplotLayer and IconLayer instances for the 'base' overlay bucket,
 * including grid mode (one set of layers per panel), search two-pass highlighting,
 * symbol (IconLayer) support, and hidden-points fading.
 */

import { IconLayer, ScatterplotLayer } from '@deck.gl/layers';
import { getSymbolAtlas, symbolName } from '../../atlas/symbols';
import { ADDITIVE, NORMAL, NORMAL_3D, buildFilterValues, type RenderState } from './types';

type BaseLayer = ScatterplotLayer | IconLayer;

/** Build ScatterplotLayers / IconLayers for the 'base' overlay bucket. */
export function buildBaseLayers(state: RenderState): BaseLayer[] {
  // D1: When showPoints is false, suppress all base scatter layers.
  // Glow, shadows, labels, and outlines are separate layers and still render.
  if (!state.showPoints) return [];

  const {
    sets,
    filters,
    searchFilters,
    style,
    version,
    gridEnabled,
    gridPanelColors,
    is3D,
    density,
    baseExts,
    allVisible,
    searchActive,
  } = state;
  const { pointSize, opacity } = style;
  const layers: BaseLayer[] = [];

  // In grid mode, render one set of layers per panel with per-panel colours.
  if (gridEnabled && gridPanelColors.length > 0) {
    for (let pi = 0; pi < gridPanelColors.length; pi++) {
      const panelColors = gridPanelColors[pi];
      for (let si = 0; si < sets.length; si++) {
        const s = sets[si];
        if (s.length === 0) continue;
        const nd = s.positionStride ?? 2;
        const filter = filters[si] ?? null;
        const hasFilter = filter !== null && (filter.hidden.size > 0 || !!filter.precomputed);
        const legendValues = hasFilter ? buildFilterValues(filter) : allVisible(s.length);
        const layerOpacity = s.layerOpacity ?? 1;
        const effectiveOpacity = opacity * layerOpacity;
        const layerBlending = s.layerBlending;
        const setParams = layerBlending === 'additive' ? ADDITIVE : is3D ? NORMAL_3D : density ? ADDITIVE : NORMAL;
        // Use per-panel colors when available; fall back to the set's own colors.
        const colorsData = panelColors ?? s.colors;
        const hiddenLayer = state.hiddenPointsLayer(
          `g${pi}-points-${s.id}`,
          s,
          nd,
          legendValues,
          colorsData,
          hasFilter,
          layerOpacity,
          is3D,
        );
        if (hiddenLayer) layers.push(hiddenLayer);
        layers.push(
          new ScatterplotLayer({
            id: `g${pi}-points-${s.id}`,
            data: {
              length: s.length,
              attributes: {
                getPosition: { value: s.positions, size: nd },
                getFillColor: { value: colorsData, size: 4, normalized: true },
                getFilterValue: { value: legendValues, size: 1 },
              },
            } as any,
            radiusUnits: 'pixels',
            billboard: is3D,
            getRadius: s.radii ? 1 : pointSize / 2,
            radiusMinPixels: 0.5,
            stroked: false,
            filled: true,
            antialiasing: !density,
            opacity: density ? Math.max(0.02, effectiveOpacity * 0.15) : effectiveOpacity,
            pickable: false,
            parameters: setParams as any,
            updateTriggers: { getPosition: version, getFillColor: version + pi, getFilterValue: version },
            extensions: baseExts,
            filterRange: [0.5, 1.5] as [number, number],
          } as any),
        );
      }
    }
    return layers;
  }

  for (let si = 0; si < sets.length; si++) {
    const s = sets[si];
    if (s.length === 0) continue;
    const nd = s.positionStride ?? 2;
    const filter = filters[si] ?? null;
    // A precomputed histogram filter must also be applied even when hidden.size === 0.
    const hasFilter = filter !== null && (filter.hidden.size > 0 || !!filter.precomputed);
    // Always attach the DataFilterExtension and a filter value per point (1 = visible,
    // 0 = hidden; all ones without a filter). Adding or removing a layer extension after
    // the layer exists does not rebuild its shaders, which hid every point.
    const legendValues = hasFilter ? buildFilterValues(filter) : allVisible(s.length);
    const sf = searchFilters[si] ?? null;
    // Per-layer opacity multiplier and blending override.
    const layerOpacity = s.layerOpacity ?? 1;
    const effectiveOpacity = opacity * layerOpacity;
    const layerBlending = s.layerBlending;
    const setParams = layerBlending === 'additive' ? ADDITIVE : is3D ? NORMAL_3D : density ? ADDITIVE : NORMAL;

    // Points removed by a filter, drawn faintly underneath when hiddenPoints is 'fade'.
    const hiddenLayer = state.hiddenPointsLayer(
      `points-${s.id}`,
      s,
      nd,
      legendValues,
      s.colors,
      hasFilter,
      layerOpacity,
      is3D,
    );
    if (hiddenLayer) layers.push(hiddenLayer);

    // Build a data attributes object to support optional per-point radii.
    const makeAttrs = (filterValue: Float32Array): Record<string, any> => {
      const attrs: Record<string, any> = {
        getPosition: { value: s.positions, size: nd },
        getFillColor: { value: s.colors, size: 4, normalized: true },
        getFilterValue: { value: filterValue, size: 1 },
      };
      if (s.radii) attrs['getRadius'] = { value: s.radii, size: 1 };
      return attrs;
    };

    if (searchActive && sf !== null) {
      // Two-pass: faded base layer for all legend-visible points, bright highlight for matches.
      // The highlight pass only shows points that BOTH match the search AND are legend-visible.
      const searchAndVisible = new Float32Array(sf.length);
      for (let i = 0; i < sf.length; i++) {
        searchAndVisible[i] = Math.min(sf[i], legendValues[i]);
      }
      if (s.symbolCode && s.symbolCode > 0) {
        // Symbol (IconLayer) two-pass for search.
        const { iconAtlas: ia, iconMapping } = getSymbolAtlas();
        const iconAtlas = ia as any; // deck.gl accepts HTMLCanvasElement at runtime
        const icon = symbolName(s.symbolCode);
        const makeIconAttrs = (filterValue: Float32Array) => ({
          getPosition: { value: s.positions, size: nd },
          getColor: { value: s.colors, size: 4, normalized: true },
          getFilterValue: { value: filterValue, size: 1 },
        });
        layers.push(
          new IconLayer({
            id: `points-${s.id}-base`,
            data: { length: s.length, attributes: makeIconAttrs(legendValues) } as any,
            iconAtlas,
            iconMapping,
            getIcon: () => icon,
            sizeUnits: 'pixels',
            getSize: s.radii ? 1 : pointSize,
            billboard: is3D,
            opacity: density ? Math.max(0.02, effectiveOpacity * 0.03) : effectiveOpacity * 0.18,
            pickable: false,
            parameters: setParams as any,
            updateTriggers: { getPosition: version, getColor: version, getFilterValue: version },
            extensions: baseExts,
            filterRange: [0.5, 1.5] as [number, number],
          }),
        );
        layers.push(
          new IconLayer({
            id: `points-${s.id}-highlight`,
            data: { length: s.length, attributes: makeIconAttrs(searchAndVisible) } as any,
            iconAtlas,
            iconMapping,
            getIcon: () => icon,
            sizeUnits: 'pixels',
            getSize: s.radii ? 1 : pointSize,
            billboard: is3D,
            opacity: density ? Math.max(0.02, effectiveOpacity * 0.15) : effectiveOpacity,
            pickable: false,
            parameters: setParams as any,
            updateTriggers: { getPosition: version, getColor: version, getFilterValue: version },
            extensions: baseExts,
            filterRange: [0.5, 1.5] as [number, number],
          }),
        );
      } else {
        // Base pass: all legend-visible points at reduced opacity.
        layers.push(
          new ScatterplotLayer({
            id: `points-${s.id}-base`,
            data: { length: s.length, attributes: makeAttrs(legendValues) } as any,
            radiusUnits: 'pixels',
            // In 3D, draw points as camera-facing dots (flat discs look like dashes when tilted).
            billboard: is3D,
            getRadius: s.radii ? 1 : pointSize / 2,
            radiusMinPixels: 0.5,
            stroked: false,
            filled: true,
            antialiasing: !density,
            opacity: density ? Math.max(0.02, effectiveOpacity * 0.03) : effectiveOpacity * 0.18,
            pickable: false,
            parameters: setParams as any,
            updateTriggers: { getPosition: version, getFillColor: version, getFilterValue: version },
            extensions: baseExts,
            filterRange: [0.5, 1.5] as [number, number],
          }),
        );
        // Highlight pass: only matching & legend-visible points at full opacity.
        layers.push(
          new ScatterplotLayer({
            id: `points-${s.id}-highlight`,
            data: { length: s.length, attributes: makeAttrs(searchAndVisible) } as any,
            radiusUnits: 'pixels',
            // In 3D, draw points as camera-facing dots (flat discs look like dashes when tilted).
            billboard: is3D,
            getRadius: s.radii ? 1 : pointSize / 2,
            radiusMinPixels: 0.5,
            stroked: false,
            filled: true,
            antialiasing: !density,
            opacity: density ? Math.max(0.02, effectiveOpacity * 0.15) : effectiveOpacity,
            pickable: false,
            parameters: setParams as any,
            updateTriggers: { getPosition: version, getFillColor: version, getFilterValue: version },
            extensions: baseExts,
            filterRange: [0.5, 1.5] as [number, number],
          }),
        );
      }
    } else if (s.symbolCode && s.symbolCode > 0) {
      // No search, non-circle symbol: IconLayer with canvas sprite atlas (mask: true per icon).
      const { iconAtlas: ia2, iconMapping } = getSymbolAtlas();
      const iconAtlas = ia2 as any; // deck.gl accepts HTMLCanvasElement at runtime
      const icon = symbolName(s.symbolCode);
      layers.push(
        new IconLayer({
          id: `points-${s.id}`,
          data: {
            length: s.length,
            attributes: {
              getPosition: { value: s.positions, size: nd },
              getColor: { value: s.colors, size: 4, normalized: true },
              getFilterValue: { value: legendValues, size: 1 },
            },
          } as any,
          iconAtlas,
          iconMapping,
          getIcon: () => icon,
          sizeUnits: 'pixels',
          getSize: s.radii ? 1 : pointSize,
          billboard: is3D,
          opacity: density ? Math.max(0.02, effectiveOpacity * 0.15) : effectiveOpacity,
          pickable: false,
          parameters: setParams as any,
          updateTriggers: { getPosition: version, getColor: version, getFilterValue: version },
          extensions: baseExts,
          filterRange: [0.5, 1.5] as [number, number],
        }),
      );
    } else {
      // No search: single layer with combined legend+histogram filter.
      layers.push(
        new ScatterplotLayer({
          id: `points-${s.id}`,
          data: { length: s.length, attributes: makeAttrs(legendValues) } as any,
          radiusUnits: 'pixels',
          // In 3D, draw points as camera-facing dots (flat discs look like dashes when tilted).
          billboard: is3D,
          getRadius: s.radii ? 1 : pointSize / 2,
          radiusMinPixels: 0.5,
          stroked: false,
          filled: true,
          antialiasing: !density,
          opacity: density ? Math.max(0.02, effectiveOpacity * 0.15) : effectiveOpacity,
          pickable: false,
          parameters: setParams as any,
          updateTriggers: { getPosition: version, getFillColor: version, getFilterValue: version },
          // filterRange [0.5, 1.5] shows values == 1 (visible) and hides values == 0 (hidden).
          extensions: baseExts,
          filterRange: [0.5, 1.5] as [number, number],
        }),
      );
    }
  }
  return layers;
}
