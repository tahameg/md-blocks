/** Editing a block's text: the textarea, Notion-like keys, Markdown shortcuts. */
import { Block, BlockType, LIST, TEXTUAL } from '../src/shared/blocks';
import { NewBlockOptions, blockText, listNumber, newBlockSrc, setBlockText, setTodoChecked, todoChecked } from '../src/shared/codec';
import { ctx } from './dom';
import { Caret, Ed, canRich, createEditor, edOf, formatKey, joinText, plainLength, rawShortcut, register } from './editor';
import { matchesShortcut } from '../src/shared/shortcut';
import { blocksFromMarkdown, insertAfter, insertAt, makeBlock, moveBlocks, removeBlocks, selectOnly } from './ops';
import { S, byId, commit, flushCommit, indexOf, nextOf, prevOf, render, typeChanged } from './state';
import { addImages, imageFiles } from './image';
import { readBlocks } from './clip';
import * as slash from './slash';
import { closeCellEdit, startCellEdit } from './table';

export const EDITABLE = (t: BlockType) => TEXTUAL.has(t) || t === 'code' || t === 'raw';

let pendingCaret: Caret | null = null;

/** Start editing a block's text (caret: offset in the edit text, { md, plain }, or start / end). */
export function startEdit(id: string, caret: Caret = 'end'): void {
  const b = byId(id);
  if (!b) return;
  if (!EDITABLE(b.type)) {
    stopEdit();
    selectOnly(id);
    render();
    return;
  }
  if (S.editing && S.editing !== id) flushCommit();
  // Every edit starts as rich text: raw mode belongs to the block it was turned on in.
  if (S.rawEdit !== id) S.rawEdit = null;
  if (S.editing !== id) started = null;
  closeCellEdit();
  S.selected.clear();
  S.editing = id;
  pendingCaret = caret;
  render();
}

export function stopEdit(): void {
  if (!S.editing) return;
  slash.close();
  flushCommit();
  S.editing = null;
  S.rawEdit = null;
  render();
}

export function editorEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.block[data-id="${S.editing}"] .editor`);
}

/** The editor of the block being edited. */
export function currentEd(): Ed | null {
  return edOf(editorEl());
}

const editText = (b: Block) => (b.type === 'raw' ? b.src : blockText(b));

/** After a render: focus the editor and put the caret where it was asked for. */
export function focusEditor(): void {
  const ed = currentEd();
  if (!ed) return;
  ed.focus();
  ed.refresh();
  const b = byId(S.editing);
  if (pendingCaret !== null) {
    const want = b ? editText(b) : ed.text();
    if (ed.text() !== want) ed.setText(want);
    ed.setCaret(pendingCaret);
    pendingCaret = null;
    // Only the caret is brought into view (a click on a half-shown block leaves the page where it is).
    const c = ed.rectAt(ed.caret().plain);
    const margin = 8;
    if (c.top < margin) scrollBy(0, c.top - margin);
    else if (c.top + c.height > innerHeight - margin) scrollBy(0, c.top + c.height - innerHeight + margin);
  }
}

export function buildEditor(b: Block, placeholder: string): HTMLElement {
  const text = editText(b);
  const textual = TEXTUAL.has(b.type);
  const raw = S.rawEdit === b.id;
  const rich = textual && !raw && canRich(text);
  const mode = !textual ? undefined : rich ? 'rich' : raw ? 'raw' : 'forced';
  const ed = register(createEditor(text, { cls: 'editor', rich, mode, placeholder, spellcheck: b.type !== 'code' && b.type !== 'raw' }));
  const el = ed.el;
  ctx(el, { webviewSection: 'text' });
  el.addEventListener('input', () => onInput(b.id, ed));
  el.addEventListener('keydown', (e) => onKey(e, b.id, ed));
  el.addEventListener('paste', (e) => onPaste(e, b.id, ed));
  el.addEventListener('blur', () => {
    setTimeout(() => {
      if (S.editing === b.id && document.activeElement !== editorEl() && !slash.isOpen()) stopEdit();
    }, 0);
  });
  return el;
}

/** The raw-mode key: the block's editor switches between rich text and Markdown. */
function toggleRaw(id: string, ed: Ed): void {
  pendingCaret = ed.caret();
  S.rawEdit = S.rawEdit === id ? null : id;
  // Coming back to rich text that can't be shown rich: it stays Markdown (the hint says why).
  render();
}

/** The edited block's source and text when its edit started: typing back to that text gives the source back. */
let started: { id: string; type: string; src: string; text: string } | null = null;

function setText(b: Block, text: string): void {
  if (started?.id !== b.id || started.type !== b.type) started = { id: b.id, type: b.type, src: b.src, text: editText(b) };
  b.src = text === started.text ? started.src : b.type === 'raw' ? text : setBlockText(b, text);
}

const SHORTCUTS: [RegExp, BlockType][] = [
  [/^# $/, 'h1'],
  [/^## $/, 'h2'],
  [/^### $/, 'h3'],
  [/^[-*+] $/, 'bullet'],
  [/^1[.)] $/, 'numbered'],
  [/^\[ ?\] $/, 'todo'],
  [/^> $/, 'quote'],
  [/^```$/, 'code'],
];

function onInput(id: string, ed: Ed): void {
  const b = byId(id);
  if (!b) return;
  if (b.type === 'paragraph' && shortcut(b, ed)) return;
  setText(b, ed.text());
  ed.refresh();
  commit(true);
  slash.onInput(ed, b);
}

/** Markdown typed at the start of a paragraph turns it into that block ("# " → heading). */
function shortcut(b: Block, ed: Ed): boolean {
  const before = ed.plainBefore();
  if (ed.text() === '---') {
    b.type = 'divider';
    b.src = '---';
    typeChanged(b);
    const p = makeBlock('paragraph', '');
    insertAfter(b, p);
    commit();
    startEdit(p.id, 'start');
    return true;
  }
  for (const [re, type] of SHORTCUTS) {
    if (!re.test(before)) continue;
    const rest = ed.split()[1];
    b.type = type;
    b.src = newBlockSrc(type, rest);
    typeChanged(b);
    commit();
    S.editing = null;
    startEdit(b.id, 'start');
    return true;
  }
  return false;
}

function onKey(e: KeyboardEvent, id: string, ed: Ed): void {
  const b = byId(id);
  if (!b) return;
  const mod = e.ctrlKey || e.metaKey;
  const textual = TEXTUAL.has(b.type);
  if (textual && matchesShortcut(rawShortcut(), e)) {
    e.preventDefault();
    e.stopPropagation();
    slash.close();
    return toggleRaw(id, ed);
  }
  if (ed.rich && formatKey(e)) return;
  if (slash.isOpen() && slash.handleKey(e)) return;

  if ((e.altKey && !mod && !e.shiftKey) || (mod && e.shiftKey)) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const at = ed.caret();
      if (moveBlocks([id], e.key === 'ArrowUp' ? -1 : 1)) {
        commit();
        S.editing = null;
        startEdit(id, at);
      }
      return;
    }
  }

  switch (e.key) {
    case 'Enter':
      if (e.shiftKey) return;
      if (!textual) {
        if (mod) {
          e.preventDefault();
          leave(b, 1);
        }
        return;
      }
      e.preventDefault();
      if (mod && b.type === 'todo') {
        b.src = setTodoChecked(b, !todoChecked(b));
        commit();
        render();
        return;
      }
      split(b, ed);
      return;
    case 'Backspace':
      if (ed.atStart() && backspaceAtStart(b, ed.text())) e.preventDefault();
      return;
    case 'Delete':
      if (ed.atEnd() && textual) {
        const n = nextOf(b);
        if (n && TEXTUAL.has(n.type)) {
          e.preventDefault();
          const val = ed.text();
          setText(b, joinText(val, blockText(n)));
          removeBlocks([n.id]);
          commit();
          S.editing = null;
          startEdit(b.id, { md: val.length, plain: plainLength(val) });
        }
      }
      return;
    case 'ArrowUp':
      if (!e.shiftKey && ed.firstLine()) {
        e.preventDefault();
        leave(b, -1);
      }
      return;
    case 'ArrowDown':
      if (!e.shiftKey && ed.lastLine()) {
        e.preventDefault();
        leave(b, 1);
      }
      return;
    case 'ArrowLeft':
      if (!e.shiftKey && ed.atStart() && prevOf(b)) {
        e.preventDefault();
        leave(b, -1);
      }
      return;
    case 'ArrowRight':
      if (!e.shiftKey && ed.atEnd() && nextOf(b)) {
        e.preventDefault();
        leave(b, 1, 'start');
      }
      return;
    case 'Escape':
      e.preventDefault();
      stopEdit();
      selectOnly(id);
      render();
      return;
    case 'Tab':
      e.preventDefault();
      if (!textual) ed.insertText('  ');
      return;
  }
}

/** Go to the previous / next block (editing it, or selecting it if it has no text). */
function leave(b: Block, dir: -1 | 1, caret?: 'start' | 'end'): void {
  const target = dir < 0 ? prevOf(b) : nextOf(b);
  if (!target) {
    if (dir > 0 && b.type !== 'paragraph') {
      const p = makeBlock('paragraph', '');
      insertAfter(b, p);
      startEdit(p.id, 'start');
    }
    return;
  }
  if (EDITABLE(target.type)) startEdit(target.id, caret ?? (dir < 0 ? 'end' : 'start'));
  else if (target.type === 'table') {
    stopEdit();
    startCellEdit(target.id, dir < 0 ? 'last' : 'first');
  } else {
    stopEdit();
    selectOnly(target.id);
    render();
  }
}

function split(b: Block, ed: Ed): void {
  const val = ed.text();
  if (LIST.has(b.type) && val === '') {
    b.type = 'paragraph';
    b.src = '';
    typeChanged(b);
    commit();
    S.editing = null;
    startEdit(b.id, 'start');
    return;
  }
  const nextType: BlockType = LIST.has(b.type) ? b.type : 'paragraph';
  if (ed.atStart() && val !== '') {
    // Enter at the start pushes the block down (an empty one appears above).
    insertAt(indexOf(b.id), makeBlock(nextType, newBlockSrc(nextType, '', { like: b, number: listNumber(b) })));
    commit();
    S.editing = null;
    startEdit(b.id, 'start');
    return;
  }
  const [before, after] = ed.split();
  setText(b, before);
  const nb = makeBlock(nextType, newBlockSrc(nextType, after, { like: b, number: listNumber(b) + 1 }));
  insertAfter(b, nb);
  commit();
  startEdit(nb.id, 'start');
}

function backspaceAtStart(b: Block, val: string): boolean {
  if (b.type !== 'paragraph' && TEXTUAL.has(b.type)) {
    b.src = newBlockSrc('paragraph', val);
    b.type = 'paragraph';
    typeChanged(b);
    commit();
    S.editing = null;
    startEdit(b.id, 'start');
    return true;
  }
  if ((b.type === 'code' || b.type === 'raw') && val === '') {
    b.type = 'paragraph';
    b.src = '';
    typeChanged(b);
    commit();
    S.editing = null;
    startEdit(b.id, 'start');
    return true;
  }
  if (b.type !== 'paragraph') return false;
  const prev = prevOf(b);
  if (!prev) return false;
  if (TEXTUAL.has(prev.type)) {
    const pt = blockText(prev);
    setText(prev, joinText(pt, val));
    removeBlocks([b.id]);
    commit();
    startEdit(prev.id, { md: pt.length, plain: plainLength(pt) });
    return true;
  }
  if (val === '') {
    removeBlocks([b.id]);
    commit();
    if (EDITABLE(prev.type)) startEdit(prev.id, 'end');
    else {
      S.editing = null;
      selectOnly(prev.id);
      render();
    }
    return true;
  }
  S.editing = null;
  selectOnly(prev.id);
  render();
  return true;
}

/** Pasting several blocks of Markdown makes several blocks. */
function onPaste(e: ClipboardEvent, id: string, ed: Ed): void {
  const text = e.clipboardData?.getData('text/plain') ?? '';
  const b = byId(id);
  // Blocks copied in MD Blocks come as blocks (in code and raw blocks: as their Markdown).
  const copied = b && TEXTUAL.has(b.type) ? readBlocks(e.clipboardData) : null;
  if (b && copied) {
    e.preventDefault();
    const empty = b.type === 'paragraph' && ed.text().trim() === '';
    // An empty paragraph is replaced; a caret at the start of a text puts them above it, else below.
    const at = indexOf(b.id) + (!empty && ed.atStart() ? 0 : 1);
    setText(b, ed.text());
    stopEdit();
    insertAt(at, ...copied.blocks);
    if (empty) removeBlocks([b.id]);
    copied.apply();
    commit();
    S.selected = new Set(copied.blocks.map((x) => x.id));
    S.anchor = copied.blocks[0]!.id;
    render();
    return;
  }
  // An image (and no text): it goes in an image block below (or replaces an empty paragraph).
  const files = text ? [] : imageFiles(e.clipboardData);
  if (b && files.length && b.type !== 'code' && b.type !== 'raw') {
    e.preventDefault();
    stopEdit();
    const empty = b.type === 'paragraph' && b.src.trim() === '';
    const at = indexOf(b.id) + (empty ? 0 : 1);
    if (empty) removeBlocks([b.id]);
    addImages(files.map((file) => ({ file })), undefined, at);
    return;
  }
  const plain = () => {
    // Rich text takes pasted content as plain text.
    if (!ed.rich) return;
    e.preventDefault();
    ed.insertText(text);
  };
  if (!b || !TEXTUAL.has(b.type) || !text.includes('\n')) return plain();
  const blocks = blocksFromMarkdown(text);
  if (blocks.length < 2) return plain();
  e.preventDefault();
  const [before, after] = ed.split();
  if (before === '' && after === '' && b.type === 'paragraph') {
    insertAfter(b, ...blocks);
    removeBlocks([b.id]);
  } else {
    setText(b, before);
    if (after) blocks.push(makeBlock('paragraph', after));
    insertAfter(b, ...blocks);
  }
  commit();
  const last = blocks[blocks.length - 1]!;
  if (EDITABLE(last.type)) startEdit(last.id, 'end');
  else {
    stopEdit();
    selectOnly(last.id);
    render();
  }
}

/** The slash menu chose a block type. `text` = the block's text without the "/query". */
export function applySlash(id: string, type: BlockType, text: string, opts: NewBlockOptions = {}): void {
  const b = byId(id);
  if (!b) return;
  let target = b;
  if (text.trim() === '') {
    b.type = type;
    b.src = newBlockSrc(type, '', opts);
    typeChanged(b);
  } else {
    setText(b, text);
    target = makeBlock(type, newBlockSrc(type, '', opts));
    insertAfter(b, target);
  }
  commit();
  S.editing = null;
  if (type === 'image' || type === 'diagram') {
    // The block shows its "add an image" panel; selected, so Ctrl+V or a drop fills it.
    selectOnly(target.id);
    render();
  } else if (type === 'table') {
    render();
    startCellEdit(target.id, 'first');
  } else if (type === 'divider') {
    let n = nextOf(target);
    if (!n || n.type !== 'paragraph') {
      n = makeBlock('paragraph', '');
      insertAfter(target, n);
      commit();
    }
    startEdit(n.id, 'start');
  } else startEdit(target.id, 'start');
}
