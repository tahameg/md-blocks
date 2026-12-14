/** Webview entry: messages from the extension, mouse, keyboard, drag and drop, menu commands. */
import type { BlockType } from '../src/shared/blocks';
import { blockText, setCodeLang, setTodoChecked, todoChecked } from '../src/shared/codec';
import type { MenuContext, Settings, ToWebview } from '../src/shared/protocol';
import { mapCaret, renderedPrefix } from './dom';
import { EDITABLE, currentEd, startEdit, stopEdit } from './edit';
import { canRich, setRawShortcut } from './editor';
import { addImages, after, imageDone, imageFiles, imageUris, isExternalDrag, replaceImage, setAssetsLabel, wantsImage } from './image';
import {
  blocksFromMarkdown,
  duplicate,
  insertAfter,
  insertAt,
  makeBlock,
  markdownOf,
  moveBefore,
  moveBlocks,
  removeBlocks,
  selectOnly,
  selectTo,
  turnInto,
} from './ops';
import { blockEl, renderAll, root } from './render';
import * as slash from './slash';
import { pressOutside, pressText } from './selection';
import { forgetBlocks, readBlocks, writeBlocks } from './clip';
import { S, byId, cancelPendingCommit, commit, flushCommit, indexOf, post, render, selectedIds, setAttrs } from './state';
import { closeCellEdit, commitOpenCell, op as tableOp, updateTableWidths } from './table';

const app = document.getElementById('app')!;
app.appendChild(root);

/** The editor's usable width (inside #app's padding): how far a wide table block can spread. */
function measureApp(): void {
  const cs = getComputedStyle(app);
  const w = app.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  document.documentElement.style.setProperty('--app-width', `${Math.max(0, Math.floor(w))}px`);
  updateTableWidths();
}
new ResizeObserver(measureApp).observe(app);

// ---- messages -------------------------------------------------------------------------------

window.addEventListener('message', (e: MessageEvent<ToWebview>) => {
  const m = e.data;
  switch (m.type) {
    case 'init':
      S.blocks = m.blocks;
      S.attrs = m.attrs ?? {};
      applySettings(m.settings);
      if (!S.blocks.length) S.blocks.push(makeBlock('paragraph', ''));
      renderAll();
      requestAnimationFrame(() => window.scrollTo(0, m.view?.scrollTop ?? 0));
      break;
    case 'update': {
      // The document changed outside this view (undo, another editor, git…).
      cancelPendingCommit();
      const editing = S.editing;
      S.blocks = m.blocks;
      if (!S.blocks.length) S.blocks.push(makeBlock('paragraph', ''));
      for (const id of [...S.selected]) if (!byId(id)) S.selected.delete(id);
      if (editing && !byId(editing)) {
        slash.close();
        S.editing = null;
      }
      renderAll();
      const ed = currentEd();
      const b = byId(S.editing);
      if (ed && b) {
        const want = b.type === 'raw' ? b.src : blockText(b);
        if (ed.text() !== want) {
          const at = ed.caret();
          if (ed.rich && !canRich(want)) {
            // The new text can't be shown rich without changing it: the editor shows Markdown.
            S.rebuild.add(b.id);
            startEdit(b.id, at);
          } else ed.setText(want, at);
        }
      }
      break;
    }
    case 'menu':
      runMenu(m.action, m.ctx);
      break;
    case 'settings':
      applySettings(m.settings);
      break;
    case 'image':
      imageDone(m.id, m.url);
      break;
  }
});

function applySettings(s: Settings): void {
  setAssetsLabel(s.assets);
  setRawShortcut(s.rawShortcut);
  S.pageWidth = s.pageWidth;
  document.documentElement.style.setProperty('--page-width', s.pageWidth > 0 ? `${s.pageWidth}px` : '100%');
  measureApp();
}

let scrollTimer: ReturnType<typeof setTimeout> | undefined;
window.addEventListener('scroll', () => {
  if (scrollTimer) clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => post({ type: 'view', view: { scrollTop: Math.round(window.scrollY) } }), 600);
});

// ---- mouse ----------------------------------------------------------------------------------

function blockOf(t: EventTarget | null): string | null {
  return ((t as HTMLElement | null)?.closest?.('.block') as HTMLElement | null)?.dataset.id ?? null;
}

/** Opens VS Code's native context menu at an element (a click on ⋮⋮ does what a right-click does). */
function nativeMenuAt(el: HTMLElement): void {
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom, button: 2 }));
}

app.addEventListener('mousedown', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('.dg-canvas, .dg-code')) {
    // Inside a diagram: the canvas handles the mouse; other blocks stop editing / being selected.
    if (S.editing || S.selected.size) {
      stopEdit();
      S.selected.clear();
      render();
    }
    return;
  }
  // In the text being edited: the browser selects text; leaving the block selects blocks.
  if (e.button === 0 && !e.shiftKey && t.closest('textarea.editor, .editor.rich')) {
    const id = blockOf(t);
    if (id && S.editing === id) pressText(e, id);
    return;
  }
  if (t.closest('.g-btn, input, textarea, .rich, button, .img-change, .tbl, .slash-menu')) return;
  // Outside the blocks (the margins, the gutter strip): a drag selects blocks.
  const outside = t === app || t.classList.contains('page') || t.classList.contains('blocks') || t.classList.contains('gutter') || t.classList.contains('sel-slab');
  if (outside) {
    if (e.button !== 0) return;
    const y = e.clientY;
    pressOutside(e, () => {
      const last = S.blocks[S.blocks.length - 1];
      const lastEl = last && blockEl(last.id);
      if (lastEl && y < lastEl.getBoundingClientRect().bottom) {
        // A click beside the blocks: nothing selected, nothing edited (a cell, a table selection,
        // an input lose the focus as they did before the press was kept from the page).
        closeCellEdit();
        (document.activeElement as HTMLElement | null)?.blur?.();
        if (S.selected.size || S.editing) {
          S.selected.clear();
          stopEdit();
          render();
        }
        return;
      }
      // Below the last block: continue writing there.
      if (last && last.type === 'paragraph' && last.src === '') startEdit(last.id, 'end');
      else {
        const p = makeBlock('paragraph', '');
        insertAfter(last, p);
        startEdit(p.id, 'start');
      }
    });
    return;
  }
  const id = blockOf(t);
  if (!id) return;
  if (e.button !== 0) return;
  const b = byId(id)!;
  if (e.shiftKey && (S.selected.size || S.editing)) {
    e.preventDefault();
    if (S.editing) {
      S.anchor = S.editing;
      stopEdit();
    }
    selectTo(id);
    render();
    return;
  }
  if (S.editing === id) return;
  if (t.closest('a') && (e.ctrlKey || e.metaKey)) return;
  if (!EDITABLE(b.type)) {
    e.preventDefault();
    stopEdit();
    selectOnly(id);
    render();
    return;
  }
  // In the text: the browser selects; the release starts the edit with that caret or selection.
  const view = blockEl(id)?.querySelector<HTMLElement>('.view');
  if (view && view.contains(t) && !t.closest('a')) {
    pressText(e, id);
    return;
  }
  // Click → edit, with the caret where the click was.
  let caret: { md: number; plain: number } | 'end' = 'end';
  if (view && view.contains(t)) {
    const prefix = renderedPrefix(view, e.clientX, e.clientY);
    if (prefix != null) caret = { md: mapCaret(b.type === 'raw' ? b.src : blockText(b), prefix), plain: prefix.length };
  }
  e.preventDefault();
  startEdit(id, caret);
});

app.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('.dg-canvas')) return;
  const a = t.closest('a');
  if (a) {
    e.preventDefault();
    const href = a.getAttribute('href');
    if (href && (e.ctrlKey || e.metaKey)) {
      if (href.startsWith('#')) scrollToHeading(href.slice(1));
      else post({ type: 'openLink', href });
    }
    return;
  }
  const id = blockOf(t);
  if (!id) return;
  const b = byId(id)!;
  if (t.classList.contains('todo-box')) {
    b.src = setTodoChecked(b, !todoChecked(b));
    commit();
    render();
    return;
  }
  if (t.classList.contains('add')) {
    // "+": a new block below, with the "/" menu open.
    stopEdit();
    const p = makeBlock('paragraph', '/');
    insertAfter(b, p);
    startEdit(p.id, 'end');
    const ed = currentEd();
    if (ed) slash.open(ed, p.id, 0);
    return;
  }
  if (t.classList.contains('handle')) {
    stopEdit();
    if (e.shiftKey && S.anchor) selectTo(id);
    else if (!S.selected.has(id)) selectOnly(id);
    render();
    nativeMenuAt(t);
    return;
  }
  if (t.classList.contains('code-copy')) {
    post({ type: 'copy', text: blockText(b) });
  }
});

app.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (!t.classList.contains('code-lang')) return;
  const b = byId(blockOf(t));
  if (b) {
    b.src = setCodeLang(b, t.value);
    commit();
    render();
  }
});

app.addEventListener('contextmenu', (e) => {
  // Right-click on a block that isn't selected: the menu is about that block.
  const t = e.target as HTMLElement;
  if (t.closest('textarea, .rich, .tbl, .dg-canvas')) return;
  const id = blockOf(t);
  if (id && !S.selected.has(id)) {
    if (S.editing !== id) stopEdit();
    selectOnly(id);
    render();
  }
});

function scrollToHeading(slug: string): void {
  const want = decodeURIComponent(slug).toLowerCase();
  const toSlug = (s: string) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-');
  const b = S.blocks.find((x) => /^h[1-6]$/.test(x.type) && toSlug(blockText(x)) === want);
  if (b) blockEl(b.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

// ---- drag and drop --------------------------------------------------------------------------

let dragIds: string[] = [];
const indicator = document.createElement('div');
indicator.className = 'drop-indicator';

app.addEventListener('dragstart', (e) => {
  const t = e.target as HTMLElement;
  if (!t.classList?.contains('handle') || !t.closest('.gutter')) return;
  const id = blockOf(t)!;
  stopEdit();
  if (!S.selected.has(id)) selectOnly(id);
  dragIds = selectedIds();
  render();
  e.dataTransfer!.effectAllowed = 'move';
  e.dataTransfer!.setData('text/plain', markdownOf(dragIds));
  const el = blockEl(id);
  if (el) e.dataTransfer!.setDragImage(el, 10, 10);
  document.body.classList.add('block-dragging');
});

function dropTarget(y: number): { before: string | null; top: number } {
  for (const b of S.blocks) {
    const el = blockEl(b.id);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (y < r.top + r.height / 2) return { before: b.id, top: r.top };
  }
  const last = S.blocks[S.blocks.length - 1];
  const r = last ? blockEl(last.id)?.getBoundingClientRect() : undefined;
  return { before: null, top: r ? r.bottom : 0 };
}

/** An empty image block under the pointer (it takes a dropped image). */
function imageSlotAt(t: EventTarget | null) {
  const b = byId(blockOf(t));
  return wantsImage(b) ? b : undefined;
}

/** A drag that started in this page (a link, selected text): not an image from outside. */
let innerDrag = false;
document.addEventListener('dragstart', () => (innerDrag = true), true);
document.addEventListener('dragend', () => (innerDrag = false), true);

app.addEventListener('dragover', (e) => {
  if (!dragIds.length && !innerDrag && isExternalDrag(e.dataTransfer)) {
    // Files from outside: an image goes into an empty image block, or between blocks.
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
    const slot = imageSlotAt(e.target);
    document.querySelectorAll('.img-panel.drop').forEach((el) => el.classList.remove('drop'));
    if (slot) {
      blockEl(slot.id)?.querySelector('.img-panel')?.classList.add('drop');
      indicator.remove();
      return;
    }
  } else if (!dragIds.length) return;
  e.preventDefault();
  if (dragIds.length) e.dataTransfer!.dropEffect = 'move';
  const { top } = dropTarget(e.clientY);
  const page = root.getBoundingClientRect();
  indicator.style.top = `${top + window.scrollY - 2}px`;
  indicator.style.left = `${page.left + 40}px`;
  indicator.style.width = `${page.width - 40}px`;
  if (!indicator.isConnected) document.body.appendChild(indicator);
});

app.addEventListener('dragleave', (e) => {
  if (e.relatedTarget && app.contains(e.relatedTarget as Node)) return;
  indicator.remove();
  document.querySelectorAll('.img-panel.drop').forEach((el) => el.classList.remove('drop'));
});

app.addEventListener('drop', (e) => {
  if (!dragIds.length && !innerDrag && isExternalDrag(e.dataTransfer)) {
    e.preventDefault();
    indicator.remove();
    document.querySelectorAll('.img-panel.drop').forEach((el) => el.classList.remove('drop'));
    const files = imageFiles(e.dataTransfer);
    const items = files.length ? files.map((file) => ({ file })) : imageUris(e.dataTransfer).map((uri) => ({ uri }));
    const slot = imageSlotAt(e.target);
    const { before } = dropTarget(e.clientY);
    stopEdit();
    addImages(items, slot, slot ? after(slot) : before ? indexOf(before) : S.blocks.length);
    return;
  }
  if (!dragIds.length) return;
  e.preventDefault();
  const { before } = dropTarget(e.clientY);
  moveBefore(dragIds, before);
  commit();
  render();
});

app.addEventListener('dragend', () => {
  dragIds = [];
  indicator.remove();
  document.body.classList.remove('block-dragging');
});

// ---- keyboard (block selection) -------------------------------------------------------------

// Ctrl/Cmd+S: VS Code saves the document; first send what is still being typed (a cell, a block).
document.addEventListener(
  'keydown',
  (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (commitOpenCell()) commit();
      else flushCommit();
    }
  },
  true,
);

document.addEventListener('keydown', (e) => {
  if (S.editing || (e.target as HTMLElement).closest?.('textarea, input, .tbl, .dg-canvas, [contenteditable]')) return;
  const ids = selectedIds();
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    S.blocks.forEach((b) => S.selected.add(b.id));
    render();
    return;
  }
  if (!ids.length) {
    if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const b = e.key === 'ArrowUp' ? S.blocks[S.blocks.length - 1] : S.blocks[0];
      if (b) {
        e.preventDefault();
        selectOnly(b.id);
        render();
      }
    }
    return;
  }
  const first = ids[0]!;
  const last = ids[ids.length - 1]!;
  if ((e.altKey && !mod) || (mod && e.shiftKey)) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (moveBlocks(ids, e.key === 'ArrowUp' ? -1 : 1)) {
        commit();
        render();
        blockEl(first)?.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
  }
  switch (e.key) {
    case 'ArrowUp':
    case 'ArrowDown': {
      e.preventDefault();
      const i = indexOf(e.key === 'ArrowUp' ? first : last) + (e.key === 'ArrowUp' ? -1 : 1);
      const b = S.blocks[Math.max(0, Math.min(S.blocks.length - 1, i))]!;
      if (e.shiftKey) selectTo(b.id);
      else selectOnly(b.id);
      render();
      blockEl(b.id)?.scrollIntoView({ block: 'nearest' });
      return;
    }
    case 'Enter':
      e.preventDefault();
      if (ids.length === 1) startEdit(first, 'end');
      return;
    case 'Backspace':
    case 'Delete': {
      e.preventDefault();
      const prev = S.blocks[indexOf(first) - 1];
      removeBlocks(ids);
      if (!S.blocks.length) S.blocks.push(makeBlock('paragraph', ''));
      commit();
      selectOnly(prev?.id ?? S.blocks[0]!.id);
      render();
      return;
    }
    case 'Escape':
      S.selected.clear();
      render();
      return;
  }
  if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    const copies = duplicate(ids);
    S.selected = new Set(copies);
    render();
  }
});

document.addEventListener('copy', (e) => {
  if (S.editing || !S.selected.size || (e.target as HTMLElement).closest?.('textarea, input, .tbl, .dg-canvas, [contenteditable]')) return;
  e.preventDefault();
  writeBlocks(e.clipboardData, selectedIds());
});

/** The last cut took the first blocks: a paste with nothing selected puts them back at the top. */
let cutAtTop = false;
// Any copy or cut (text too) first forgets the last one; a block copy then records itself.
for (const kind of ['copy', 'cut'] as const)
  document.addEventListener(
    kind,
    () => {
      cutAtTop = false;
      forgetBlocks();
    },
    true,
  );

document.addEventListener('cut', (e) => {
  if (S.editing || !S.selected.size || (e.target as HTMLElement).closest?.('textarea, input, .tbl, .dg-canvas, [contenteditable]')) return;
  e.preventDefault();
  const ids = selectedIds();
  writeBlocks(e.clipboardData, ids);
  const at = indexOf(ids[0]!);
  removeBlocks(ids);
  if (!S.blocks.length) S.blocks.push(makeBlock('paragraph', ''));
  commit();
  // The block before the cut stays selected: Ctrl+V puts the blocks back where they were.
  const prev = S.blocks[at - 1];
  if (prev) selectOnly(prev.id);
  else S.anchor = null;
  cutAtTop = !prev;
  render();
});

document.addEventListener('paste', (e) => {
  if (S.editing || (e.target as HTMLElement).closest?.('textarea, input, .tbl, .dg-canvas, [contenteditable]')) return;
  const copied = readBlocks(e.clipboardData);
  if (copied) {
    // Blocks copied in MD Blocks: below the selection; with none, where the first blocks were
    // cut, else at the end.
    e.preventDefault();
    const ids = selectedIds();
    const ref = byId(ids[ids.length - 1]);
    if (ref) insertAfter(ref, ...copied.blocks);
    else insertAt(cutAtTop ? 0 : S.blocks.length, ...copied.blocks);
    cutAtTop = false;
    copied.apply();
    commit();
    S.selected = new Set(copied.blocks.map((b) => b.id));
    S.anchor = copied.blocks[0]!.id;
    render();
    blockEl(copied.blocks[0]!.id)?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (!S.selected.size) return;
  const files = imageFiles(e.clipboardData);
  const text = e.clipboardData?.getData('text/plain');
  const ids = selectedIds();
  const last = byId(ids[ids.length - 1]);
  const slot = ids.length === 1 && wantsImage(last) ? last : undefined;
  if (files.length && (slot || !text)) {
    // Images: into the selected empty image block, or new image blocks below the selection
    // (text wins when the clipboard has both, as from Word or Excel).
    e.preventDefault();
    addImages(files.map((file) => ({ file })), slot, after(last));
    return;
  }
  if (!text) return;
  e.preventDefault();
  const blocks = blocksFromMarkdown(text);
  insertAfter(last, ...blocks);
  commit();
  S.selected = new Set(blocks.map((b) => b.id));
  render();
});

// ---- native menu commands -------------------------------------------------------------------

function runMenu(action: string, c: MenuContext): void {
  const [group, name = ''] = action.split('.');
  const target = c.blockId;
  const ids = target && S.selected.has(target) ? selectedIds() : target ? [target] : selectedIds();
  if (!ids.length) return;
  switch (group) {
    case 'turn':
      stopEdit();
      turnInto(ids, name as BlockType);
      return;
    case 'color':
      for (const id of ids) {
        const rest = { ...(S.attrs[id] ?? {}) };
        delete rest.color;
        setAttrs(id, name === 'default' ? rest : { ...rest, color: name });
      }
      render();
      return;
    case 'align':
      return tableOp(ids[0]!, 'align', c, name);
    case 'table':
      return tableOp(ids[0]!, name, c);
    case 'image':
      if (name === 'replace') replaceImage(ids[0]!);
      else if (name === 'assetsFolder') post({ type: 'assetsFolder' });
      return;
    case 'block':
      switch (name) {
        case 'insertBelow': {
          stopEdit();
          const p = makeBlock('paragraph', '');
          insertAfter(byId(ids[ids.length - 1]), p);
          startEdit(p.id, 'start');
          return;
        }
        case 'duplicate':
          S.selected = new Set(duplicate(ids));
          render();
          return;
        case 'copyMarkdown':
          post({ type: 'copy', text: markdownOf(ids) });
          return;
        case 'moveUp':
        case 'moveDown':
          if (moveBlocks(ids, name === 'moveUp' ? -1 : 1)) {
            commit();
            render();
          }
          return;
        case 'delete':
          if (S.editing && ids.includes(S.editing)) S.editing = null;
          removeBlocks(ids);
          if (!S.blocks.length) S.blocks.push(makeBlock('paragraph', ''));
          commit();
          render();
          return;
      }
  }
}

post({ type: 'ready' });

// For debugging in devtools / tests.
(window as unknown as { __mdb: typeof S }).__mdb = S;
