/// <reference types="svelte" />
/// <reference types="vite/client" />

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  // biome-ignore lint/suspicious/noExplicitAny: VS Code's webview state is untyped JSON
  getState(): any;
  // biome-ignore lint/suspicious/noExplicitAny: VS Code's webview state is untyped JSON
  setState(state: any): void;
};

// Clipboard for shape copy/paste in ShapeLayer.svelte
interface Window {
  __clipboardShape?: import('./atlas/shapes').Shape;
}
