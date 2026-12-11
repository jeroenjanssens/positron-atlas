/**
 * Message dispatcher for the Atlas webview.
 *
 * Handles every ToWebview message type in one switch and delegates to the
 * appropriate sub-module.  atlas.svelte.ts keeps only a one-line delegation.
 */

import type { Atlas } from '../atlas.svelte';
import type { JobStatus, ToWebview } from '../../shared/protocol';
import { setSession } from './actions.svelte';
import { onTimeValues } from './animateOps';
import { enqueueApiCommand } from './api';
import { onGroupNames } from './clusters';
import { onColors, onHistogram, onHistValues, onSizes } from './colors';
import { assembleHtmlExport } from './exportHtml';
import { onGridColors, applyGridToRenderer } from './grid';
import { onLabelCodes } from './labels';
import { onImageUri, onRows, onTexts } from './hover';
import { handleError } from './error';
import { onNeighborsResult, onSortRowsResult } from './neighbors';
import { onOverlayPrepared, onOverlayRemoved, onOverlayRows, onOverlayXYChunk } from './overlay';
import { onPrepared, onStatus, runPrepare } from './prepare.svelte';
import { handleEstimate, onAnchorXY, onProjected, onXYChunk } from './projection.svelte';
import { onSearchEmpty, onSearchResults } from './search';
import { onHistValuesOverlay, onSearchOverlayEmpty, onSearchOverlayResults } from './searchOverlay';
import { onSymbolCodes } from './symbolsColumn';
import { onLabelsWritten } from './tags';
import { onTracks } from './tracksOps';
import { formatCount } from '../logic';
import type { ActionId } from '../input/bindings';

/** Handle one ToWebview message.  Called from atlas.svelte.ts handle(). */
export async function handleMessage(atlas: Atlas, msg: ToWebview): Promise<void> {
  switch (msg.type) {
    case 'init':
      setSession(atlas, msg.sessionId, msg.languageId ?? 'python', msg.variable, msg.notebookUri);
      atlas._languageId = msg.languageId ?? 'python';
      atlas.platform = msg.platform ?? 'linux';
      atlas.userKeybindings = msg.userKeybindings ?? null;
      atlas.showHint = msg.showHint ?? false;
      atlas.capabilities = msg.capabilities ?? null;
      atlas.onInit(msg.describe, msg.settings, msg.variable, msg.state);
      break;
    case 'status':
      onStatus(atlas, msg.task, msg.status as JobStatus);
      break;
    case 'prepared':
      await onPrepared(atlas, msg.result, msg.anchors, msg.anchorPos);
      break;
    case 'estimate':
      handleEstimate(atlas, msg.seconds, msg.rows);
      break;
    case 'xyChunk':
      if (msg.layerId) {
        await onOverlayXYChunk(atlas, msg.layerId, msg.file);
      } else {
        await onXYChunk(atlas, msg.file);
      }
      break;
    case 'projected':
      atlas.placementBackend = msg.backend ?? null;
      onProjected(atlas, msg.seconds, !!msg.exact);
      break;
    case 'colors':
      await onColors(atlas, msg.column, msg.file, msg.meta);
      // Also cache colors for grid panels that use this column.
      if (atlas.grid.enabled && atlas.grid.panels.some((p) => p.colorColumn === msg.column)) {
        await onGridColors(atlas, msg.column, msg.file, msg.meta, atlas.gridColorCache);
        applyGridToRenderer(atlas);
      }
      break;
    case 'sizes':
      await onSizes(atlas, msg.column, msg.file, msg.meta);
      break;
    case 'histValues':
      await onHistValues(atlas, msg.column, msg.file);
      break;
    case 'histogram':
      onHistogram(atlas, msg.column, msg.data);
      break;
    case 'anchorXY':
      await onAnchorXY(atlas, msg.file, msg.seconds);
      break;
    case 'labelCodes':
      await onLabelCodes(atlas, msg.column, msg.file, msg.meta, msg.purpose ?? 'labels');
      break;
    case 'groupNames':
      onGroupNames(atlas, msg.seq, msg.names);
      break;
    case 'labelsWritten':
      onLabelsWritten(atlas, msg.variable, msg.column, msg.rows, msg.describe);
      break;
    case 'comparison':
      if (msg.seq === atlas.compareSeq) {
        atlas.comparing = false;
        atlas.comparison = atlas.selection ? msg.result : null;
      }
      break;
    case 'selectionFrame':
      atlas.flash(`Created ${msg.variable} with ${formatCount(msg.rows)} rows`);
      break;
    case 'row':
      if (atlas.pendingHover) {
        atlas.tooltip = { ...atlas.pendingHover, row: msg.row, values: msg.values, image: msg.image };
      }
      break;
    case 'rows':
      onRows(atlas, msg);
      break;
    case 'texts':
      onTexts(atlas, msg);
      break;
    case 'imageUri':
      onImageUri(atlas, msg.row, msg.uri);
      break;
    case 'imagePermission':
      atlas.loadImagesFromUrls = msg.granted ? 'always' : 'never';
      break;
    case 'error':
      handleError(atlas, msg);
      break;
    case 'coordsAdded':
      atlas.dataVariable = msg.variable;
      atlas.flash(`Added ${msg.columns.join(', ')} to ${msg.variable}`);
      break;
    case 'searchResults':
      await onSearchResults(atlas, msg);
      break;
    case 'searchEmpty':
      onSearchEmpty(atlas, msg);
      break;
    case 'datamapplotSaved':
      atlas.flash(`Saved to ${msg.path}`);
      break;
    case 'exportHtmlAssembly':
      // Assemble the final HTML in the webview (packing, gzip, base64, HTML string)
      // then post exportHtmlReady back to the host.
      assembleHtmlExport(msg).catch((e: unknown) => {
        atlas.flash(`HTML export failed: ${e instanceof Error ? e.message : String(e)}`);
        atlas.htmlExportOpen = false;
      });
      break;
    case 'htmlExportSaved':
      atlas.htmlExportOpen = false;
      if (msg.path) atlas.flash(`HTML export saved to ${msg.path}`);
      break;
    case 'command':
      atlas.dispatcher?.dispatch(msg.id as ActionId);
      break;
    case 'settingsChanged':
      atlas.navSettings = msg.nav;
      atlas.applyPresetDefaults(msg.nav.preset);
      atlas.renderer?.setNavSettings(msg.nav, atlas.dims, () => atlas.tool);
      break;
    case 'apiCommand':
      enqueueApiCommand(atlas, msg.commandId, msg.name, msg.args);
      break;
    case 'overlayPrepared':
      onOverlayPrepared(atlas, msg.layerId, msg.nKept, msg.variable);
      break;
    case 'overlayRemoved':
      onOverlayRemoved(atlas, msg.layerId);
      break;
    case 'overlayRows':
      onOverlayRows(atlas, msg.seq, msg.layerId, msg.values);
      break;
    case 'symbolCodes':
      await onSymbolCodes(atlas, msg.column, msg.file, msg.categories);
      break;
    case 'overlayDescribe':
      atlas.overlayDescribes.set(msg.layerId, msg.columns);
      atlas.overlayDescribesVersion++;
      break;
    case 'searchOverlayResults':
      await onSearchOverlayResults(atlas, msg);
      break;
    case 'searchOverlayEmpty':
      onSearchOverlayEmpty(atlas, msg);
      break;
    case 'histValuesOverlay':
      await onHistValuesOverlay(atlas, msg);
      break;
    case 'neighborsResult':
      onNeighborsResult(atlas, msg);
      break;
    case 'sortRowsResult':
      onSortRowsResult(atlas, msg);
      break;
    case 'timeValues':
      await onTimeValues(atlas, msg);
      break;
    case 'tracks':
      await onTracks(atlas, msg);
      break;
    case 'videoSaved':
      atlas.flash(`Video saved to ${(msg as Extract<ToWebview, { type: 'videoSaved' }>).path}`);
      break;
    case 'cpuEngineChoice':
      if (msg.choice === 'kernel') {
        // User accepted the suggestion: switch to kernel-anchors and re-prepare.
        atlas.computeMode = 'kernel-anchors';
        // Use the full maxAnchors count now that the kernel handles the UMAP.
        if (atlas.settings) {
          atlas.prepare = { ...atlas.prepare, maxAnchors: atlas.settings.maxAnchors };
        }
        runPrepare(atlas);
      }
      // 'cancel' and 'never' require no webview action; the flag is stored in host globalState.
      break;
  }
}
