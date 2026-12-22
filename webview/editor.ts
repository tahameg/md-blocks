/**
 * The text editors behind blocks and table cells, one interface for both modes:
 *  - rich: a contenteditable showing bold, italic, links… (the Markdown model of src/shared/inline.ts),
 *    a toolbar over a selection;
 *  - raw: a textarea with the Markdown as it is written.
 * Offsets in the interface: `md` = in the edit text (Markdown), `plain` = in what the reader sees.
 */
import { Format, Inline, MarkKind, formatActive, normalizeInline, parseInline, plainInline, richEditable, serializeInline, toggleFormat } from '../src/shared/inline';
import { DEFAULT_RAW_SHORTCUT, Shortcut, formatShortcut, parseShortcut } from '../src/shared/shortcut';
import { autosize, caretRect, h, onFirstLine, onLastLine } from './dom';

/** Where the caret goes: an offset in the edit text, start / end, or { md, plain } (with `to`: a selection to there). */
export type Caret = number | 'start' | 'end' | { md: number; plain: number; to?: { md: number; plain: number } };

export interface Rect {
  top: number;
  left: number;
  height: number;
}

export interface Ed {
  readonly el: HTMLElement;
  readonly rich: boolean;
  /** The edit text (Markdown). */
  text(): string;
  setText(text: string, caret?: Caret): void;
  /** Edit text before the selection and after it (a split keeps both halves valid Markdown). */
  split(): [string, string];
  caret(): { md: number; plain: number };
  setCaret(c: Caret): void;
  atStart(): boolean;
  atEnd(): boolean;
  firstLine(): boolean;
  lastLine(): boolean;
  /** What the reader sees before the caret (Markdown shortcuts, the "/" menu). */
  plainBefore(): string;
  /** Viewport position of the caret at a `plain` offset. */
  rectAt(plain: number): Rect;
  /** Removes the shown text between two `plain` offsets. */
  removePlain(from: number, to: number): void;
  insertText(text: string): void;
  focus(): void;
  /** After a change: textarea height, placeholder. */
  refresh(): void;
}

// ---- settings: the raw-mode key --------------------------------------------------------------

let rawKey: Shortcut = parseShortcut(DEFAULT_RAW_SHORTCUT)!;

export function setRawShortcut(text: string | undefined): void {
  rawKey = parseShortcut(text ?? '') ?? parseShortcut(DEFAULT_RAW_SHORTCUT)!;
}

export function rawShortcut(): Shortcut {
  return rawKey;
}

/** Length of what the reader sees of a Markdown text. */
export function plainLength(text: string): number {
  return plainInline(parseInline(text)).length;
}

/** Two texts joined (Backspace / Delete at a block's edge): `**a**` + `**b**` = `**ab**`. */
export function joinText(a: string, b: string): string {
  if (!richEditable(a) || !richEditable(b)) return a + b;
  return serializeInline([...parseInline(a), ...parseInline(b)]);
}

/** Whether a text is shown rich (false: the textarea, because rich editing would change it). */
export function canRich(text: string): boolean {
  return richEditable(text);
}

// ---- raw: the textarea ------------------------------------------------------------------------

class RawEd implements Ed {
  readonly rich = false;
  constructor(readonly el: HTMLTextAreaElement) {}
  text(): string {
    return this.el.value;
  }
  setText(text: string, caret?: Caret): void {
    this.el.value = text;
    this.refresh();
    if (caret !== undefined) this.setCaret(caret);
  }
  split(): [string, string] {
    return [this.el.value.slice(0, this.el.selectionStart), this.el.value.slice(this.el.selectionEnd)];
  }
  caret(): { md: number; plain: number } {
    return { md: this.el.selectionStart, plain: this.el.selectionStart };
  }
  setCaret(c: Caret): void {
    const len = this.el.value.length;
    const p = c === 'start' ? 0 : c === 'end' ? len : Math.min(typeof c === 'number' ? c : c.md, len);
    const to = typeof c === 'object' && c.to ? Math.min(c.to.md, len) : p;
    this.el.setSelectionRange(Math.min(p, to), Math.max(p, to), to < p ? 'backward' : 'forward');
  }
  atStart(): boolean {
    return this.el.selectionStart === 0 && this.el.selectionEnd === 0;
  }
  atEnd(): boolean {
    const len = this.el.value.length;
    return this.el.selectionStart === len && this.el.selectionEnd === len;
  }
  firstLine(): boolean {
    return onFirstLine(this.el);
  }
  lastLine(): boolean {
    return onLastLine(this.el);
  }
  plainBefore(): string {
    return this.el.value.slice(0, this.el.selectionStart);
  }
  rectAt(plain: number): Rect {
    return caretRect(this.el, plain);
  }
  removePlain(from: number, to: number): void {
    this.el.setRangeText('', from, to, 'start');
  }
  insertText(text: string): void {
    this.el.setRangeText(text, this.el.selectionStart, this.el.selectionEnd, 'end');
    this.el.dispatchEvent(new Event('input'));
  }
  focus(): void {
    if (document.activeElement !== this.el) this.el.focus({ preventScroll: true });
  }
  refresh(): void {
    autosize(this.el);
  }
}

// ---- rich: the contenteditable ----------------------------------------------------------------

const TAG_KIND: Record<string, MarkKind> = { STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', S: 's', DEL: 's', STRIKE: 's' };
const KIND_TAG: Record<MarkKind, string> = { strong: 'strong', em: 'em', s: 's' };

function toDom(nodes: Inline[], parent: Node): void {
  for (const n of nodes) {
    switch (n.t) {
      case 'text':
        parent.appendChild(document.createTextNode(n.v));
        break;
      case 'br':
        parent.appendChild(document.createElement('br'));
        break;
      case 'mark': {
        const el = document.createElement(KIND_TAG[n.k]);
        if (n.m) el.dataset.m = n.m;
        toDom(n.c, el);
        parent.appendChild(el);
        break;
      }
      case 'code': {
        const el = h('code');
        if (n.m) el.dataset.m = n.m;
        el.textContent = n.v;
        parent.appendChild(el);
        break;
      }
      case 'link': {
        // No href: a click in the editor never navigates.
        const el = h('a');
        el.dataset.href = n.href;
        if (n.title) el.dataset.title = n.title;
        if (n.m) el.dataset.m = n.m;
        el.title = n.href;
        toDom(n.c, el);
        parent.appendChild(el);
        break;
      }
      case 'image': {
        const el = h('img', '', { src: n.src, alt: n.alt });
        el.dataset.src = n.src;
        el.dataset.alt = n.alt;
        if (n.title) el.dataset.title = n.title;
        parent.appendChild(el);
        break;
      }
      case 'raw': {
        // Kept as written; an escape or entity looks like text, inline HTML like code.
        const html = n.src.startsWith('<');
        const el = h('span', html ? 'md-raw md-html' : 'md-raw', { contenteditable: 'false' });
        el.dataset.raw = n.src;
        el.dataset.v = n.v;
        el.textContent = n.v === '\n' ? '↵' : n.v;
        parent.appendChild(el);
        break;
      }
    }
  }
}

/** The editor's content; a break at the end needs a second one to show its empty line (read back as one). */
function fill(el: HTMLElement, nodes: Inline[]): void {
  toDom(nodes, el);
  if (nodes[nodes.length - 1]?.t === 'br') el.appendChild(document.createElement('br'));
}

function fromDom(parent: Node): Inline[] {
  const out: Inline[] = [];
  parent.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      // Shift+Enter in a pre-wrap editor types "\n" (and a second one at the end to show the line).
      (node as Text).data
        .replace(/​/g, '')
        .split('\n')
        .forEach((v, i) => {
          if (i) out.push({ t: 'br' });
          out.push({ t: 'text', v });
        });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.raw !== undefined) {
      out.push({ t: 'raw', src: el.dataset.raw, v: el.dataset.v ?? '' });
      return;
    }
    const kind = TAG_KIND[el.tagName];
    if (kind) out.push({ t: 'mark', k: kind, m: el.dataset.m ?? '', c: fromDom(el) });
    else if (el.tagName === 'BR') out.push({ t: 'br' });
    else if (el.tagName === 'CODE') out.push({ t: 'code', m: el.dataset.m ?? '', v: el.textContent ?? '' });
    else if (el.tagName === 'A')
      out.push({ t: 'link', href: el.dataset.href ?? el.getAttribute('href') ?? '', title: el.dataset.title ?? '', m: el.dataset.m ?? '', c: fromDom(el) });
    else if (el.tagName === 'IMG')
      out.push({ t: 'image', src: el.dataset.src ?? el.getAttribute('src') ?? '', alt: el.dataset.alt ?? el.getAttribute('alt') ?? '', title: el.dataset.title ?? '' });
    else if (el.tagName === 'DIV' || el.tagName === 'P') {
      if (out.length) out.push({ t: 'br' });
      out.push(...fromDom(el));
    } else out.push(...fromDom(el));
  });
  return out;
}

/** The model of a piece of the editor (a trailing line break is the browser's placeholder). */
function modelOf(parent: Node): Inline[] {
  const m = fromDom(parent);
  while (m.length && m[m.length - 1]!.t === 'text' && !(m[m.length - 1] as { v: string }).v) m.pop();
  if (m[m.length - 1]?.t === 'br') m.pop();
  return normalizeInline(m);
}

/** Length of what a node shows (text, line breaks, kept-as-written pieces). */
function plainLen(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.length;
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return 0;
  const el = node as HTMLElement;
  if (el.nodeType === Node.ELEMENT_NODE) {
    if (el.tagName === 'BR') return 1;
    if (el.dataset.raw !== undefined) return (el.dataset.v ?? '').length;
  }
  let n = 0;
  node.childNodes.forEach((c) => (n += plainLen(c)));
  return n;
}

class RichEd implements Ed {
  readonly rich = true;
  constructor(readonly el: HTMLElement) {}

  text(): string {
    return serializeInline(modelOf(this.el));
  }
  setText(text: string, caret?: Caret): void {
    this.el.replaceChildren();
    fill(this.el, parseInline(text));
    this.refresh();
    if (caret !== undefined) this.setCaret(caret);
  }
  private range(): Range | null {
    const s = getSelection();
    if (!s || !s.rangeCount) return null;
    const r = s.getRangeAt(0);
    return this.el.contains(r.startContainer) && this.el.contains(r.endContainer) ? r : null;
  }
  private part(fromStart: boolean): Range {
    const r = document.createRange();
    r.selectNodeContents(this.el);
    const sel = this.range();
    if (sel) {
      if (fromStart) r.setEnd(sel.startContainer, sel.startOffset);
      else r.setStart(sel.endContainer, sel.endOffset);
    } else if (!fromStart) r.collapse(false);
    return r;
  }
  split(): [string, string] {
    return [serializeInline(modelOf(this.part(true).cloneContents())), serializeInline(modelOf(this.part(false).cloneContents()))];
  }
  caret(): { md: number; plain: number } {
    const before = this.part(true).cloneContents();
    return { md: serializeInline(modelOf(before)).length, plain: plainLen(before) };
  }
  /** The DOM position at a `plain` offset. */
  private pos(plain: number): [Node, number] {
    let left = plain;
    const walk = (node: Node): [Node, number] | null => {
      const kids = [...node.childNodes];
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i]!;
        if (c.nodeType === Node.TEXT_NODE) {
          const len = (c as Text).data.length;
          if (left <= len) return [c, left];
          left -= len;
          continue;
        }
        if (c.nodeType !== Node.ELEMENT_NODE) continue;
        const el = c as HTMLElement;
        const atomic = el.tagName === 'BR' || el.tagName === 'IMG' || el.dataset.raw !== undefined;
        if (atomic) {
          if (left === 0) return [node, i];
          const len = plainLen(el);
          if (left < len) return [node, i + 1];
          left -= len;
          continue;
        }
        const r = walk(el);
        if (r) return r;
      }
      return null;
    };
    return walk(this.el) ?? [this.el, this.el.childNodes.length];
  }
  setCaret(c: Caret): void {
    const total = plainLen(this.el);
    let p: number;
    if (c === 'start') p = 0;
    else if (c === 'end') p = total;
    // An offset in the Markdown: the shown text of the Markdown before it.
    else if (typeof c === 'number') p = plainInline(parseInline(this.text().slice(0, c))).length;
    else p = c.plain;
    const [node, off] = this.pos(Math.min(p, total));
    const s = getSelection();
    if (!s) return;
    if (typeof c === 'object' && c.to) {
      const [tn, to] = this.pos(Math.min(c.to.plain, total));
      s.setBaseAndExtent(node, off, tn, to);
      return;
    }
    const r = document.createRange();
    r.setStart(node, off);
    r.collapse(true);
    s.removeAllRanges();
    s.addRange(r);
  }
  atStart(): boolean {
    const r = this.range();
    return !!r && r.collapsed && plainLen(this.part(true).cloneContents()) === 0;
  }
  atEnd(): boolean {
    const r = this.range();
    return !!r && r.collapsed && plainLen(this.part(false).cloneContents()) === 0;
  }
  private caretBox(): DOMRect | null {
    const r = this.range();
    if (!r) return null;
    const rects = r.getClientRects();
    const box = rects[0] ?? r.getBoundingClientRect();
    return box.height ? box : null;
  }
  firstLine(): boolean {
    const box = this.caretBox();
    if (!box) return true;
    const lh = parseFloat(getComputedStyle(this.el).lineHeight) || 20;
    return box.top - this.el.getBoundingClientRect().top < lh * 0.8;
  }
  lastLine(): boolean {
    const box = this.caretBox();
    if (!box) return true;
    const lh = parseFloat(getComputedStyle(this.el).lineHeight) || 20;
    return this.el.getBoundingClientRect().bottom - box.bottom < lh * 0.8;
  }
  plainBefore(): string {
    return plainInline(modelOf(this.part(true).cloneContents()));
  }
  rectAt(plain: number): Rect {
    const [node, off] = this.pos(plain);
    const r = document.createRange();
    r.setStart(node, off);
    r.collapse(true);
    const box = r.getClientRects()[0];
    const el = this.el.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(this.el).lineHeight) || 20;
    return box && box.height ? { top: box.top, left: box.left, height: box.height } : { top: el.top, left: el.left, height: lh };
  }
  removePlain(from: number, to: number): void {
    const [a, ao] = this.pos(from);
    const [b, bo] = this.pos(to);
    const r = document.createRange();
    r.setStart(a, ao);
    r.setEnd(b, bo);
    r.deleteContents();
    this.refresh();
  }
  insertText(text: string): void {
    const html = text
      .split('\n')
      .map((l) => l.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!))
      .join('<br>');
    document.execCommand('insertHTML', false, html);
  }
  focus(): void {
    if (document.activeElement !== this.el) this.el.focus({ preventScroll: true });
  }
  refresh(): void {
    this.el.classList.toggle('empty', plainLen(this.el) === 0 && !this.el.querySelector('img'));
  }
  /** The selection as [from, to) in the shown text (null: not in this editor). */
  selection(): [number, number] | null {
    const r = this.range();
    if (!r) return null;
    const a = this.part(true).cloneContents();
    const whole = document.createRange();
    whole.selectNodeContents(this.el);
    whole.setEnd(r.endContainer, r.endOffset);
    return [plainLen(a), plainLen(whole.cloneContents())];
  }
  model(): Inline[] {
    return modelOf(this.el);
  }
  /** Shows a changed model, keeps the selection, and tells the owner (an input event). */
  applyModel(m: Inline[], from: number, to: number): void {
    this.el.replaceChildren();
    fill(this.el, normalizeInline(m));
    this.refresh();
    const [a, ao] = this.pos(from);
    const [b, bo] = this.pos(to);
    const r = document.createRange();
    r.setStart(a, ao);
    r.setEnd(b, bo);
    const s = getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
    this.el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

export interface EditorOptions {
  cls: string;
  rich: boolean;
  /** For the hint at the bottom: rich, raw (the key was pressed), forced (rich would change it); none = no hint. */
  mode?: EditMode;
  placeholder?: string;
  spellcheck?: boolean;
}

/** A new editor showing `text`. */
export function createEditor(text: string, o: EditorOptions): Ed {
  if (o.rich) {
    const el = h('div', `${o.cls} rich`, { contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true' });
    el.spellcheck = o.spellcheck ?? true;
    if (o.placeholder) el.dataset.placeholder = o.placeholder;
    if (o.mode) el.dataset.mode = o.mode;
    const ed = new RichEd(el);
    ed.setText(text);
    el.addEventListener('input', () => ed.refresh());
    return ed;
  }
  const ta = h('textarea', o.cls, { rows: '1' });
  if (o.mode) ta.dataset.mode = o.mode;
  ta.value = text;
  ta.spellcheck = o.spellcheck ?? true;
  if (o.placeholder) ta.placeholder = o.placeholder;
  return new RawEd(ta);
}

/** The editor an element belongs to (set by the caller). */
const eds = new WeakMap<HTMLElement, Ed>();
export function register(ed: Ed): Ed {
  eds.set(ed.el, ed);
  return ed;
}
export function edOf(el: HTMLElement | null | undefined): Ed | null {
  return (el && eds.get(el)) ?? null;
}

// ---- formatting (rich) ------------------------------------------------------------------------

/** The focused rich editor. */
function focusedRich(): RichEd | null {
  const ed = edOf(document.activeElement as HTMLElement | null);
  return ed instanceof RichEd ? ed : null;
}

/** Bold, italic… on the selection, through the Markdown model (also in headings, which are bold already). */
export function applyFormat(f: Format): void {
  const ed = focusedRich();
  const sel = ed?.selection();
  if (!ed || !sel) return;
  if (sel[0] === sel[1]) {
    // No selection: what is typed next is bold / italic (the browser's typing style).
    if (f !== 'code') document.execCommand(f === 'strong' ? 'bold' : f === 'em' ? 'italic' : 'strikeThrough');
    return;
  }
  ed.applyModel(toggleFormat(ed.model(), sel[0], sel[1], f), sel[0], sel[1]);
}

const BUTTONS: { f: Format; icon: string; title: string }[] = [
  { f: 'strong', icon: 'B', title: 'Bold (Ctrl+B)' },
  { f: 'em', icon: 'I', title: 'Italic (Ctrl+I)' },
  { f: 's', icon: 'S', title: 'Strikethrough' },
  { f: 'code', icon: '</>', title: 'Code' },
];

let bar: HTMLElement | null = null;

function toolbar(): HTMLElement {
  if (bar) return bar;
  bar = h('div', 'fmt-bar');
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  for (const b of BUTTONS) {
    const btn = h('button', `fmt-btn fmt-${b.f}`, { type: 'button', title: b.title });
    btn.textContent = b.icon;
    btn.dataset.f = b.f;
    btn.addEventListener('click', () => {
      applyFormat(b.f);
      updateToolbar();
    });
    bar.appendChild(btn);
  }
  document.body.appendChild(bar);
  return bar;
}

export function updateToolbar(): void {
  const ed = focusedRich();
  const sel = ed?.selection();
  const s = getSelection();
  if (!ed || !sel || sel[0] === sel[1] || !s || !s.rangeCount) {
    bar?.classList.remove('show');
    return;
  }
  const t = toolbar();
  const model = ed.model();
  for (const btn of t.querySelectorAll<HTMLElement>('.fmt-btn')) btn.classList.toggle('on', formatActive(model, sel[0], sel[1], btn.dataset.f as Format));
  t.classList.add('show');
  const r = s.getRangeAt(0).getBoundingClientRect();
  const w = t.offsetWidth;
  const hgt = t.offsetHeight;
  const top = r.top - hgt - 8 > 4 ? r.top - hgt - 8 : r.bottom + 8;
  t.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))}px`;
  t.style.top = `${top}px`;
}

document.addEventListener('selectionchange', updateToolbar);
window.addEventListener('scroll', updateToolbar, true);

/**
 * Ctrl+B / Ctrl+I in a rich editor; true = handled. Only these two: Chrome would apply them in a
 * contenteditable anyway, and here they go through the model and don't travel on to VS Code.
 */
export function formatKey(e: KeyboardEvent): boolean {
  const mod = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
  if (!mod) return false;
  const k = e.key.toLowerCase();
  const f: Format | null = k === 'b' ? 'strong' : k === 'i' ? 'em' : null;
  // Ctrl+U would underline (no Markdown for it): nothing happens.
  if (!f && k !== 'u') return false;
  e.preventDefault();
  e.stopPropagation();
  if (f) applyFormat(f);
  updateToolbar();
  return true;
}

// ---- the hint at the bottom ------------------------------------------------------------------

export type EditMode = 'rich' | 'raw' | 'forced';

let hint: HTMLElement | null = null;

/** The hint follows the focused editor (its mode), so it never outlives an edit. */
export function syncHint(): void {
  const mode = (document.activeElement as HTMLElement | null)?.dataset?.mode as EditMode | undefined;
  showHint(mode && edOf(document.activeElement as HTMLElement) ? mode : null);
}
document.addEventListener('focusin', syncHint);
document.addEventListener('focusout', () => setTimeout(syncHint, 0));

/** Shows (mode) or hides (null) the line about the editing mode. */
function showHint(mode: EditMode | null): void {
  if (!mode) {
    hint?.classList.remove('show');
    return;
  }
  if (!hint) {
    hint = h('div', 'edit-hint');
    document.body.appendChild(hint);
  }
  const key = `<kbd>${formatShortcut(rawKey)}</kbd>`;
  hint.innerHTML =
    mode === 'rich'
      ? `Rich text · ${key} edit as Markdown`
      : mode === 'raw'
        ? `Markdown · ${key} back to rich text`
        : `Markdown · rich editing would change how this text is written`;
  hint.classList.add('show');
}

export { formatShortcut };
