/** Drawing the block list. Elements are reused while a block's look hasn't changed. */
import { Block, LIST, TEXTUAL } from '../src/shared/blocks';
import { blockText, codeLang, listNumber, rawKind, todoChecked } from '../src/shared/codec';
import { ctx, escapeHtml, h, md, withoutAnchoring } from './dom';
import { buildEditor, focusEditor } from './edit';
import { afterDiagramRender, buildDiagram, diagramKey } from './diagram';
import { buildImage, imageKey } from './image';
import { S, onRender } from './state';
import { buildTable, afterTableRender } from './table';

export const root = h('div', 'page');
const list = h('div', 'blocks');
root.appendChild(list);

const cache = new Map<string, { el: HTMLElement; key: string }>();

function numbers(): Map<string, number> {
  const out = new Map<string, number>();
  let prev: Block | undefined;
  let n = 0;
  for (const b of S.blocks) {
    if (b.type === 'numbered') {
      n = prev?.type === 'numbered' ? n + 1 : listNumber(b);
      out.set(b.id, n);
    }
    prev = b;
  }
  return out;
}

export function renderAll(): void {
  withoutAnchoring(renderBlocks);
}

function renderBlocks(): void {
  const nums = numbers();
  const keep = new Set<string>();
  const els: HTMLElement[] = [];
  for (const b of S.blocks) {
    const editing = S.editing === b.id && b.type !== 'table' && b.type !== 'divider' && b.type !== 'image' && b.type !== 'diagram';
    const attrs = S.attrs[b.id];
    const key = editing
      ? `edit|${b.type}|${attrs?.color ?? ''}|${S.rawEdit === b.id ? 'raw' : ''}`
      : b.type === 'diagram'
        ? `diagram|${attrs?.color ?? ''}|${diagramKey(b)}`
        : `${b.type}|${b.src}|${JSON.stringify(attrs ?? {})}|${nums.get(b.id) ?? ''}|${b.type === 'image' ? imageKey(b) : ''}`;
    let entry = cache.get(b.id);
    if (!entry || entry.key !== key || S.rebuild.has(b.id)) {
      entry?.el.remove();
      entry = { el: buildBlock(b, editing, nums.get(b.id)), key };
      cache.set(b.id, entry);
    }
    keep.add(b.id);
    els.push(entry.el);
  }
  S.rebuild.clear();
  for (const [id, e] of cache) {
    if (!keep.has(id)) {
      e.el.remove();
      cache.delete(id);
    }
  }
  els.forEach((el, i) => {
    const at = list.children[i];
    if (at !== el) list.insertBefore(el, at ?? null);
  });
  paintSelection();
  focusEditor();
  afterTableRender();
  afterDiagramRender();
}
onRender(renderAll);

export function blockEl(id: string): HTMLElement | undefined {
  return cache.get(id)?.el;
}

// ---- the block selection: one slab over each run of selected blocks ----

const slabs: HTMLElement[] = [];

/** Shows S.selected: the blocks' class and a slab over each run of neighbouring selected blocks. */
export function paintSelection(): void {
  const runs: HTMLElement[][] = [];
  let run: HTMLElement[] | null = null;
  for (const b of S.blocks) {
    const el = cache.get(b.id)?.el;
    if (!el) continue;
    const on = S.selected.has(b.id);
    el.classList.toggle('selected', on);
    if (!on) run = null;
    else if (run) run.push(el);
    else runs.push((run = [el]));
  }
  const page = root.getBoundingClientRect();
  const listBox = list.getBoundingClientRect();
  runs.forEach((r, i) => {
    let slab = slabs[i];
    if (!slab) {
      slab = h('div', 'sel-slab');
      slabs.push(slab);
    }
    if (slab.parentNode !== root) root.appendChild(slab);
    const first = r[0]!.getBoundingClientRect();
    const last = r[r.length - 1]!.getBoundingClientRect();
    let left = listBox.left;
    let right = listBox.right;
    for (const el of r) {
      const box = el.getBoundingClientRect();
      left = Math.min(left, box.left);
      right = Math.max(right, box.right);
    }
    const pad = 6;
    Object.assign(slab.style, {
      top: `${first.top - page.top - 2}px`,
      height: `${last.bottom - first.top + 4}px`,
      left: `${left - page.left - pad}px`,
      width: `${right - left + pad * 2}px`,
    });
  });
  for (const slab of slabs.slice(runs.length)) slab.remove();
  // Selected blocks that change size later (a table expanding, an image loading) move the slabs.
  const now = new Set(runs.flat());
  for (const el of watched) if (!now.has(el)) sizes.unobserve(el);
  for (const el of now) if (!watched.has(el)) sizes.observe(el);
  watched = now;
}
let watched = new Set<HTMLElement>();
const sizes = new ResizeObserver(() => paintSelection());
new ResizeObserver(() => {
  if (S.selected.size) paintSelection();
}).observe(list);

const PLACEHOLDER: Partial<Record<Block['type'], string>> = {
  paragraph: "Type '/' for commands",
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  h4: 'Heading 4',
  h5: 'Heading 5',
  h6: 'Heading 6',
  bullet: 'List',
  numbered: 'List',
  todo: 'To-do',
  quote: 'Empty quote',
};

function buildBlock(b: Block, editing: boolean, num: number | undefined): HTMLElement {
  const el = h('div', `block t-${b.type}`);
  el.dataset.id = b.id;
  const color = S.attrs[b.id]?.color;
  if (color) el.dataset.color = color;
  ctx(el, { webviewSection: 'block', blockId: b.id, blockType: b.type, blockTextual: TEXTUAL.has(b.type), preventDefaultContextMenuItems: true });

  const gutter = h('div', 'gutter');
  const add = h('span', 'g-btn add codicon codicon-add', { title: 'Click to add a block below' });
  const handle = h('span', 'g-btn handle codicon codicon-gripper', { title: 'Drag to move\nClick for the menu', draggable: 'true' });
  gutter.append(add, handle);

  const body = h('div', 'body');
  el.append(gutter, body);

  if (b.type === 'table') {
    if (S.attrs[b.id]?.table?.wide) el.classList.add('wide');
    buildTable(b, body);
    return el;
  }
  if (b.type === 'divider') {
    body.appendChild(h('hr'));
    return el;
  }
  if (b.type === 'image') {
    buildImage(b, body);
    return el;
  }
  if (b.type === 'diagram') {
    buildDiagram(b, body);
    return el;
  }

  if (LIST.has(b.type)) {
    const marker = h('div', 'marker');
    if (b.type === 'todo') {
      const box = h('input', 'todo-box', { type: 'checkbox' });
      box.checked = todoChecked(b);
      marker.appendChild(box);
      if (box.checked) el.classList.add('done');
    } else marker.textContent = b.type === 'numbered' ? `${num ?? 1}.` : '•';
    body.appendChild(marker);
  }

  if (b.type === 'code') {
    const head = h('div', 'code-head');
    const lang = h('input', 'code-lang', { placeholder: 'plain text', spellcheck: 'false' });
    lang.value = codeLang(b);
    const copy = h('span', 'g-btn code-copy codicon codicon-copy', { title: 'Copy code' });
    head.append(lang, copy);
    body.appendChild(head);
  }
  if (b.type === 'raw') body.appendChild(h('div', 'raw-label')).textContent = rawKind(b);

  if (editing) {
    body.appendChild(buildEditor(b, PLACEHOLDER[b.type] ?? ''));
    return el;
  }

  const text = b.type === 'raw' ? b.src : blockText(b);
  const view = h('div', 'view');
  if (b.type === 'code') view.innerHTML = `<pre><code>${escapeHtml(text) || ' '}</code></pre>`;
  else if (b.type === 'raw') view.innerHTML = rawKind(b) === 'HTML' ? md.render(text) : `<pre>${escapeHtml(text)}</pre>`;
  else if (b.type === 'quote' || LIST.has(b.type)) view.innerHTML = text.includes('\n') ? md.render(text) : md.renderInline(text);
  else view.innerHTML = md.renderInline(text);
  if (!text.trim()) {
    view.classList.add('empty');
    view.dataset.placeholder = PLACEHOLDER[b.type] ?? '';
  }
  body.appendChild(view);
  return el;
}
