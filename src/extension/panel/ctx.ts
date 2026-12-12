/**
 * PanelCtx — the interface that handler modules use to access panel state.
 *
 * AtlasPanel implements this interface (the class itself is passed as ctx).
 * Handler modules in this directory import only PanelCtx; they never import
 * AtlasPanel directly, which prevents circular dependencies.
 *
 * The atlasCtx field is typed structurally (not via AtlasContext import) to avoid
 * a circular dependency between atlasPanel.ts and this file.
 */
import type * as vscode from 'vscode';
import type { PositronApi } from '../positron';
import type { KernelBridge } from '../kernelBridge';
import type { ToWebview, FileRef, PanelState, ToHost, FontCatalogEntry } from '../../shared/protocol';
import type { ImageResolver } from '../images';
import type { RuntimeClientInstance } from '@posit-dev/positron';

/** Structural alias for AtlasContext (avoids circular import with atlasPanel.ts). */
export type AtlasCtxLike = {
  extension: vscode.ExtensionContext;
  positron: PositronApi;
  log: vscode.LogOutputChannel;
  jobsRoot: vscode.Uri;
};

/** Minimal FontManager interface needed by handlers (avoids importing FontManager). */
export interface FontManagerLike {
  resolveFontCss(webview: vscode.Webview, family: string, scripts: string[]): Promise<string>;
  listFonts(): Promise<FontCatalogEntry[]>;
}

export interface PanelCtx {
  // ---- Core references --------------------------------------------------------
  readonly bridge: KernelBridge;
  readonly atlasCtx: AtlasCtxLike;
  /** Panel state.  Handlers read but do not reassign; use setState() to change it. */
  readonly state: PanelState;
  readonly jobDir: vscode.Uri;
  /** The webview associated with this panel (for URI conversion and ImageResolver). */
  readonly panelWebview: vscode.Webview;
  /** A fresh cache-busting version for a job file URI (shared with fileRef). */
  nextFileVersion(): number;
  /** The webview panel (for ImageResolver.resolve's permission dialog). */
  readonly panel: vscode.WebviewPanel;
  /** Font manager (for fontRequest / fontCatalog handlers). */
  readonly fontManager: FontManagerLike;

  // ---- Mutable state (handlers may read and write directly) -------------------
  jobId: string | undefined;
  projectionCurrent: boolean;
  anchorXYPath: string | undefined;
  imagePermission: 'always' | 'never' | 'ask';
  imageResolver: ImageResolver | undefined;
  pendingExportUri: vscode.Uri | undefined;
  pendingSaveHtmlCmdId: string | undefined;
  pendingSaveHtmlPath: string | undefined;
  commClient: RuntimeClientInstance | undefined;
  commApiDir: string;
  pendingCommCmds: Map<string, { name: string; args: Record<string, unknown> }>;

  // ---- Methods ----------------------------------------------------------------
  post(msg: ToWebview): void;
  fileRef(out: { file: string; dtype: FileRef['dtype']; shape: number[]; offset?: number }): FileRef;
  requireJob(): string;
  newToken(): vscode.CancellationToken;
  fail(e: unknown, fatal?: boolean): void;
  /** Merge next into the panel state, preserving variable/sessionId/languageId. */
  setState(next: PanelState): void;
  setNavPresetContext(preset: string): Promise<void>;
  /** Set AtlasPanel.focused = this panel. */
  setFocused(): void;
  /** If AtlasPanel.focused === this panel, clear it. */
  /** Clears the focused panel if it is this one; returns whether it was. */
  clearFocusedIfSelf(): boolean;
  /** Convert an extension URI to a webview-accessible resource URI. */
  asWebviewUri(uri: vscode.Uri): string;
}

/** Typed handler map — a missing entry is a compile error. */
export type HandlerMap = {
  [K in ToHost['type']]: (m: Extract<ToHost, { type: K }>, ctx: PanelCtx) => Promise<void>;
};
