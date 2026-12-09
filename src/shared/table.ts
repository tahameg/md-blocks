/**
 * GFM pipe tables: source ⇄ model.
 *
 * Cells in the model are plain edit text: '\|' is '|', '<br>' is a newline.
 * `tableToSrc(model, oldSrc)` keeps every unchanged line of the old source as it was, so an edit to
 * one cell changes one line — unless the old table was column-aligned and the new widths differ,
 * then it is re-aligned (that is how aligned tables stay aligned).
 */
export type Align = 'left' | 'center' | 'right' | null;

export interface TableModel {
  header: string[];
  align: Align[];
  rows: string[][];
}

/** Raw cell sources of one row line (escapes kept, trimmed). */
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '\\' && i + 1 < s.length) {
      cur += ch + s[i + 1];
      i++;
    } else if (ch === '|') {
      cells.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim() !== '' || !s.endsWith('|')) cells.push(cur);
  return cells.map((c) => c.trim());
}

export function unescapeCell(raw: string): string {
  return raw.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, '\n');
}

export function escapeCell(text: string): string {
  return text
    .replace(/\r?\n/g, '<br>')
    .replace(/(^|[^\\])\|/g, '$1\\|')
    .replace(/(^|[^\\])\|/g, '$1\\|')
    .trim();
}

function parseAlign(cell: string): Align {
  const c = cell.trim();
  const l = c.startsWith(':');
  const r = c.endsWith(':') && c.length > 1;
  return l && r ? 'center' : r ? 'right' : l ? 'left' : null;
}

interface Lines {
  headerLine: string;
  delimLine: string;
  rowLines: string[];
  model: TableModel;
}

function readLines(src: string): Lines {
  const lines = src.split('\n');
  const headerLine = lines[0] ?? '';
  const delimLine = lines[1] ?? '';
  const header = splitRow(headerLine).map(unescapeCell);
  const align = splitRow(delimLine).map(parseAlign);
  const n = header.length;
  while (align.length < n) align.push(null);
  align.length = n;
  const rowLines = lines.slice(2);
  const rows = rowLines.map((l) => fit(splitRow(l).map(unescapeCell), n));
  return { headerLine, delimLine, rowLines, model: { header, align, rows } };
}

function fit(cells: string[], n: number): string[] {
  const out = cells.slice(0, n);
  while (out.length < n) out.push('');
  return out;
}

export function parseTable(src: string): TableModel {
  return readLines(src).model;
}

export function emptyTable(cols: number, rows: number): TableModel {
  return {
    header: Array.from({ length: cols }, () => ''),
    align: Array.from({ length: cols }, () => null),
    rows: Array.from({ length: rows }, () => Array.from({ length: cols }, () => '')),
  };
}

/** Width of a string in monospace columns (wide CJK / emoji count as two). */
export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    w += c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || c >= 0x1f300) ? 2 : 1;
  }
  return w;
}

function prettyWidths(m: TableModel): number[] {
  return m.header.map((h, c) =>
    Math.max(3, displayWidth(escapeCell(h)), ...m.rows.map((r) => displayWidth(escapeCell(r[c] ?? '')))),
  );
}

function fmtRow(cells: string[], widths: number[] | null): string {
  const parts = cells.map((c, i) => {
    const e = escapeCell(c);
    return widths ? e + ' '.repeat(Math.max(0, widths[i]! - displayWidth(e))) : e;
  });
  return '| ' + parts.join(' | ') + ' |';
}

function fmtDelim(align: Align[], widths: number[] | null): string {
  const parts = align.map((a, i) => {
    const w = widths ? widths[i]! : 3;
    const dashes = '-'.repeat(Math.max(1, w - (a === 'center' ? 2 : a ? 1 : 0)));
    return a === 'center' ? `:${dashes}:` : a === 'left' ? `:${dashes}` : a === 'right' ? `${dashes}:` : dashes;
  });
  return '| ' + parts.join(' | ') + ' |';
}

function same(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function tableToSrc(model: TableModel, oldSrc?: string): string {
  const n = model.header.length;
  const m: TableModel = { header: model.header, align: fit(model.align as string[], n) as Align[], rows: model.rows.map((r) => fit(r, n)) };
  const fresh = prettyWidths(m);
  if (!oldSrc) return [fmtRow(m.header, fresh), fmtDelim(m.align, fresh), ...m.rows.map((r) => fmtRow(r, fresh))].join('\n');

  const old = readLines(oldSrc);
  const oldWidths = prettyWidths(old.model);
  const wasPretty =
    old.model.header.length === n &&
    old.headerLine === fmtRow(old.model.header, oldWidths) &&
    old.delimLine === fmtDelim(old.model.align, oldWidths) &&
    old.rowLines.every((l, i) => l === fmtRow(old.model.rows[i]!, oldWidths));

  if (old.model.header.length !== n || (wasPretty && !same(oldWidths, fresh))) {
    const w = wasPretty || old.model.header.length !== n ? fresh : null;
    return [fmtRow(m.header, w), fmtDelim(m.align, w), ...m.rows.map((r) => fmtRow(r, w))].join('\n');
  }

  const widths = wasPretty ? fresh : null;
  const headerLine = same(old.model.header, m.header) ? old.headerLine : fmtRow(m.header, widths);
  const delimLine = same(old.model.align, m.align) ? old.delimLine : fmtDelim(m.align, widths);
  const used = new Set<number>();
  const rowLines = m.rows.map((r, i) => {
    let j = old.model.rows[i] && !used.has(i) && same(old.model.rows[i]!, r) ? i : -1;
    if (j < 0) j = old.model.rows.findIndex((o, k) => !used.has(k) && same(o, r));
    if (j >= 0) {
      used.add(j);
      return old.rowLines[j]!;
    }
    return fmtRow(r, widths);
  });
  return [headerLine, delimLine, ...rowLines].join('\n');
}
