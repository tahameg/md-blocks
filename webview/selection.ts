/**
 * Selecting whole blocks with the mouse:
 *  - a drag that starts outside the blocks (the page's margins, the gutter) draws a rectangle and
 *    selects every block it reaches;
 *  - a drag that starts in a block's text selects text; once it leaves that block it selects
 *    blocks instead (the text selection is dropped, so no half-selected text shows).
 * A press without a drag keeps its old meaning (the caller's `click`).
 */
import { blockText } from '../src/shared/codec';
import { mapCaret } from './dom';
import { Caret } from './editor';
import { startEdit, stopEdit } from './edit';
import { blockEl, paintSelection } from './render';
import { S, byId, render } from './state';
import { closeCellEdit } from './table';

interface Drag {
  /** Where the press was, in page coordinates. */
  x: number;
  y: number;
  /** The pointer now (viewport). */
  cx: number;
  cy: number;
  /** pending: not moved yet; text: selecting text in a block; blocks: selecting blocks. */
  mode: 'pending' | 'text' | 'blocks';
  /** The block whose text the drag started in (text drags). */
  id?: string;
  /** Draw the rectangle (drags from outside the blocks). */
  rect: boolean;
  /** Selected before the drag (Shift / Ctrl / Cmd adds to it). */
  base: Set<string>;
  click?: () => void;
}

let drag: Drag | null = null;
const band = document.createElement('div');
band.className = 'sel-band';
let raf = 0;

/** A press outside the blocks: a rectangle selection once the pointer moves. */
export function pressOutside(e: MouseEvent, click: () => void): void {
  e.preventDefault();
  const add = e.shiftKey || e.ctrlKey || e.metaKey;
  drag = { x: e.pageX, y: e.pageY, cx: e.clientX, cy: e.clientY, mode: 'pending', rect: true, base: add ? new Set(S.selected) : new Set(), click };
  listen();
}

/**
 * A press in a block's text (its view, or its editor while it is being edited). The browser
 * selects the text; a view's selection becomes the editor's when the mouse is released.
 */
export function pressText(e: MouseEvent, id: string): void {
  drag = { x: e.pageX, y: e.pageY, cx: e.clientX, cy: e.clientY, mode: 'text', id, rect: false, base: new Set() };
  listen();
}

export function dragging(): boolean {
  return drag?.mode === 'blocks';
}

function listen(): void {
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('mouseup', onUp, true);
  window.addEventListener('scroll', onScroll, true);
}

function unlisten(): void {
  document.removeEventListener('mousemove', onMove, true);
  document.removeEventListener('mouseup', onUp, true);
  window.removeEventListener('scroll', onScroll, true);
  cancelAnimationFrame(raf);
  raf = 0;
}

function onMove(e: MouseEvent): void {
  const d = drag;
  if (!d) return;
  if (!(e.buttons & 1)) return onUp(e);
  d.cx = e.clientX;
  d.cy = e.clientY;
  if (d.mode === 'pending') {
    if (Math.hypot(e.pageX - d.x, e.pageY - d.y) < 4) return;
    startBlocks(d);
  } else if (d.mode === 'text') {
    // Well out of its block (half a line): selecting to the block's first or last character stays text.
    const el = d.id ? blockEl(d.id) : undefined;
    const r = el?.getBoundingClientRect();
    const slack = 12;
    if (!r || (e.clientY >= r.top - slack && e.clientY <= r.bottom + slack)) return;
    startBlocks(d);
  }
  e.preventDefault();
  update();
  autoScroll();
}

function onScroll(): void {
  if (drag?.mode === 'blocks') update();
}

function onUp(e: MouseEvent): void {
  const d = drag;
  drag = null;
  unlisten();
  if (!d) return;
  if (d.mode === 'pending') d.click?.();
  else if (d.mode === 'text') textUp(d.id!, e);
  else {
    band.remove();
    document.body.classList.remove('dragging', 'selecting');
    render();
  }
}

function startBlocks(d: Drag): void {
  d.mode = 'blocks';
  stopEdit();
  closeCellEdit();
  // A table's cell selection and the browser's text selection go; the keys now act on blocks.
  (document.activeElement as HTMLElement | null)?.blur?.();
  getSelection()?.removeAllRanges();
  document.body.classList.add('dragging', 'selecting');
  if (d.rect) document.body.appendChild(band);
}

/** The blocks between the press and the pointer (rows only: a block counts when the band reaches its height). */
function update(): void {
  const d = drag;
  if (!d) return;
  const y0 = Math.min(d.y, d.cy + scrollY);
  const y1 = Math.max(d.y, d.cy + scrollY);
  const sel = new Set(d.base);
  const hit: string[] = [];
  for (const b of S.blocks) {
    const el = blockEl(b.id);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom + scrollY > y0 && r.top + scrollY < y1) {
      sel.add(b.id);
      hit.push(b.id);
    }
  }
  S.selected = sel;
  // Shift + arrows / click go on from the end where the drag started.
  if (hit.length) S.anchor = d.cy + scrollY >= d.y ? hit[0]! : hit[hit.length - 1]!;
  paintSelection();
  if (d.rect) {
    const x0 = Math.min(d.x, d.cx + scrollX);
    const x1 = Math.max(d.x, d.cx + scrollX);
    Object.assign(band.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
  }
}

/** Near the top or bottom edge the page scrolls while the button is held. */
function autoScroll(): void {
  if (raf) return;
  const step = () => {
    raf = 0;
    const d = drag;
    if (!d || d.mode !== 'blocks') return;
    const edge = 40;
    const dy = d.cy < edge ? -Math.ceil((edge - d.cy) / 3) : d.cy > innerHeight - edge ? Math.ceil((d.cy - innerHeight + edge) / 3) : 0;
    if (!dy) return;
    scrollBy(0, dy);
    update();
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

/** The text of `el` before a DOM position. */
function textBefore(el: HTMLElement, node: Node, offset: number): string {
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(node, offset);
  return r.toString();
}

/** A text drag (or click) in a view ended: edit the block with the same caret or selection. */
function textUp(id: string, e: MouseEvent): void {
  const b = byId(id);
  // Already being edited: the editor handled it.
  if (!b || S.editing === id) return;
  const view = blockEl(id)?.querySelector<HTMLElement>(':scope > .body > .view, .view');
  const src = b.type === 'raw' ? b.src : blockText(b);
  const at = (prefix: string) => ({ md: mapCaret(src, prefix), plain: prefix.length });
  const s = getSelection();
  let caret: Caret = 'end';
  if (view && s && s.rangeCount && s.anchorNode && s.focusNode && view.contains(s.anchorNode)) {
    const a = at(textBefore(view, s.anchorNode, s.anchorOffset));
    let f: { md: number; plain: number };
    if (view.contains(s.focusNode)) f = at(textBefore(view, s.focusNode, s.focusOffset));
    else {
      // Released past the text (beside or under it): the selection goes to the text's end, or start.
      const r = view.getBoundingClientRect();
      const after = e.clientY > r.bottom || (e.clientY >= r.top && e.clientX > r.left);
      f = after ? { md: src.length, plain: (view.textContent ?? '').length } : { md: 0, plain: 0 };
    }
    caret = s.isCollapsed || (f.md === a.md && f.plain === a.plain) ? a : { ...a, to: f };
  } else if (view) {
    const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    const p = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
    const r = p ? null : document.caretRangeFromPoint?.(e.clientX, e.clientY);
    const node = p?.offsetNode ?? r?.startContainer;
    const off = p?.offset ?? r?.startOffset ?? 0;
    if (node && view.contains(node)) caret = at(textBefore(view, node, off));
  }
  startEdit(id, caret);
}
