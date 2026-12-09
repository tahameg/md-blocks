/**
 * Giving blocks stable ids across parses. Markdown has no ids and the file must stay standard,
 * so a block is recognised by its anchor (type, content hash, first line) and its position.
 */
import { Block, BlockType, isEmptyBlock } from './blocks';
import { hash, newId, similarity } from './util';

export interface Anchor {
  id: string;
  type: BlockType;
  hash: string;
  /** First line (tables: the header row), for fuzzy matching after an edit. */
  head: string;
}

export function anchorOf(b: Block): Anchor {
  return { id: b.id, type: b.type, hash: hash(b.src), head: (b.src.split('\n')[0] ?? '').slice(0, 120) };
}

export function anchorsOf(blocks: Block[]): Anchor[] {
  return blocks.filter((b) => !isEmptyBlock(b)).map(anchorOf);
}

/**
 * Sets `id` on each block from the old anchors: same content first (nearest position), then the same
 * type between already-matched neighbours, then a similar first line. Others get new ids.
 */
export function reconcile(old: Anchor[], blocks: Block[], makeId: () => string = newId): void {
  const used = new Array<boolean>(old.length).fill(false);
  const match = new Array<number>(blocks.length).fill(-1);
  const byHash = new Map<string, number[]>();
  old.forEach((a, i) => {
    const list = byHash.get(a.hash);
    if (list) list.push(i);
    else byHash.set(a.hash, [i]);
  });

  // 1. Same content, nearest to where it would be given the last match.
  let lastOld = -1;
  let lastNew = -1;
  blocks.forEach((b, j) => {
    const cands = (byHash.get(hash(b.src)) ?? []).filter((i) => !used[i]);
    if (!cands.length) return;
    const expect = lastOld + (j - lastNew);
    const i = cands.reduce((best, c) => (Math.abs(c - expect) < Math.abs(best - expect) ? c : best));
    used[i] = true;
    match[j] = i;
    lastOld = i;
    lastNew = j;
  });

  // 2. Same type between matched neighbours (an edited block in place).
  for (let j = 0; j < blocks.length; j++) {
    if (match[j]! >= 0) continue;
    let lo = -1;
    for (let k = j - 1; k >= 0; k--)
      if (match[k]! >= 0) {
        lo = match[k]!;
        break;
      }
    let hi = old.length;
    for (let k = j + 1; k < blocks.length; k++)
      if (match[k]! >= 0) {
        hi = match[k]!;
        break;
      }
    for (let i = lo + 1; i < hi; i++) {
      if (!used[i] && old[i]!.type === blocks[j]!.type) {
        used[i] = true;
        match[j] = i;
        break;
      }
    }
  }

  // 3. A similar first line anywhere (a block moved and edited).
  blocks.forEach((b, j) => {
    if (match[j]! >= 0) return;
    const head = (b.src.split('\n')[0] ?? '').slice(0, 120);
    let best = -1;
    let score = 0.6;
    old.forEach((a, i) => {
      if (used[i] || a.type !== b.type) return;
      const s = similarity(a.head, head);
      if (s > score) {
        score = s;
        best = i;
      }
    });
    if (best >= 0) {
      used[best] = true;
      match[j] = best;
    }
  });

  const seen = new Set<string>();
  blocks.forEach((b, j) => {
    const i = match[j]!;
    let id = i >= 0 ? old[i]!.id : makeId();
    if (seen.has(id)) id = makeId();
    seen.add(id);
    b.id = id;
  });
}
