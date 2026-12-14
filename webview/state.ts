/** The webview's state and the edits that change it. */
import type { Block } from '../src/shared/blocks';
import type { BlockAttrs, ToExtension } from '../src/shared/protocol';

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void };
const api = acquireVsCodeApi();

export function post(m: ToExtension): void {
  api.postMessage(m);
}

export const S = {
  blocks: [] as Block[],
  attrs: {} as Record<string, BlockAttrs>,
  /** Selected blocks (block selection mode, not text editing). */
  selected: new Set<string>(),
  anchor: null as string | null,
  /** The block whose text is being edited. */
  editing: null as string | null,
  pageWidth: 1200,
  /** Blocks to build again on the next render even if their source didn't change. */
  rebuild: new Set<string>(),
  /** The block whose edit shows Markdown (the raw-mode key) instead of rich text. */
  rawEdit: null as string | null,
};

export const byId = (id: string | undefined | null): Block | undefined => (id ? S.blocks.find((b) => b.id === id) : undefined);
export const indexOf = (id: string): number => S.blocks.findIndex((b) => b.id === id);
export const prevOf = (b: Block): Block | undefined => S.blocks[indexOf(b.id) - 1];
export const nextOf = (b: Block): Block | undefined => S.blocks[indexOf(b.id) + 1];

let timer: ReturnType<typeof setTimeout> | undefined;

/** Send the block list to the extension (which writes it into the document). */
export function commit(debounced = false): void {
  if (timer) clearTimeout(timer);
  timer = undefined;
  if (debounced) {
    timer = setTimeout(() => commit(false), 250);
    return;
  }
  post({ type: 'edit', blocks: S.blocks.map(({ id, type, src, sep }) => ({ id, type, src, sep })) });
}

export function cancelPendingCommit(): void {
  if (timer) clearTimeout(timer);
  timer = undefined;
}

export function flushCommit(): void {
  if (timer) commit(false);
}

/**
 * A change to the order or set of blocks. Every block whose next block changed loses its stored
 * separator, so the file gets a safe one (a list item followed by a paragraph needs a blank line).
 */
export function structural(fn: () => void): void {
  const before = new Map(S.blocks.map((b, i) => [b.id, S.blocks[i + 1]?.id ?? null]));
  fn();
  S.blocks.forEach((b, i) => {
    const next = S.blocks[i + 1]?.id ?? null;
    if (!before.has(b.id) || before.get(b.id) !== next) b.sep = undefined;
  });
}

/** A block changed its type: the separators around it may no longer be safe. */
export function typeChanged(b: Block): void {
  b.sep = undefined;
  const p = prevOf(b);
  if (p) p.sep = undefined;
}

export function setAttrs(id: string, attrs: BlockAttrs | null): void {
  if (attrs && Object.keys(attrs).length) S.attrs[id] = attrs;
  else delete S.attrs[id];
  post({ type: 'attrs', id, attrs });
}

/** Selected block ids in document order. */
export function selectedIds(): string[] {
  return S.blocks.filter((b) => S.selected.has(b.id)).map((b) => b.id);
}

let renderFn: () => void = () => {};
export function onRender(fn: () => void): void {
  renderFn = fn;
}
export function render(): void {
  renderFn();
}
