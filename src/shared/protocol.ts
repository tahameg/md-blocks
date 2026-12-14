/** Messages between the extension and the webview, and the viewer-only data kept per file. */
import type { Block } from './blocks';

/** Things only this viewer knows about a block (never written into the Markdown). */
export interface BlockAttrs {
  color?: string;
  table?: TableAttrs;
  diagram?: { height?: number };
}

export interface TableAttrs {
  /** Column widths in px (null = automatic). */
  colWidths?: (number | null)[];
  /** Row heights in px, body rows only (null = automatic). */
  rowHeights?: (number | null)[];
  /** Height of the table block's scroll area in px. */
  height?: number;
  /** Spread over the whole editor width instead of the page width. */
  wide?: boolean;
}

export interface ViewState {
  scrollTop?: number;
}

export interface Settings {
  pageWidth: number;
  /** The key that switches an edit between rich text and Markdown ("ctrl+shift+r"). */
  rawShortcut: string;
  /** Where added images are copied, as shown to the user (null = not chosen yet). */
  assets: string | null;
}

export interface InitMessage {
  type: 'init';
  blocks: Block[];
  attrs: Record<string, BlockAttrs>;
  view: ViewState;
  settings: Settings;
}

export type ToWebview =
  | InitMessage
  | { type: 'update'; blocks: Block[] }
  | { type: 'menu'; action: string; ctx: MenuContext }
  | { type: 'settings'; settings: Settings }
  /** An image for block `id` is in place: `url` goes into the Markdown. No url = cancelled or failed. */
  | { type: 'image'; id: string; url?: string };

/** Where an image comes from (the extension copies it into the assets folder). */
export type ImageSource =
  /** Pick a file with the open dialog. */
  | { kind: 'pick' }
  /** Bytes from a paste or a drop (base64). */
  | { kind: 'data'; name: string; data: string }
  /** A file dropped from VS Code's explorer. */
  | { kind: 'uri'; uri: string };

export type ToExtension =
  | { type: 'ready' }
  | { type: 'image'; id: string; source: ImageSource }
  | { type: 'assetsFolder' }
  /** Ctrl+Z / Ctrl+Y where the webview would otherwise handle it itself (the diagram canvas). */
  | { type: 'undo' }
  | { type: 'redo' }
  /** Whether the diagram engine loaded (shown to the user when it didn't; read by the VS Code test). */
  | { type: 'diagramStatus'; ok: boolean; error?: string }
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
