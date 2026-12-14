/**
 * Copying blocks: the clipboard gets the Markdown as plain text (what a text editor pastes) and
 * the blocks themselves in our own type, so pasting in MD Blocks gives the same blocks back
 * (with their viewer-only attrs: colour, table widths…, which never go into the text).
 */
import type { Block } from '../src/shared/blocks';
import type { BlockAttrs } from '../src/shared/protocol';
import { blocksFromMarkdown, makeBlock, markdownOf } from './ops';
import { S, setAttrs } from './state';

export const CLIP_TYPE = 'application/x-md-blocks';

interface Payload {
  v: 1;
  md: string;
  blocks: { type: Block['type']; src: string; attrs?: BlockAttrs }[];
}

/** The last copy, for a webview whose paste doesn't carry our type (matched by its text). */
let last: Payload | null = null;

const norm = (t: string) => t.replace(/\r\n/g, '\n');

/** A copy of something else: the text of the last block copy no longer means those blocks. */
export function forgetBlocks(): void {
  last = null;
}

export function writeBlocks(dt: DataTransfer | null, ids: string[]): void {
  const set = new Set(ids);
  const order = S.blocks.filter((b) => set.has(b.id));
  const md = markdownOf(ids);
  const payload: Payload = {
    v: 1,
    md,
    blocks: order.map((b) => {
      const a = S.attrs[b.id];
      return a ? { type: b.type, src: b.src, attrs: structuredClone(a) } : { type: b.type, src: b.src };
    }),
  };
  last = payload;
  dt?.setData('text/plain', md);
  dt?.setData(CLIP_TYPE, JSON.stringify(payload));
}

export interface Pasted {
  blocks: Block[];
  /** Gives the new blocks their attrs; call after they are in S.blocks. */
  apply(): void;
}

/** Blocks copied from MD Blocks, or null when the clipboard holds something else. */
export function readBlocks(dt: DataTransfer | null): Pasted | null {
  if (!dt) return null;
  let p: Payload | null = null;
  try {
    const raw = dt.getData(CLIP_TYPE);
    if (raw) p = JSON.parse(raw) as Payload;
  } catch {
    p = null;
  }
  if (!p && last && norm(dt.getData('text/plain')) === norm(last.md)) p = last;
  if (!p || p.v !== 1 || !Array.isArray(p.blocks) || !p.blocks.length) return null;
  // Each block's type comes from parsing its source again (the clipboard is only data).
  const blocks: Block[] = [];
  const attrs = new Map<string, BlockAttrs>();
  for (const x of p.blocks) {
    if (typeof x?.src !== 'string') return null;
    const parsed = x.src.trim() === '' ? [makeBlock('paragraph', '')] : blocksFromMarkdown(x.src);
    if (parsed.length === 1 && x.attrs && typeof x.attrs === 'object' && parsed[0]!.type === x.type) attrs.set(parsed[0]!.id, x.attrs);
    blocks.push(...parsed);
  }
  return {
    blocks,
    apply() {
      for (const [id, a] of attrs) setAttrs(id, structuredClone(a));
    },
  };
}
