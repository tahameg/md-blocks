/** DOM helpers: element creation, Markdown rendering, caret geometry. */
import MarkdownIt from 'markdown-it';
import { isEmptyLine } from '../src/shared/inline';

/** What the views show: a line break is a line break (as in the editor), an empty line stays. */
export const md = new MarkdownIt({ html: true, linkify: true, breaks: true });
md.core.ruler.push('empty_lines', (state) => {
  for (const block of state.tokens) {
    const kids = block.children;
    if (!kids) continue;
    // `a⏎<br>⏎b`: the two breaks make the empty line (and its "\n" text, for click positions);
    // the `<br>` itself goes, or becomes the second break at the end of the text.
    for (let i = kids.length - 1; i >= 0; i--) {
      if (!isEmptyLine(kids, i)) continue;
      if (kids[i + 1]) kids.splice(i, 1);
      else kids[i] = kids[i - 1]!;
    }
  }
});

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function ctx(el: HTMLElement, data: Record<string, unknown>): void {
  el.dataset.vscodeContext = JSON.stringify(data);
}

export function autosize(ta: HTMLTextAreaElement): void {
  withoutAnchoring(() => {
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
  });
}

/**
 * Runs DOM changes without the browser's scroll anchoring: a block swapped for its editor (or a
 * textarea measured at one row) above the anchor would otherwise make the page jump.
 */
export function withoutAnchoring(fn: () => void): void {
  const root = document.documentElement;
  if (root.style.overflowAnchor === 'none') return fn();
  root.style.overflowAnchor = 'none';
  try {
    fn();
  } finally {
    root.style.overflowAnchor = '';
  }
}

const MIRROR_PROPS = [
  'boxSizing',
  'width',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'lineHeight',
  'textTransform',
  'wordSpacing',
  'tabSize',
] as const;

/** Viewport position of the caret at `pos` in a textarea. */
export function caretRect(ta: HTMLTextAreaElement, pos: number): { top: number; left: number; height: number } {
  const cs = getComputedStyle(ta);
  const m = document.createElement('div');
  for (const p of MIRROR_PROPS) (m.style as unknown as Record<string, string>)[p] = cs[p];
  Object.assign(m.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '-9999px' });
  m.textContent = ta.value.slice(0, pos);
  const span = document.createElement('span');
  span.textContent = ta.value.slice(pos) || '.';
  m.appendChild(span);
  document.body.appendChild(m);
  const r = ta.getBoundingClientRect();
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
  const out = { top: r.top + span.offsetTop - ta.scrollTop, left: r.left + span.offsetLeft, height: lh };
  m.remove();
  return out;
}

export function onFirstLine(ta: HTMLTextAreaElement): boolean {
  const a = caretRect(ta, ta.selectionStart);
  const b = caretRect(ta, 0);
  return a.top - b.top < a.height / 2;
}

export function onLastLine(ta: HTMLTextAreaElement): boolean {
  const a = caretRect(ta, ta.selectionEnd);
  const b = caretRect(ta, ta.value.length);
  return b.top - a.top < a.height / 2;
}

/** The rendered text before the point (x, y) inside `el`, or null. */
export function renderedPrefix(el: HTMLElement, x: number, y: number): string | null {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  let node: Node | undefined;
  let offset = 0;
  const pos = doc.caretPositionFromPoint?.(x, y);
  if (pos) {
    node = pos.offsetNode;
    offset = pos.offset;
  } else {
    const r = document.caretRangeFromPoint?.(x, y);
    if (r) {
      node = r.startContainer;
      offset = r.startOffset;
    }
  }
  if (!node || !el.contains(node)) return null;
  const range = document.createRange();
  range.setStart(el, 0);
  range.setEnd(node, offset);
  return range.toString();
}

/** Where in the source a caret after the rendered `prefix` belongs (markup characters skipped). */
export function mapCaret(src: string, prefix: string): number {
  let i = 0;
  for (const ch of prefix) {
    if (/\s/.test(ch)) {
      const m = /\s/.exec(src.slice(i));
      if (!m) break;
      i += m.index + 1;
      continue;
    }
    const j = src.indexOf(ch, i);
    if (j < 0) break;
    i = j + 1;
  }
  return i;
}
