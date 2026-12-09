/**
 * Splitting a Markdown file into blocks and joining it back.
 *
 * The parser only finds block boundaries (line ranges); every block keeps its source text verbatim
 * and the text between blocks is kept in `sep`. So `serializeDoc(parseDoc(x))` is always `x`, and an
 * edit to one block changes only that block's lines in the file.
 */
import MarkdownIt from 'markdown-it';
import { isDiagramInfo } from './diagram';
import { parseImage } from './image';
import { newId } from './util';

export type BlockType =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'bullet'
  | 'numbered'
  | 'todo'
  | 'quote'
  | 'code'
  | 'divider'
  | 'table'
  | 'image'
  | 'diagram'
  | 'raw';

export interface Block {
  id: string;
  type: BlockType;
  /** The block's Markdown, '\n' line endings, no trailing newline. */
  src: string;
  /** Text between this block and the next (or the end of the file). Undefined = choose a safe default. */
  sep?: string;
}

export interface ParsedDoc {
  /** Blank lines before the first block. */
  lead: string;
  blocks: Block[];
  eol: '\n' | '\r\n';
}

export const TEXTUAL: ReadonlySet<BlockType> = new Set<BlockType>([
  'paragraph',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'bullet',
  'numbered',
  'todo',
  'quote',
]);
export const LIST: ReadonlySet<BlockType> = new Set<BlockType>(['bullet', 'numbered', 'todo']);

const parser = new MarkdownIt({ html: true });

export const TODO_RE = /^(\s*)([-*+])(\s+)\[([ xX])\](?=\s|$)/;

interface Seg {
  start: number;
  end: number;
  type: BlockType;
}

export function parseDoc(input: string, makeId: () => string = newId): ParsedDoc {
  const eol: '\n' | '\r\n' = input.includes('\r\n') ? '\r\n' : '\n';
  const text = eol === '\r\n' ? input.replace(/\r\n/g, '\n') : input;
  const lines = text.split('\n');
  const segs: Seg[] = [];

  // Front matter: '---' on the first line up to the next '---' / '...'.
  let parseText = text;
  if (lines[0] === '---') {
    const close = lines.findIndex((l, i) => i > 0 && (l === '---' || l === '...'));
    if (close > 0) {
      segs.push({ start: 0, end: close + 1, type: 'raw' });
      parseText = lines.map((l, i) => (i <= close ? '' : l)).join('\n');
    }
  }

  const tokens = parser.parse(parseText, {});
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.level !== 0 || !t.map || t.nesting === -1) continue;
    const [start, end] = t.map;
    switch (t.type) {
      case 'heading_open':
        segs.push({ start, end, type: t.tag as BlockType });
        break;
      case 'paragraph_open': {
        // A paragraph that is exactly one inline image is an image block.
        const kids = tokens[i + 1]?.children ?? [];
        const image = end - start === 1 && kids.length === 1 && kids[0]!.type === 'image' && !!parseImage(lines[start] ?? '');
        segs.push({ start, end, type: image ? 'image' : 'paragraph' });
        break;
      }
      case 'blockquote_open':
        segs.push({ start, end, type: 'quote' });
        break;
      case 'fence':
        // A ```mermaid fence is a diagram.
        segs.push({ start, end, type: isDiagramInfo(t.info) ? 'diagram' : 'code' });
        break;
      case 'hr':
        segs.push({ start, end, type: 'divider' });
        break;
      case 'table_open':
        segs.push({ start, end, type: 'table' });
        break;
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const ordered = t.type === 'ordered_list_open';
        let depth = 0;
        for (let j = i; j < tokens.length; j++) {
          const u = tokens[j]!;
          if (u.type === t.type) depth += 1;
          else if (u.type === t.type.replace('_open', '_close')) {
            depth -= 1;
            if (depth === 0) {
              i = j;
              break;
            }
          }
          if (u.type === 'list_item_open' && u.level === 1 && u.map) {
            const first = lines[u.map[0]] ?? '';
            const type: BlockType = ordered ? 'numbered' : TODO_RE.test(first) ? 'todo' : 'bullet';
            segs.push({ start: u.map[0], end: u.map[1], type });
          }
        }
        break;
      }
      default:
        // code_block (indented), html_block and anything a plugin may add: kept as raw source.
        segs.push({ start, end, type: 'raw' });
    }
  }

  segs.sort((a, b) => a.start - b.start);
  // Trim trailing blank lines (they belong to the separator) and fill uncovered non-blank lines
  // (link reference definitions, footnotes…) with raw blocks so nothing is ever dropped.
  const blank = (n: number) => (lines[n] ?? '').trim() === '';
  const out: Seg[] = [];
  let cursor = 0;
  const addGap = (from: number, to: number) => {
    let a = from;
    while (a < to) {
      while (a < to && blank(a)) a++;
      if (a >= to) break;
      let b = a;
      while (b < to && !blank(b)) b++;
      out.push({ start: a, end: b, type: 'raw' });
      a = b;
    }
  };
  for (const s of segs) {
    const start = Math.max(s.start, cursor);
    let end = s.end;
    while (end > start && blank(end - 1)) end--;
    if (end <= start) continue;
    addGap(cursor, start);
    out.push({ start, end, type: s.type });
    cursor = end;
  }
  addGap(cursor, lines.length);

  const blocks: Block[] = out.map((s, i) => {
    const next = out[i + 1];
    const src = lines.slice(s.start, s.end).join('\n');
    let sep: string;
    if (next) sep = '\n' + lines.slice(s.end, next.start).map((l) => l + '\n').join('');
    else sep = s.end >= lines.length ? '' : '\n' + lines.slice(s.end).join('\n');
    return { id: makeId(), type: s.type, src, sep };
  });
  const lead = out.length ? lines.slice(0, out[0]!.start).map((l) => l + '\n').join('') : text;
  return { lead, blocks, eol };
}

/**
 * Blocks that write nothing: an empty paragraph (Notion's empty line) and an image block that has no
 * image yet are only in the editor.
 */
export function isEmptyBlock(b: Block): boolean {
  return (b.type === 'paragraph' || b.type === 'raw' || b.type === 'image') && b.src.trim() === '';
}

function listKind(b: Block): string | null {
  if (b.type === 'numbered') return 'ol';
  if (b.type === 'bullet' || b.type === 'todo') return 'ul';
  return null;
}

/** Separator for a new adjacency: items of one list stay tight, everything else gets a blank line. */
export function defaultSep(a: Block, b: Block): string {
  const k = listKind(a);
  return k && k === listKind(b) ? '\n' : '\n\n';
}

export function serializeDoc(doc: { lead: string; blocks: Block[]; eol: '\n' | '\r\n' }): string {
  const blocks = doc.blocks.filter((b) => !isEmptyBlock(b));
  let out = blocks.length ? doc.lead : doc.lead;
  blocks.forEach((b, i) => {
    const next = blocks[i + 1];
    out += b.src;
    out += b.sep ?? (next ? defaultSep(b, next) : '\n');
  });
  return doc.eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out;
}
