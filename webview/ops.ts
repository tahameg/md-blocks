/** Block operations shared by the keyboard, the slash menu, drag and drop and the native menus. */
import { Block, BlockType, parseDoc, serializeDoc } from '../src/shared/blocks';
import { convertSrc } from '../src/shared/codec';
import { newId } from '../src/shared/util';
import { S, commit, indexOf, render, selectedIds, setAttrs, structural, typeChanged } from './state';

export function makeBlock(type: BlockType, src: string): Block {
  return { id: newId(), type, src };
}

export function insertAt(index: number, ...blocks: Block[]): void {
  structural(() => S.blocks.splice(index, 0, ...blocks));
}

export function insertAfter(ref: Block | undefined, ...blocks: Block[]): void {
  insertAt(ref ? indexOf(ref.id) + 1 : S.blocks.length, ...blocks);
}

export function removeBlocks(ids: string[]): void {
  const set = new Set(ids);
  structural(() => {
    S.blocks = S.blocks.filter((b) => !set.has(b.id));
  });
  for (const id of ids) {
    S.selected.delete(id);
    if (S.attrs[id]) setAttrs(id, null);
  }
}

/** Moves a group of blocks one step up or down (past the neighbouring block). */
export function moveBlocks(ids: string[], dir: -1 | 1): boolean {
  const set = new Set(ids);
  const idx = S.blocks.map((b, i) => (set.has(b.id) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return false;
  const first = idx[0]!;
  const last = idx[idx.length - 1]!;
  if ((dir < 0 && first === 0) || (dir > 0 && last === S.blocks.length - 1)) return false;
  const neighbour = S.blocks[dir < 0 ? first - 1 : last + 1]!;
  moveBefore(ids, dir < 0 ? neighbour.id : S.blocks[last + 2]?.id ?? null);
  return true;
}

/** Moves blocks so they stand before `beforeId` (null = at the end). */
export function moveBefore(ids: string[], beforeId: string | null): void {
  const set = new Set(ids);
  if (beforeId && set.has(beforeId)) return;
  structural(() => {
    const moving = S.blocks.filter((b) => set.has(b.id));
    const rest = S.blocks.filter((b) => !set.has(b.id));
    const at = beforeId ? rest.findIndex((b) => b.id === beforeId) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, ...moving);
    S.blocks = rest;
  });
}

export function turnInto(ids: string[], type: BlockType): void {
  for (const id of ids) {
    const b = S.blocks.find((x) => x.id === id);
    if (!b || b.type === type || b.type === 'table' || b.type === 'divider' || b.type === 'raw') continue;
    b.src = convertSrc(b, type);
    b.type = type;
    typeChanged(b);
  }
  commit();
  render();
}

export function duplicate(ids: string[]): string[] {
  const order = S.blocks.filter((b) => ids.includes(b.id));
  const last = order[order.length - 1];
  const copies = order.map((b) => makeBlock(b.type, b.src));
  insertAfter(last, ...copies);
  copies.forEach((c, i) => {
    const a = S.attrs[order[i]!.id];
    if (a) setAttrs(c.id, structuredClone(a));
  });
  commit();
  return copies.map((c) => c.id);
}

/** Markdown of some blocks (for copy / drag). */
export function markdownOf(ids: string[]): string {
  const blocks = S.blocks.filter((b) => ids.includes(b.id)).map((b) => ({ ...b, sep: undefined }));
  return serializeDoc({ lead: '', blocks, eol: '\n' }).replace(/\n$/, '');
}

/** Blocks parsed from pasted Markdown. */
export function blocksFromMarkdown(text: string): Block[] {
  return parseDoc(text.replace(/\r\n/g, '\n')).blocks.map((b) => ({ ...b, id: newId(), sep: undefined }));
}

export function selectOnly(id: string | null): void {
  S.selected.clear();
  if (id) S.selected.add(id);
  S.anchor = id;
}

export function selectTo(id: string): void {
  const a = S.anchor && indexOf(S.anchor) >= 0 ? indexOf(S.anchor) : indexOf(id);
  const b = indexOf(id);
  S.selected.clear();
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) S.selected.add(S.blocks[i]!.id);
}

export { selectedIds };
