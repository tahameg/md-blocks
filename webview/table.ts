/**
 * The table block: an Excel-like grid over a GFM table.
 *  - row-number column (viewer only), title row = the Markdown header row
 *  - hover: a cell; a column (from its title); a row (from its number)
 *  - click selects a cell / column / row, double-click (or typing, Enter, F2) edits
 *  - drag the edges of titles / row numbers to size columns / rows, the bottom edge to size the block
 *  - right-click titles, row numbers, cells: native VS Code menus (data-vscode-context)
 * Cell text, column order and alignment are in the Markdown; sizes are in the local database.
 */
import type { Block } from '../src/shared/blocks';
import type { TableAttrs } from '../src/shared/protocol';
import { Align, TableModel, displayWidth, parseTable, tableToSrc } from '../src/shared/table';
import { ctx, h, md } from './dom';
import { Ed, canRich, createEditor, formatKey, rawShortcut, register } from './editor';
import { matchesShortcut } from '../src/shared/shortcut';
import { stopEdit } from './edit';
import { selectOnly } from './ops';
import { S, byId, commit, render, setAttrs } from './state';

type Sel = { kind: 'cell' | 'col' | 'row'; r: number; c: number };

const DEFAULT_HEIGHT = 420;
const NUM_W = 44;
const ADD_W = 30;

const sels = new Map<string, Sel>();
const scrolls = new Map<string, { top: number; left: number }>();
let editing: { id: string; r: number; c: number; ed: Ed } | null = null;
/** The cell being edited shows Markdown (the raw-mode key); every cell edit starts rich. */
let cellRaw = false;
let focusAfterRender: string | null = null;
let editAfterRender: { id: string; r: number; c: number; initial?: string } | null = null;

function attrsOf(id: string): TableAttrs {
  return structuredClone(S.attrs[id]?.table ?? {});
}

function saveAttrs(id: string, t: TableAttrs): void {
  const clean: TableAttrs = {};
  if (t.colWidths?.some((w) => w != null)) clean.colWidths = t.colWidths;
  if (t.rowHeights?.some((w) => w != null)) clean.rowHeights = t.rowHeights;
  if (t.height != null) clean.height = t.height;
  if (t.wide) clean.wide = true;
  const rest = { ...(S.attrs[id] ?? {}) };
  delete rest.table;
  setAttrs(id, Object.keys(clean).length ? { ...rest, table: clean } : rest);
}

function autoWidth(m: TableModel, c: number): number {
  const len = Math.max(
    displayWidth(m.header[c] ?? ''),
    ...m.rows.map((r) => Math.max(0, ...(r[c] ?? '').split('\n').map(displayWidth))),
  );
  return Math.round(Math.min(320, Math.max(90, len * 7.6 + 30)));
}

function cellHtml(text: string): string {
  return md.renderInline(text.replace(/\n/g, '<br>'));
}

const ALIGN_CSS: Record<string, string> = { left: 'left', center: 'center', right: 'right' };

export function buildTable(b: Block, host: HTMLElement): void {
  const m = parseTable(b.src);
  const ta = S.attrs[b.id]?.table ?? {};
  const ncol = m.header.length;
  const widths = m.header.map((_, c) => ta.colWidths?.[c] ?? autoWidth(m, c));

  const wrap = h('div', 'tbl', { tabindex: '0' });
  wrap.dataset.blockId = b.id;
  const scroll = h('div', 'tbl-scroll');
  scroll.style.maxHeight = `${ta.height ?? DEFAULT_HEIGHT}px`;
  const table = h('table', 'mdt');
  table.style.width = `${NUM_W + widths.reduce((a, w) => a + w, 0) + ADD_W}px`;

  const cg = h('colgroup');
  cg.appendChild(h('col', '', { style: `width:${NUM_W}px` }));
  widths.forEach((w, c) => cg.appendChild(h('col', '', { style: `width:${w}px`, 'data-col': String(c) })));
  cg.appendChild(h('col', '', { style: `width:${ADD_W}px` }));
  table.appendChild(cg);

  const thead = h('thead');
  const hr = h('tr');
  const corner = h('th', 'corner', { title: 'Table' });
  ctx(corner, { webviewSection: 'tableCorner', blockId: b.id, preventDefaultContextMenuItems: true });
  corner.appendChild(h('span', 'codicon codicon-table'));
  hr.appendChild(corner);
  m.header.forEach((text, c) => {
    const th = h('th', 'colhead');
    th.dataset.r = '-1';
    th.dataset.c = String(c);
    ctx(th, { webviewSection: 'tableHeader', blockId: b.id, col: c, preventDefaultContextMenuItems: true });
    const content = h('div', 'cell-content');
    content.innerHTML = cellHtml(text) || '<span class="ph">Column</span>';
    const a = m.align[c];
    if (a) content.style.textAlign = ALIGN_CSS[a]!;
    th.append(content, h('div', 'col-resizer', { title: 'Drag to resize · double-click to reset' }));
    hr.appendChild(th);
  });
  const addColHead = h('th', 'addcol', { title: 'Add a column' });
  addColHead.appendChild(h('span', 'codicon codicon-add'));
  hr.appendChild(addColHead);
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = h('tbody');
  m.rows.forEach((row, r) => {
    const tr = h('tr');
    tr.dataset.r = String(r);
    const rh = ta.rowHeights?.[r];
    if (rh) tr.style.height = `${rh}px`;
    const num = h('td', 'rownum');
    num.dataset.r = String(r);
    ctx(num, { webviewSection: 'tableRow', blockId: b.id, row: r, preventDefaultContextMenuItems: true });
    num.append(h('span', 'rownum-text'), h('div', 'row-resizer', { title: 'Drag to resize · double-click to reset' }));
    num.firstChild!.textContent = String(r + 1);
    tr.appendChild(num);
    row.forEach((text, c) => {
      const td = h('td', 'cell');
      td.dataset.r = String(r);
      td.dataset.c = String(c);
      ctx(td, { webviewSection: 'tableCell', blockId: b.id, row: r, col: c, preventDefaultContextMenuItems: true });
      const content = h('div', 'cell-content');
      content.innerHTML = cellHtml(text);
      const a = m.align[c];
      if (a) content.style.textAlign = ALIGN_CSS[a]!;
      td.appendChild(content);
      tr.appendChild(td);
    });
    tr.appendChild(h('td', 'addcol-cell'));
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);

  const tfoot = h('tfoot');
  const fr = h('tr');
  const addRow = h('td', 'addrow', { colspan: String(ncol + 2), title: 'Add a row' });
  addRow.innerHTML = '<span class="codicon codicon-add"></span> New row';
  fr.appendChild(addRow);
  tfoot.appendChild(fr);
  table.appendChild(tfoot);

  scroll.appendChild(table);
  const vres = h('div', 'tbl-vresize', { title: 'Drag to change the height · double-click to reset' });
  const expand = h('button', 'tbl-expand', { type: 'button', title: ta.wide ? 'Back to the page width' : 'Use the whole editor width' });
  expand.innerHTML = ta.wide
    ? '<span class="codicon codicon-screen-normal"></span>Collapse'
    : '<span class="codicon codicon-screen-full"></span>Expand';
  wrap.append(expand, scroll, vres);
  host.appendChild(wrap);

  bind(wrap, b.id);
}

/** Called after every render: restore scroll, selection, focus and a pending cell edit. */
export function afterTableRender(): void {
  for (const wrap of document.querySelectorAll<HTMLElement>('.tbl')) {
    const id = wrap.dataset.blockId!;
    const scroll = wrap.querySelector<HTMLElement>('.tbl-scroll')!;
    const pos = scrolls.get(id);
    if (pos && !wrap.dataset.restored) {
      scroll.scrollTop = pos.top;
      scroll.scrollLeft = pos.left;
    }
    wrap.dataset.restored = '1';
    paint(wrap);
    updateOverflow(wrap);
  }
  if (focusAfterRender) {
    tableEl(focusAfterRender)?.focus({ preventScroll: true });
    focusAfterRender = null;
  }
  if (editAfterRender) {
    const e = editAfterRender;
    editAfterRender = null;
    editCell(e.id, e.r, e.c, e.initial);
  }
}

function tableEl(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.tbl[data-block-id="${id}"]`);
}

function cellEl(wrap: HTMLElement, r: number, c: number): HTMLElement | null {
  return wrap.querySelector<HTMLElement>(r < 0 ? `th.colhead[data-c="${c}"]` : `td.cell[data-r="${r}"][data-c="${c}"]`);
}

function updateOverflow(wrap: HTMLElement): void {
  const id = wrap.dataset.blockId!;
  const scroll = wrap.querySelector<HTMLElement>('.tbl-scroll')!;
  const over = scroll.scrollHeight > scroll.clientHeight + 1;
  wrap.classList.toggle('overflowing', over || S.attrs[id]?.table?.height != null);
  // Wider than the page, and the editor is wider than the page: the block offers to spread out
  // (as wide as the table needs, at most the editor's width, centred).
  const page = wrap.closest('.blocks') as HTMLElement | null;
  const table = wrap.querySelector<HTMLElement>('table')!;
  const tableW = table.offsetWidth + 1;
  const appW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-width'));
  const canSpread = !!page && appW > page.clientWidth + 1;
  const tooWide = !!page && tableW > page.clientWidth;
  wrap.classList.toggle('too-wide', canSpread && (tooWide || !!S.attrs[id]?.table?.wide));
  (wrap.closest('.block') as HTMLElement | null)?.style.setProperty('--table-width', `${tableW}px`);
}

/** The page or the editor changed width: which tables fit is checked again. */
export function updateTableWidths(): void {
  for (const wrap of document.querySelectorAll<HTMLElement>('.tbl')) updateOverflow(wrap);
}

function toggleWide(id: string): void {
  commitOpenCell();
  const a = attrsOf(id);
  a.wide = !a.wide || undefined;
  saveAttrs(id, a);
  focusAfterRender = id;
  render();
}

function paint(wrap: HTMLElement): void {
  const sel = sels.get(wrap.dataset.blockId!);
  for (const el of wrap.querySelectorAll('.sel, .sel-cur')) el.classList.remove('sel', 'sel-cur');
  if (!sel) return;
  if (sel.kind === 'col') {
    for (const el of wrap.querySelectorAll(`[data-c="${sel.c}"]`)) el.classList.add('sel');
  } else if (sel.kind === 'row') {
    for (const el of wrap.querySelectorAll(`tr[data-r="${sel.r}"] > td:not(.addcol-cell)`)) el.classList.add('sel');
  }
  cellEl(wrap, sel.r, sel.c)?.classList.add('sel-cur');
}

function setSel(id: string, sel: Sel | null): void {
  if (sel) sels.set(id, sel);
  else sels.delete(id);
  const wrap = tableEl(id);
  if (wrap) paint(wrap);
  if (sel) {
    selectOnly(null);
    for (const el of document.querySelectorAll('.block.selected')) el.classList.remove('selected');
    const cell = wrap && cellEl(wrap, sel.r, sel.c);
    cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function model(id: string): TableModel | null {
  const b = byId(id);
  return b && b.type === 'table' ? parseTable(b.src) : null;
}

/** Writes a changed table back (and attrs, if given) and redraws, keeping focus. */
function save(id: string, m: TableModel | null, attrs?: TableAttrs, focus = true): void {
  const b = byId(id);
  if (!b) return;
  if (m) {
    const src = tableToSrc(m, b.src);
    if (src !== b.src) {
      b.src = src;
      commit();
    }
  }
  if (attrs) saveAttrs(id, attrs);
  if (focus) focusAfterRender = id;
  render();
}

// ---- editing a cell -------------------------------------------------------------------------

/** From outside the table (arrow keys, a new table): edit its first title or select its last cell. */
export function startCellEdit(id: string, where: 'first' | 'last'): void {
  const m = model(id);
  if (!m) return;
  if (where === 'first') {
    sels.set(id, { kind: 'cell', r: -1, c: 0 });
    editAfterRender = { id, r: -1, c: 0 };
  } else {
    sels.set(id, { kind: 'cell', r: m.rows.length - 1, c: 0 });
    focusAfterRender = id;
  }
  render();
}

function editCell(id: string, r: number, c: number, initial?: string): void {
  if (editing) finishEdit(true, undefined, false, false);
  // One editor at a time: a block being edited stops.
  if (S.editing) stopEdit();
  const wrap = tableEl(id);
  const m = model(id);
  const cell = wrap && cellEl(wrap, r, c);
  if (!wrap || !m || !cell) return;
  setSel(id, { kind: 'cell', r, c });
  cell.classList.add('editing');
  cellRaw = false;
  mountCellEditor(id, r, c, initial ?? (r < 0 ? m.header[c]! : m.rows[r]![c]!), m, wrap, cell);
}

/** Puts an editor (rich text, or Markdown after the raw-mode key) into a cell being edited. */
function mountCellEditor(id: string, r: number, c: number, value: string, m: TableModel, wrap: HTMLElement, cell: HTMLElement): void {
  const rich = !cellRaw && canRich(value);
  const ed = register(createEditor(value, { cls: 'cell-editor', rich, mode: rich ? 'rich' : cellRaw ? 'raw' : 'forced' }));
  editing = { id, r, c, ed };
  ctx(ed.el, { webviewSection: 'text' });
  const a = m.align[c];
  if (a) ed.el.style.textAlign = ALIGN_CSS[a]!;
  cell.replaceChildren(ed.el);
  ed.refresh();
  ed.focus();
  ed.setCaret('end');
  ed.el.addEventListener('input', () => {
    ed.refresh();
    updateOverflow(wrap);
  });
  ed.el.addEventListener('paste', (e) => {
    if (!ed.rich) return;
    e.preventDefault();
    e.stopPropagation();
    ed.insertText(e.clipboardData?.getData('text/plain') ?? '');
  });
  ed.el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (matchesShortcut(rawShortcut(), e)) {
      e.preventDefault();
      cellRaw = !cellRaw;
      return mountCellEditor(id, r, c, ed.text(), m, wrap, cell);
    }
    if (ed.rich && formatKey(e)) return;
    const rows = m.rows.length;
    const cols = m.header.length;
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      finishEdit(true, { r: Math.min(r + 1, rows - 1), c });
    } else if (e.key === 'Tab') {
      e.preventDefault();
      let nr = r;
      let nc = c + (e.shiftKey ? -1 : 1);
      if (nc >= cols) {
        nc = 0;
        nr = Math.min(r + 1, rows - 1);
      } else if (nc < 0) {
        nc = cols - 1;
        nr = Math.max(r - 1, -1);
      }
      finishEdit(true, { r: nr, c: nc }, true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finishEdit(false);
    }
  });
  ed.el.addEventListener('blur', () => {
    setTimeout(() => {
      if (editing?.ed === ed && document.activeElement !== ed.el) finishEdit(true, undefined, false, false);
    }, 0);
  });
}

/** Ends a cell edit (keeping its text), e.g. because a block starts being edited. */
export function closeCellEdit(): void {
  if (editing) finishEdit(true, undefined, false, false);
}

/** Writes a cell that is being edited into the block (before a save). */
export function commitOpenCell(): boolean {
  if (!editing) return false;
  const { id, r, c, ed } = editing;
  const m = model(id);
  const b = byId(id);
  if (!m || !b || !ed.el.isConnected) return false;
  const v = ed.text().replace(/\s+$/, '');
  if (r < 0) m.header[c] = v;
  else m.rows[r]![c] = v;
  const src = tableToSrc(m, b.src);
  if (src === b.src) return false;
  b.src = src;
  return true;
}

function finishEdit(keep: boolean, move?: { r: number; c: number }, editNext = false, refocus = true): void {
  if (!editing) return;
  const { id, r, c, ed } = editing;
  editing = null;
  cellRaw = false;
  // The table is drawn again even when no text changed: the cell's editor goes away.
  S.rebuild.add(id);
  const m = model(id);
  if (!m) return;
  if (move) sels.set(id, { kind: 'cell', ...move });
  if (keep && ed.el.isConnected) {
    const v = ed.text().replace(/\s+$/, '');
    if (r < 0) m.header[c] = v;
    else m.rows[r]![c] = v;
  }
  if (editNext && move) editAfterRender = { id, ...move };
  save(id, keep ? m : null, undefined, refocus);
}

// ---- events ---------------------------------------------------------------------------------

function bind(wrap: HTMLElement, id: string): void {
  const scroll = wrap.querySelector<HTMLElement>('.tbl-scroll')!;
  scroll.addEventListener('scroll', () => scrolls.set(id, { top: scroll.scrollTop, left: scroll.scrollLeft }));

  // Hover: a title lights its column, a row number its row.
  let hot: Element[] = [];
  const cool = () => {
    for (const el of hot) el.classList.remove('hot');
    hot = [];
  };
  wrap.addEventListener('mouseover', (e) => {
    const t = e.target as HTMLElement;
    const head = t.closest('th.colhead') as HTMLElement | null;
    const num = t.closest('td.rownum') as HTMLElement | null;
    cool();
    if (head) hot = [...wrap.querySelectorAll(`[data-c="${head.dataset.c}"]`)];
    else if (num) hot = [...wrap.querySelectorAll(`tr[data-r="${num.dataset.r}"] > td:not(.addcol-cell)`)];
    for (const el of hot) el.classList.add('hot');
  });
  wrap.addEventListener('mouseleave', cool);

  const expand = wrap.querySelector<HTMLElement>('.tbl-expand')!;
  expand.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  expand.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleWide(id);
  });

  wrap.addEventListener('mousedown', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('textarea, .rich')) return;
    if (t.classList.contains('col-resizer')) return startColResize(e, wrap, id, Number((t.parentElement as HTMLElement).dataset.c));
    if (t.classList.contains('row-resizer')) return startRowResize(e, wrap, id, Number((t.parentElement as HTMLElement).dataset.r));
    if (t.classList.contains('tbl-vresize')) return startHeightResize(e, wrap, id);
    const sel = selFromTarget(t);
    if (!sel) return;
    if (e.button === 0) e.preventDefault();
    if (editing && !(editing.id === id && editing.r === sel.r && editing.c === sel.c)) finishEdit(true, undefined, false, false);
    if (S.editing) stopEdit();
    (tableEl(id) ?? wrap).focus({ preventScroll: true });
    setSel(id, sel);
  });

  wrap.addEventListener('dblclick', (e) => {
    const t = e.target as HTMLElement;
    if (t.classList.contains('col-resizer')) {
      const a = attrsOf(id);
      const c = Number((t.parentElement as HTMLElement).dataset.c);
      if (a.colWidths) a.colWidths[c] = null;
      return save(id, null, a);
    }
    if (t.classList.contains('row-resizer')) {
      const a = attrsOf(id);
      const r = Number((t.parentElement as HTMLElement).dataset.r);
      if (a.rowHeights) a.rowHeights[r] = null;
      return save(id, null, a);
    }
    if (t.classList.contains('tbl-vresize')) {
      const a = attrsOf(id);
      delete a.height;
      return save(id, null, a);
    }
    const cell = t.closest('td.cell, th.colhead') as HTMLElement | null;
    if (cell && !t.closest('textarea, .rich')) editCell(id, Number(cell.dataset.r), Number(cell.dataset.c));
  });

  wrap.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('a') && (e.ctrlKey || e.metaKey)) return;
    if (t.closest('th.addcol, td.addcol-cell')) {
      const m = model(id)!;
      return op(id, 'addCol', { col: m.header.length - 1 });
    }
    if (t.closest('td.addrow')) return op(id, 'addRow', {});
  });

  // Right-click selects what the native menu is about (the menu itself is VS Code's).
  wrap.addEventListener('contextmenu', (e) => {
    const sel = selFromTarget(e.target as HTMLElement);
    if (sel && !(e.target as HTMLElement).closest('textarea, .rich')) setSel(id, sel);
  });

  wrap.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).closest('textarea, .rich')) return;
    e.stopPropagation();
    onKey(e, id);
  });
  wrap.addEventListener('blur', () => setTimeout(() => {
    // A redraw replaces the table element (and blurs the old one): only a real focus loss clears the selection.
    if (!wrap.isConnected) return;
    if (!wrap.contains(document.activeElement) && !editing) {
      sels.delete(id);
      paint(wrap);
    }
  }, 0));

  wrap.addEventListener('copy', (e) => {
    if ((e.target as HTMLElement).closest('textarea, .rich')) return;
    const text = selectionTsv(id);
    if (text == null) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', text);
  });
  wrap.addEventListener('cut', (e) => {
    if ((e.target as HTMLElement).closest('textarea, .rich')) return;
    const text = selectionTsv(id);
    if (text == null) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', text);
    clearSelection(id);
  });
  wrap.addEventListener('paste', (e) => {
    if ((e.target as HTMLElement).closest('textarea, .rich')) return;
    const text = e.clipboardData?.getData('text/plain');
    if (text == null) return;
    e.preventDefault();
    pasteTsv(id, text);
  });

  new ResizeObserver(() => updateOverflow(wrap)).observe(wrap.querySelector('table')!);
}

function selFromTarget(t: HTMLElement): Sel | null {
  const head = t.closest('th.colhead') as HTMLElement | null;
  if (head) return { kind: 'col', r: -1, c: Number(head.dataset.c) };
  const num = t.closest('td.rownum') as HTMLElement | null;
  if (num) return { kind: 'row', r: Number(num.dataset.r), c: 0 };
  const cell = t.closest('td.cell') as HTMLElement | null;
  if (cell) return { kind: 'cell', r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
  return null;
}

function onKey(e: KeyboardEvent, id: string): void {
  const m = model(id);
  if (!m) return;
  const sel = sels.get(id) ?? { kind: 'cell', r: -1, c: 0 };
  const rows = m.rows.length;
  const cols = m.header.length;
  const go = (r: number, c: number) => {
    e.preventDefault();
    setSel(id, { kind: 'cell', r: Math.max(-1, Math.min(rows - 1, r)), c: Math.max(0, Math.min(cols - 1, c)) });
  };
  const mod = e.ctrlKey || e.metaKey;
  switch (e.key) {
    case 'ArrowUp':
      return go(sel.kind === 'col' ? -1 : sel.r - 1, sel.c);
    case 'ArrowDown':
      return go(sel.r + 1, sel.c);
    case 'ArrowLeft':
      return go(sel.r, sel.c - 1);
    case 'ArrowRight':
      return go(sel.r, sel.c + 1);
    case 'Tab': {
      let c = sel.c + (e.shiftKey ? -1 : 1);
      let r = sel.r;
      if (c >= cols) {
        c = 0;
        r++;
      } else if (c < 0) {
        c = cols - 1;
        r--;
      }
      return go(r, c);
    }
    case 'Home':
      return go(mod ? -1 : sel.r, 0);
    case 'End':
      return go(mod ? rows - 1 : sel.r, cols - 1);
    case 'Enter':
    case 'F2':
      e.preventDefault();
      return editCell(id, sel.kind === 'col' ? -1 : sel.r, sel.c);
    case 'Delete':
    case 'Backspace':
      e.preventDefault();
      return clearSelection(id);
    case 'Escape':
      e.preventDefault();
      sels.delete(id);
      selectOnly(id);
      (document.activeElement as HTMLElement | null)?.blur();
      render();
      return;
  }
  if (e.key.length === 1 && !mod && !e.altKey) {
    e.preventDefault();
    editCell(id, sel.kind === 'col' ? -1 : sel.r, sel.c, e.key);
  }
}

function selectionTsv(id: string): string | null {
  const m = model(id);
  const sel = sels.get(id);
  if (!m || !sel) return null;
  const q = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  if (sel.kind === 'col') return [m.header[sel.c]!, ...m.rows.map((r) => r[sel.c]!)].map(q).join('\n');
  if (sel.kind === 'row') return m.rows[sel.r]!.map(q).join('\t');
  return sel.r < 0 ? m.header[sel.c]! : m.rows[sel.r]![sel.c]!;
}

function clearSelection(id: string): void {
  const m = model(id);
  const sel = sels.get(id);
  if (!m || !sel) return;
  if (sel.kind === 'col') m.rows.forEach((r) => (r[sel.c] = ''));
  else if (sel.kind === 'row') m.rows[sel.r] = m.rows[sel.r]!.map(() => '');
  else if (sel.r < 0) m.header[sel.c] = '';
  else m.rows[sel.r]![sel.c] = '';
  save(id, m);
}

/** Pasting a block of tab-separated values (from Excel / Sheets) fills cells, growing the table. */
function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const t = text.replace(/\r\n/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

function pasteTsv(id: string, text: string): void {
  const m = model(id);
  const sel = sels.get(id) ?? { kind: 'cell', r: 0, c: 0 };
  if (!m) return;
  const grid = parseTsv(text);
  const r0 = sel.kind === 'col' ? -1 : sel.r;
  const c0 = sel.c;
  const a = attrsOf(id);
  grid.forEach((cells, i) => {
    const r = r0 + i;
    cells.forEach((v, j) => {
      const c = c0 + j;
      while (c >= m.header.length) {
        m.header.push('');
        m.align.push(null);
        m.rows.forEach((row) => row.push(''));
      }
      while (r >= m.rows.length) m.rows.push(m.header.map(() => ''));
      if (r < 0) m.header[c] = v;
      else m.rows[r]![c] = v;
    });
  });
  save(id, m, a);
}

// ---- resizing -------------------------------------------------------------------------------

function drag(e: MouseEvent, cursor: string, move: (dx: number, dy: number) => void, end: () => void): void {
  e.preventDefault();
  e.stopPropagation();
  const x0 = e.clientX;
  const y0 = e.clientY;
  document.body.classList.add('dragging');
  document.body.style.cursor = cursor;
  const onMove = (ev: MouseEvent) => move(ev.clientX - x0, ev.clientY - y0);
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    document.body.classList.remove('dragging');
    document.body.style.cursor = '';
    end();
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function startColResize(e: MouseEvent, wrap: HTMLElement, id: string, c: number): void {
  const col = wrap.querySelector<HTMLElement>(`col[data-col="${c}"]`)!;
  const table = wrap.querySelector<HTMLElement>('table')!;
  const w0 = col.getBoundingClientRect().width || parseFloat(col.style.width);
  const t0 = parseFloat(table.style.width);
  let w = w0;
  drag(
    e,
    'col-resize',
    (dx) => {
      w = Math.max(40, Math.round(w0 + dx));
      col.style.width = `${w}px`;
      table.style.width = `${t0 + w - w0}px`;
    },
    () => {
      const a = attrsOf(id);
      const n = model(id)?.header.length ?? 0;
      a.colWidths = Array.from({ length: n }, (_, i) => a.colWidths?.[i] ?? null);
      a.colWidths[c] = w;
      save(id, null, a);
    },
  );
}

function startRowResize(e: MouseEvent, wrap: HTMLElement, id: string, r: number): void {
  const tr = wrap.querySelector<HTMLElement>(`tbody tr[data-r="${r}"]`)!;
  const h0 = tr.getBoundingClientRect().height;
  let hgt = h0;
  drag(
    e,
    'row-resize',
    (_dx, dy) => {
      hgt = Math.max(24, Math.round(h0 + dy));
      tr.style.height = `${hgt}px`;
    },
    () => {
      const a = attrsOf(id);
      const n = model(id)?.rows.length ?? 0;
      a.rowHeights = Array.from({ length: n }, (_, i) => a.rowHeights?.[i] ?? null);
      a.rowHeights[r] = hgt;
      save(id, null, a);
    },
  );
}

function startHeightResize(e: MouseEvent, wrap: HTMLElement, id: string): void {
  const scroll = wrap.querySelector<HTMLElement>('.tbl-scroll')!;
  const h0 = scroll.getBoundingClientRect().height;
  let hgt = h0;
  drag(
    e,
    'ns-resize',
    (_dx, dy) => {
      hgt = Math.max(80, Math.round(h0 + dy));
      scroll.style.maxHeight = `${hgt}px`;
    },
    () => {
      const a = attrsOf(id);
      a.height = hgt;
      save(id, null, a);
    },
  );
}

// ---- structure (native menu actions and the + buttons) ---------------------------------------

function move<T>(arr: T[] | undefined, from: number, to: number): void {
  if (!arr || from < 0 || to < 0 || from >= arr.length || to >= arr.length) return;
  const [x] = arr.splice(from, 1);
  arr.splice(to, 0, x!);
}

function spliceSized(arr: (number | null)[] | undefined, n: number, at: number, del: number, ...add: (number | null)[]): (number | null)[] | undefined {
  if (!arr) return arr;
  const out = Array.from({ length: n }, (_, i) => arr[i] ?? null);
  out.splice(at, del, ...add);
  return out;
}

export function op(id: string, name: string, ctxIn: { row?: number; col?: number }, arg?: string): void {
  const m = model(id);
  if (!m) return;
  const a = attrsOf(id);
  const sel = sels.get(id);
  const c = ctxIn.col ?? sel?.c ?? 0;
  const r = ctxIn.row ?? (sel && sel.kind !== 'col' ? sel.r : -1);
  const nc = m.header.length;
  const nr = m.rows.length;
  const empty = () => m.header.map(() => '');
  const insertCol = (at: number) => {
    m.header.splice(at, 0, '');
    m.align.splice(at, 0, null);
    m.rows.forEach((row) => row.splice(at, 0, ''));
    a.colWidths = spliceSized(a.colWidths, nc, at, 0, null);
    sels.set(id, { kind: 'col', r: -1, c: at });
    editAfterRender = { id, r: -1, c: at };
  };
  const insertRow = (at: number) => {
    m.rows.splice(at, 0, empty());
    a.rowHeights = spliceSized(a.rowHeights, nr, at, 0, null);
    sels.set(id, { kind: 'cell', r: at, c: 0 });
  };
  switch (name) {
    case 'editCell':
      return editCell(id, r, c);
    case 'clearCell':
      if (r < 0) m.header[c] = '';
      else m.rows[r]![c] = '';
      break;
    case 'insertColLeft':
      insertCol(c);
      break;
    case 'insertColRight':
      insertCol(c + 1);
      break;
    case 'addCol':
      insertCol(nc);
      break;
    case 'deleteCol':
      if (nc <= 1) return;
      m.header.splice(c, 1);
      m.align.splice(c, 1);
      m.rows.forEach((row) => row.splice(c, 1));
      a.colWidths = spliceSized(a.colWidths, nc, c, 1);
      sels.set(id, { kind: 'col', r: -1, c: Math.min(c, nc - 2) });
      break;
    case 'moveColLeft':
    case 'moveColRight': {
      const to = name === 'moveColLeft' ? c - 1 : c + 1;
      if (to < 0 || to >= nc) return;
      move(m.header, c, to);
      move(m.align, c, to);
      m.rows.forEach((row) => move(row, c, to));
      if (a.colWidths) {
        a.colWidths = spliceSized(a.colWidths, nc, 0, 0);
        move(a.colWidths, c, to);
      }
      sels.set(id, { kind: 'col', r: -1, c: to });
      break;
    }
    case 'align':
      m.align[c] = (arg === 'none' ? null : arg) as Align;
      break;
    case 'sortAsc':
    case 'sortDesc': {
      const dir = name === 'sortAsc' ? 1 : -1;
      const order = m.rows.map((_, i) => i);
      order.sort((x, y) => {
        const p = m.rows[x]![c]!;
        const q = m.rows[y]![c]!;
        if (!p !== !q) return p ? -1 : 1; // empty cells last
        return dir * p.localeCompare(q, 'tr', { numeric: true, sensitivity: 'base' });
      });
      m.rows = order.map((i) => m.rows[i]!);
      if (a.rowHeights) a.rowHeights = order.map((i) => a.rowHeights![i] ?? null);
      break;
    }
    case 'autoWidth':
      if (a.colWidths) a.colWidths[c] = null;
      break;
    case 'insertRowAbove':
      insertRow(Math.max(0, r));
      break;
    case 'insertRowBelow':
      insertRow(r + 1);
      break;
    case 'addRow':
      insertRow(nr);
      editAfterRender = { id, r: nr, c: 0 };
      break;
    case 'duplicateRow':
      if (r < 0) return;
      m.rows.splice(r + 1, 0, [...m.rows[r]!]);
      a.rowHeights = spliceSized(a.rowHeights, nr, r + 1, 0, a.rowHeights?.[r] ?? null);
      sels.set(id, { kind: 'row', r: r + 1, c: 0 });
      break;
    case 'deleteRow':
      if (r < 0) return;
      m.rows.splice(r, 1);
      a.rowHeights = spliceSized(a.rowHeights, nr, r, 1);
      if (m.rows.length) sels.set(id, { kind: 'cell', r: Math.min(r, m.rows.length - 1), c });
      else sels.delete(id);
      break;
    case 'moveRowUp':
    case 'moveRowDown': {
      const to = name === 'moveRowUp' ? r - 1 : r + 1;
      if (r < 0 || to < 0 || to >= nr) return;
      move(m.rows, r, to);
      if (a.rowHeights) {
        a.rowHeights = spliceSized(a.rowHeights, nr, 0, 0);
        move(a.rowHeights, r, to);
      }
      sels.set(id, { kind: 'row', r: to, c: 0 });
      break;
    }
    case 'resetRowHeight':
      if (a.rowHeights && r >= 0) a.rowHeights[r] = null;
      break;
    case 'resetLayout':
      delete a.colWidths;
      delete a.rowHeights;
      delete a.height;
      break;
    default:
      return;
  }
  save(id, m, a);
}
