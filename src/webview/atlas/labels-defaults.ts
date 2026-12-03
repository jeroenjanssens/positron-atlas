/**
 * Default label options (separated to avoid circular imports).
 */
import type { LabelOptions } from '../../shared/protocol';

/** Default label options. */
export const DEFAULT_LABELS: LabelOptions = {
  column: null,
  placement: 'peak',
  maxPerGroup: 3,
  minRegionShare: 0.1,
  maxLabels: 0,
  minSize: 12,
  maxSize: 26,
  colorText: true,
  clusters: false,
  detail: 2,
  nameBy: 'number',
  outlines: false,
  // Typography
  fontFamily: '',
  fontWeight: 600,
  minFontWeight: 400,
  maxFontWeight: 700,
  wrapWidth: 9,
  lineSpacing: 0.95,
  haloWidth: 10,
  haloColor: '',
  textCase: 'asis',
  // Draggable labels
  dragOffsets: {},
  // Multi-level labels
  fineColumn: null,
  multiLevel: false,
  // Highlighted labels
  highlightGroups: [],
  // Labels around the map
  labelStyle: 'over',
  leaderStyle: 'straight',
  leaderColor: 'cluster',
  leaderWidth: 1.5,
};
