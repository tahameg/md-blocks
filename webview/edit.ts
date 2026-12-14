/** Editing a block's text: the textarea, Notion-like keys, Markdown shortcuts. */
import { Block, BlockType, LIST, TEXTUAL } from '../src/shared/blocks';
import { NewBlockOptions, blockText, listNumber, newBlockSrc, setBlockText, setTodoChecked, todoChecked } from '../src/shared/codec';
import { autosize, ctx, onFirstLine, onLastLine } from './dom';
import { blocksFromMarkdown, insertAfter, insertAt, makeBlock, moveBlocks, removeBlocks, selectOnly } from './ops';
import { S, byId, commit, flushCommit, indexOf, nextOf, prevOf, render, typeChanged } from './state';
import { addImages, imageFiles } from './image';
import * as slash from './slash';
import { closeCellEdit, startCellEdit } from './table';

export const EDITABLE = (t: BlockType) => TEXTUAL.has(t) || t === 'code' || t === 'raw';

let pendingCaret: number | 'start' | 'end' | null = null;

/** Start editing a block's text (caret: offset in the edit text, or start / end). */
export function startEdit(id: string, caret: number | 'start' | 'end' = 'end'): void {
  const b = byId(id);
  if (!b) return;
  if (!EDITABLE(b.type)) {
    stopEdit();
    selectOnly(id);
    render();
    return;
  }
  if (S.editing && S.editing !== id) flushCommit();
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
  render();
}

export function editorEl(): HTMLTextAreaElement | null {
  return document.querySelector<HTMLTextAreaElement>(`.block[data-id="${S.editing}"] textarea.editor`);
}

/** After a render: focus the editor and put the caret where it was asked for. */
export function focusEditor(): void {
  const ta = editorEl();
  if (!ta) return;
  if (document.activeElement !== ta) ta.focus({ preventScroll: true });
  autosize(ta);
  if (pendingCaret !== null) {
    const b = byId(S.editing);
    const want = b ? (b.type === 'raw' ? b.src : blockText(b)) : ta.value;
    if (ta.value !== want) ta.value = want;
    autosize(ta);
    const p = pendingCaret === 'start' ? 0 : pendingCaret === 'end' ? ta.value.length : Math.min(pendingCaret, ta.value.length);
    ta.setSelectionRange(p, p);
    pendingCaret = null;
    const r = ta.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) ta.scrollIntoView({ block: 'nearest' });
  }
}

export function buildEditor(b: Block, placeholder: string): HTMLTextAreaElement {
  const ta = document.createElement('textarea');
  ta.className = 'editor';
  ta.value = b.type === 'raw' ? b.src : blockText(b);
  ta.rows = 1;
  ta.placeholder = placeholder;
  ta.spellcheck = b.type !== 'code' && b.type !== 'raw';
  ctx(ta, { webviewSection: 'text' });
  ta.addEventListener('input', () => onInput(b.id, ta));
  ta.addEventListener('keydown', (e) => onKey(e, b.id, ta));
  ta.addEventListener('paste', (e) => onPaste(e, b.id, ta));
  ta.addEventListener('blur', () => {
    setTimeout(() => {
      if (S.editing === b.id && document.activeElement !== editorEl() && !slash.isOpen()) stopEdit();
    }, 0);
  });
  return ta;
}

function setText(b: Block, text: string): void {
  b.src = b.type === 'raw' ? text : setBlockText(b, text);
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

function onInput(id: string, ta: HTMLTextAreaElement): void {
  const b = byId(id);
  if (!b) return;
  if (b.type === 'paragraph' && shortcut(b, ta)) return;
  setText(b, ta.value);
  autosize(ta);
  commit(true);
  slash.onInput(ta, b);
}

/** Markdown typed at the start of a paragraph turns it into that block ("# " → heading). */
function shortcut(b: Block, ta: HTMLTextAreaElement): boolean {
  const caret = ta.selectionStart;
  const before = ta.value.slice(0, caret);
  if (ta.value === '---') {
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
    const rest = ta.value.slice(caret);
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

function onKey(e: KeyboardEvent, id: string, ta: HTMLTextAreaElement): void {
  if (slash.isOpen() && slash.handleKey(e)) return;
  const b = byId(id);
  if (!b) return;
  const pos = ta.selectionStart;
  const end = ta.selectionEnd;
  const val = ta.value;
  const mod = e.ctrlKey || e.metaKey;
  const textual = TEXTUAL.has(b.type);

  if ((e.altKey && !mod && !e.shiftKey) || (mod && e.shiftKey)) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (moveBlocks([id], e.key === 'ArrowUp' ? -1 : 1)) {
        commit();
        S.editing = null;
        startEdit(id, pos);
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
      split(b, val, pos, end);
      return;
    case 'Backspace':
      if (pos === 0 && end === 0 && backspaceAtStart(b, val)) e.preventDefault();
      return;
    case 'Delete':
      if (pos === val.length && end === pos && textual) {
        const n = nextOf(b);
        if (n && TEXTUAL.has(n.type)) {
          e.preventDefault();
          setText(b, val + blockText(n));
          removeBlocks([n.id]);
          commit();
          S.editing = null;
          startEdit(b.id, pos);
        }
      }
      return;
    case 'ArrowUp':
      if (!e.shiftKey && onFirstLine(ta)) {
        e.preventDefault();
        leave(b, -1);
      }
      return;
    case 'ArrowDown':
      if (!e.shiftKey && onLastLine(ta)) {
        e.preventDefault();
        leave(b, 1);
      }
      return;
    case 'ArrowLeft':
      if (!e.shiftKey && pos === 0 && end === 0 && prevOf(b)) {
        e.preventDefault();
        leave(b, -1);
      }
      return;
    case 'ArrowRight':
      if (!e.shiftKey && pos === val.length && end === pos && nextOf(b)) {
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
      if (!textual) {
        ta.setRangeText('  ', pos, end, 'end');
        ta.dispatchEvent(new Event('input'));
      }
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

function split(b: Block, val: string, pos: number, end: number): void {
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
  if (pos === 0 && end === 0 && val !== '') {
    // Enter at the start pushes the block down (an empty one appears above).
    insertAt(indexOf(b.id), makeBlock(nextType, newBlockSrc(nextType, '', { like: b, number: listNumber(b) })));
    commit();
    S.editing = null;
    startEdit(b.id, 'start');
    return;
  }
  setText(b, val.slice(0, pos));
  const nb = makeBlock(nextType, newBlockSrc(nextType, val.slice(end), { like: b, number: listNumber(b) + 1 }));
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
    setText(prev, pt + val);
    removeBlocks([b.id]);
    commit();
    startEdit(prev.id, pt.length);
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
function onPaste(e: ClipboardEvent, id: string, ta: HTMLTextAreaElement): void {
  const text = e.clipboardData?.getData('text/plain') ?? '';
  const b = byId(id);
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
  if (!b || !TEXTUAL.has(b.type) || !text.includes('\n')) return;
  const blocks = blocksFromMarkdown(text);
  if (blocks.length < 2) return;
  e.preventDefault();
  const before = ta.value.slice(0, ta.selectionStart);
  const after = ta.value.slice(ta.selectionEnd);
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
