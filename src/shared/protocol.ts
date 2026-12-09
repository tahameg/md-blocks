/** Messages between the extension and the webview, and the viewer-only data kept per file. */
import type { Block } from './blocks';

/** Things only this viewer knows about a block (never written into the Markdown). */
export interface BlockAttrs {
  color?: string;
  table?: TableAttrs;
}

export interface TableAttrs {
  /** Column widths in px (null = automatic). */
  colWidths?: (number | null)[];
  /** Row heights in px, body rows only (null = automatic). */
  rowHeights?: (number | null)[];
  /** Height of the table block's scroll area in px. */
  height?: number;
}

export interface ViewState {
  scrollTop?: number;
}

export interface InitMessage {
  type: 'init';
  blocks: Block[];
  attrs: Record<string, BlockAttrs>;
  view: ViewState;
  settings: { pageWidth: number };
}

export type ToWebview =
  | InitMessage
  | { type: 'update'; blocks: Block[] }
  | { type: 'menu'; action: string; ctx: MenuContext }
  | { type: 'settings'; settings: { pageWidth: number } };

export type ToExtension =
  | { type: 'ready' }
  | { type: 'edit'; blocks: Block[] }
  | { type: 'attrs'; id: string; attrs: BlockAttrs | null }
  | { type: 'view'; view: ViewState }
  | { type: 'openLink'; href: string }
  | { type: 'copy'; text: string };

/** What `data-vscode-context` carries to a native menu command (and back). */
export interface MenuContext {
  webviewSection?: string;
  blockId?: string;
  blockType?: string;
  row?: number;
  col?: number;
}
