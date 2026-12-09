/**
 * Per-type conversion between a block's Markdown source and the text the user edits
 * (the source without its markers: '# ', '- ', '> ', fences…).
 */
import { Block, BlockType, TODO_RE } from './blocks';
import { DIAGRAM_LANG, DIAGRAM_TEMPLATES, DiagramKind } from './diagram';
import { emptyTable, tableToSrc } from './table';

const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const BULLET = /^(\s*)([-*+])(\s+|$)(.*)$/;
const ORDERED = /^(\s*)(\d{1,9})([.)])(\s+|$)(.*)$/;
const TODO_FULL = /^(\s*)([-*+])(\s+)\[([ xX])\](?:[ \t]+(.*))?$/;
const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;

export function headingLevel(type: BlockType): number {
  return /^h[1-6]$/.test(type) ? Number(type[1]) : 0;
}

interface ListParts {
  indent: string;
  marker: string;
  pad: string;
  /** '[ ] ' style box for todos ('' otherwise). */
  box: string;
  first: string;
  rest: string[];
  col: number;
}

function listParts(b: Block): ListParts {
  const lines = b.src.split('\n');
  const line = lines[0] ?? '';
  let indent = '';
  let marker = '-';
  let pad = ' ';
  let box = '';
  let first = line;
  if (b.type === 'todo') {
    const m = TODO_FULL.exec(line);
    if (m) {
      indent = m[1]!;
      marker = m[2]!;
      pad = m[3]!;
      box = `[${m[4]}] `;
      first = m[5] ?? '';
    }
  } else if (b.type === 'numbered') {
    const m = ORDERED.exec(line);
    if (m) {
      indent = m[1]!;
      marker = m[2]! + m[3]!;
      pad = m[4] || ' ';
      first = m[5] ?? '';
    }
  } else {
    const m = BULLET.exec(line);
    if (m) {
      indent = m[1]!;
      marker = m[2]!;
      pad = m[3] || ' ';
      first = m[4] ?? '';
    }
  }
  if (pad.length > 4) pad = ' ';
  const col = indent.length + marker.length + pad.length;
  const strip = new RegExp(`^ {0,${col}}`);
  const rest = lines.slice(1).map((l) => l.replace(strip, ''));
  return { indent, marker, pad, box, first, rest, col };
}

function listSrc(p: ListParts, text: string): string {
  const [first = '', ...rest] = text.split('\n');
  const head = first ? `${p.indent}${p.marker}${p.pad}${p.box}${first}` : `${p.indent}${p.marker}${p.box ? p.pad + p.box : ''}`.replace(/\s+$/, '');
  const ind = ' '.repeat(p.col);
  return [head, ...rest.map((l) => (l === '' ? '' : ind + l))].join('\n');
}

interface CodeParts {
  indent: string;
  fence: string;
  info: string;
  body: string[];
}

function codeParts(src: string): CodeParts {
  const lines = src.split('\n');
  const m = FENCE_OPEN.exec(lines[0] ?? '');
  if (!m) return { indent: '', fence: '```', info: '', body: lines };
  const [, indent = '', fence = '```', info = ''] = m;
  let body = lines.slice(1);
  const last = body[body.length - 1];
  if (last !== undefined) {
    const c = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(last);
    if (c && c[1]![0] === fence[0] && c[1]!.length >= fence.length) body = body.slice(0, -1);
  }
  const strip = new RegExp(`^ {0,${indent.length}}`);
  return { indent, fence, info, body: body.map((l) => l.replace(strip, '')) };
}

function codeSrc(text: string, lang: string, old?: CodeParts): string {
  const lines = text === '' ? [] : text.split('\n');
  let char = old?.fence[0] ?? '`';
  let len = Math.max(3, old?.fence.length ?? 3);
  for (const l of lines) {
    const run = new RegExp(`^ {0,3}(\\${char}+)`).exec(l)?.[1]?.length ?? 0;
    if (run >= len) len = run + 1;
  }
  if (char === '~' && lang.includes('~')) char = '`';
  const fence = char.repeat(len);
  const ind = old?.indent ?? '';
  return [ind + fence + lang, ...lines.map((l) => (l === '' ? '' : ind + l)), ind + fence].join('\n');
}

/** The text the user edits for a block. */
export function blockText(b: Block): string {
  const level = headingLevel(b.type);
  if (level) {
    const lines = b.src.split('\n');
    if (lines.length === 1 && ATX.test(lines[0] ?? '')) {
      const content = (lines[0] ?? '').replace(/^ {0,3}#{1,6}(?:[ \t]+|$)/, '');
      return /^#+[ \t]*$/.test(content) ? '' : content.replace(/[ \t]+#+[ \t]*$/, '');
    }
    // Setext heading: every line but the underline.
    return lines
      .slice(0, -1)
      .map((l) => l.trim())
      .join(' ');
  }
  switch (b.type) {
    case 'bullet':
    case 'numbered':
    case 'todo': {
      const p = listParts(b);
      return [p.first, ...p.rest].join('\n');
    }
    case 'quote':
      return b.src
        .split('\n')
        .map((l) => l.replace(/^ {0,3}> ?/, ''))
        .join('\n');
    case 'code':
    case 'diagram':
      return codeParts(b.src).body.join('\n');
    case 'divider':
    case 'image':
      return '';
    default:
      return b.src;
  }
}

/** New source for a block whose text was edited (markers kept). */
export function setBlockText(b: Block, text: string): string {
  if (blockText(b) === text) return b.src;
  const level = headingLevel(b.type);
  if (level) return '#'.repeat(level) + (text.trim() ? ' ' + text.replace(/\s*\n\s*/g, ' ') : '');
  switch (b.type) {
    case 'bullet':
    case 'numbered':
    case 'todo':
      return listSrc(listParts(b), text);
    case 'quote':
      return text
        .split('\n')
        .map((l) => (l === '' ? '>' : '> ' + l))
        .join('\n');
    case 'code':
    case 'diagram': {
      const p = codeParts(b.src);
      return codeSrc(text, p.info, p);
    }
    case 'divider':
    case 'image':
      return b.src;
    default:
      return text;
  }
}

export interface NewBlockOptions {
  /** For a new list item: copy the marker style of this item (and number after it). */
  like?: Block;
  number?: number;
  lang?: string;
  /** For a new diagram: which kind to start from. */
  diagram?: DiagramKind;
}

/** Source for a fresh block of a type holding `text`. */
export function newBlockSrc(type: BlockType, text = '', opts: NewBlockOptions = {}): string {
  const level = headingLevel(type);
  if (level) return '#'.repeat(level) + (text.trim() ? ' ' + text.replace(/\s*\n\s*/g, ' ') : '');
  const like = opts.like && opts.like.type === type ? listParts(opts.like) : undefined;
  switch (type) {
    case 'bullet':
      return listSrc(like ? { ...like, rest: [] } : { indent: '', marker: '-', pad: ' ', box: '', first: '', rest: [], col: 2 }, text);
    case 'todo':
      return listSrc(
        like ? { ...like, box: '[ ] ' } : { indent: '', marker: '-', pad: ' ', box: '[ ] ', first: '', rest: [], col: 2 },
        text,
      );
    case 'numbered': {
      const n = opts.number ?? 1;
      const delim = like ? like.marker.slice(-1) : '.';
      const marker = `${n}${delim}`;
      return listSrc({ indent: like?.indent ?? '', marker, pad: ' ', box: '', first: '', rest: [], col: (like?.indent.length ?? 0) + marker.length + 1 }, text);
    }
    case 'quote':
      return text
        .split('\n')
        .map((l) => (l === '' ? '>' : '> ' + l))
        .join('\n');
    case 'code':
      return codeSrc(text, opts.lang ?? '');
    case 'diagram':
      return codeSrc(text || DIAGRAM_TEMPLATES[opts.diagram ?? 'flowchart'], DIAGRAM_LANG);
    case 'divider':
      return '---';
    case 'table':
      return tableToSrc(emptyTable(3, 2));
    case 'image':
      return '';
    default:
      return text;
  }
}

/** "Turn into": the same text as a block of another type. */
export function convertSrc(b: Block, type: BlockType): string {
  if (b.type === type) return b.src;
  if (type === 'table' || type === 'divider' || type === 'image' || type === 'diagram') return newBlockSrc(type);
  const text = b.type === 'table' || b.type === 'divider' || b.type === 'image' || b.type === 'diagram' ? '' : blockText(b);
  if (type === 'code' && b.type === 'code') return b.src;
  return newBlockSrc(type, text);
}

export function todoChecked(b: Block): boolean {
  const m = TODO_RE.exec(b.src);
  return !!m && m[4] !== ' ';
}

export function setTodoChecked(b: Block, checked: boolean): string {
  return b.src.replace(TODO_RE, (_all, ind: string, mk: string, pad: string) => `${ind}${mk}${pad}[${checked ? 'x' : ' '}]`);
}

export function codeLang(b: Block): string {
  return codeParts(b.src).info.trim();
}

export function setCodeLang(b: Block, lang: string): string {
  const p = codeParts(b.src);
  return codeSrc(p.body.join('\n'), lang.trim(), p);
}

export function listNumber(b: Block): number {
  const m = ORDERED.exec(b.src.split('\n')[0] ?? '');
  return m ? Number(m[2]) : 1;
}

/** A short label for raw blocks. */
export function rawKind(b: Block): string {
  const first = b.src.split('\n')[0] ?? '';
  if (first === '---') return 'Front matter';
  if (/^\s*</.test(first)) return 'HTML';
  if (/^\s*\[\^[^\]]+\]:/.test(first)) return 'Footnote';
  if (/^\s*\[[^\]]+\]:/.test(first)) return 'Link reference';
  if (/^( {4}|\t)/.test(first)) return 'Indented code';
  return 'Markdown';
}
