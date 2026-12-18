/**
 * Inline Markdown ⇄ a small model, for rich text editing (bold, italic, links… without the markers).
 * Each mark keeps the marker it was written with (`__x__` stays `__x__`), escapes and entities keep
 * their source, inline HTML is kept as it is. A text can be edited rich only if
 * `serializeInline(parseInline(text)) === text` (`richEditable`): then opening and leaving it
 * changes nothing, and an edit rewrites only what changed.
 */
import MarkdownIt from 'markdown-it';

export type MarkKind = 'strong' | 'em' | 's';

export type Inline =
  | { t: 'text'; v: string }
  /** A line break inside the text ("\n" in the edit text). */
  | { t: 'br' }
  | { t: 'mark'; k: MarkKind; m: string; c: Inline[] }
  | { t: 'code'; m: string; v: string }
  /** m: '' = [text](href), 'autolink' = <href>, 'linkify' = a bare URL. */
  | { t: 'link'; href: string; title: string; m: string; c: Inline[] }
  | { t: 'image'; src: string; title: string; alt: string }
  /** Kept as written: escapes (`\*`), entities (`&amp;`), inline HTML. `v` is what it shows. */
  | { t: 'raw'; src: string; v: string };

export const DEFAULT_MARK: Record<MarkKind, string> = { strong: '**', em: '*', s: '~~' };

const mdi = new MarkdownIt({ html: true, linkify: true });
// Escapes and entities stay tokens of their own (their source is kept).
mdi.core.ruler.disable('text_join');
// Links keep their destination exactly as written.
mdi.normalizeLink = (u) => u;
mdi.normalizeLinkText = (u) => u;
mdi.validateLink = () => true;

type Token = ReturnType<typeof mdi.parseInline>[number];

/**
 * A line break shows as a line break (the view renders with `breaks`), and an empty line inside
 * a block is written as a line holding only `<br>` (two newlines in a row would end the paragraph).
 * Not on the first line: a block starting with `<br>` is an HTML block.
 */
export const EMPTY_LINE = '<br>';

/** `<br>` alone on a line after the first: an empty line (the breaks around it are the line's). */
export function isEmptyLine(tokens: { type: string; content: string }[], i: number): boolean {
  const t = tokens[i];
  const next = tokens[i + 1];
  return !!t && t.type === 'html_inline' && t.content === EMPTY_LINE && tokens[i - 1]?.type === 'softbreak' && (!next || next.type === 'softbreak');
}

/** Two line breaks in a row get the empty line between them; so does a break at the very end. */
function withEmptyLines(s: string): string {
  return s.replace(/\n(?=\n)/g, `\n${EMPTY_LINE}`).replace(/([^\n])\n$/, `$1\n${EMPTY_LINE}`);
}

const attr = (tok: Token, name: string): string => String(tok.attrGet(name) ?? '');

export function parseInline(text: string): Inline[] {
  const tokens = mdi.parseInline(text, {})[0]?.children ?? [];
  const root: Inline[] = [];
  const stack: Inline[][] = [root];
  const top = () => stack[stack.length - 1]!;
  const kinds: Record<string, MarkKind> = { strong: 'strong', em: 'em', s: 's' };
  const list = tokens as Token[];
  for (let i = 0; i < list.length; i++) {
    const tok = list[i]!;
    // The breaks around an empty line already say it.
    if (isEmptyLine(list, i)) continue;
    const kind = kinds[tok.tag === 'strong' ? 'strong' : tok.tag === 'em' ? 'em' : tok.tag === 's' ? 's' : ''];
    if (kind && tok.nesting === 1) {
      const node: Inline = { t: 'mark', k: kind, m: tok.markup, c: [] };
      top().push(node);
      stack.push(node.c);
      continue;
    }
    if ((kind || tok.type === 'link_close') && tok.nesting === -1) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    switch (tok.type) {
      case 'text':
        top().push({ t: 'text', v: tok.content });
        break;
      case 'text_special':
        top().push({ t: 'raw', src: tok.markup, v: tok.content });
        break;
      case 'softbreak':
        top().push({ t: 'br' });
        break;
      case 'hardbreak':
        // Its source ("  \n" or "\\\n") is not in the token: such a text is not edited rich.
        top().push({ t: 'raw', src: '  \n', v: '\n' });
        break;
      case 'code_inline':
        top().push({ t: 'code', m: tok.markup, v: tok.content });
        break;
      case 'html_inline':
        top().push({ t: 'raw', src: tok.content, v: tok.content });
        break;
      case 'image':
        top().push({ t: 'image', src: attr(tok, 'src'), title: attr(tok, 'title'), alt: tok.content });
        break;
      case 'link_open': {
        const m = tok.markup === 'autolink' || tok.markup === 'linkify' ? tok.markup : '';
        const c: Inline[] = [];
        top().push({ t: 'link', href: attr(tok, 'href'), title: attr(tok, 'title'), m, c });
        stack.push(c);
        break;
      }
      default:
        top().push({ t: 'raw', src: tok.content, v: tok.content });
    }
  }
  return normalizeInline(root);
}

const isWs = (ch: string | undefined) => ch === undefined || /\s/.test(ch);
const isAlnum = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/**
 * Escapes text so it stays text. Level 0: as it is; 1: only what could become markup;
 * 2: every Markdown punctuation character.
 */
function escapeText(v: string, level: number): string {
  if (level === 0) return v;
  if (level === 2) return v.replace(/[\\`*_~[\]<>&!#|]/g, '\\$&');
  let out = '';
  for (let i = 0; i < v.length; i++) {
    const ch = v[i]!;
    const prev = v[i - 1];
    const next = v[i + 1];
    let esc = false;
    if (ch === '\\') esc = next === undefined || /[!-/:-@[-`{-~]/.test(next);
    else if (ch === '*' || ch === '~') esc = !(isWs(prev) && isWs(next) && prev !== undefined && next !== undefined);
    else if (ch === '_') esc = !((isWs(prev) && isWs(next) && prev !== undefined && next !== undefined) || (isAlnum(prev) && isAlnum(next)));
    else if (ch === '`' || ch === '[' || ch === ']') esc = true;
    else if (ch === '<') esc = next !== undefined && /[A-Za-z/!?]/.test(next);
    else if (ch === '&') esc = /^&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(v.slice(i));
    out += esc ? `\\${ch}` : ch;
  }
  return out;
}

function codeSpan(m: string, v: string): string {
  const runs = (v.match(/`+/g) ?? []).map((r) => r.length);
  let fence = m && !runs.includes(m.length) ? m : '`';
  while (runs.includes(fence.length)) fence += '`';
  const pad = /^`|`$/.test(v) || (/^ .*[^ ].* $/.test(v) && v.length > 2) ? ' ' : '';
  return `${fence}${pad}${v}${pad}${fence}`;
}

function destination(u: string): string {
  return /[\s()<>]/.test(u) ? `<${u.replace(/[<>]/g, (c) => `\\${c}`)}>` : u;
}

function titlePart(t: string): string {
  return t ? ` "${t.replace(/"/g, '\\"')}"` : '';
}

function ser(nodes: Inline[], level: number): string {
  let out = '';
  for (const n of nodes) {
    switch (n.t) {
      case 'text':
        out += escapeText(n.v, level);
        break;
      case 'br':
        out += '\n';
        break;
      case 'mark': {
        const m = n.m || DEFAULT_MARK[n.k];
        out += m + ser(n.c, level) + m;
        break;
      }
      case 'code':
        out += codeSpan(n.m, n.v);
        break;
      case 'link':
        if (n.m === 'autolink') out += `<${plainInline(n.c)}>`;
        else if (n.m === 'linkify') out += plainInline(n.c);
        else out += `[${ser(n.c, level)}](${destination(n.href)}${titlePart(n.title)})`;
        break;
      case 'image':
        out += `![${n.alt}](${destination(n.src)}${titlePart(n.title)})`;
        break;
      case 'raw':
        out += n.src;
        break;
    }
  }
  return out;
}

/** Same meaning (which characters wrote a mark doesn't matter here). */
const shape = (nodes: Inline[]): unknown[] =>
  nodes.map((n) => (n.t === 'mark' ? { t: n.t, k: n.k, c: shape(n.c) } : n.t === 'code' ? { t: n.t, v: n.v } : n.t === 'link' ? { ...n, c: shape(n.c) } : n));
const same = (a: Inline[], b: Inline[]) => JSON.stringify(shape(a)) === JSON.stringify(shape(b));

/** The same model with every mark written with the default marker (`*`, `**`, `~~`). */
function defaultMarkers(nodes: Inline[]): Inline[] {
  return nodes.map((n) => (n.t === 'mark' ? { ...n, m: '', c: defaultMarkers(n.c) } : n.t === 'link' ? { ...n, c: defaultMarkers(n.c) } : n));
}

/**
 * The model as Markdown: the least escaping that reads back as the same model; if a mark's own
 * marker no longer works where it is now (`a_i_ b`), the default one.
 */
export function serializeInline(nodes: Inline[]): string {
  const model = normalizeInline(nodes);
  const plainMarks = defaultMarkers(model);
  for (const [m, level] of [[model, 0], [model, 1], [plainMarks, 0], [plainMarks, 1], [plainMarks, 2]] as const) {
    const out = withEmptyLines(ser(m, level));
    if (same(parseInline(out), model)) return out;
  }
  // Nothing reads back exactly (a mark Markdown can't express here): the closest, mildly escaped.
  return withEmptyLines(ser(plainMarks, 1));
}

// ---- formatting a range (the toolbar) ---------------------------------------------------------

/** One shown character (or a code span, line break, kept piece, image) and what it is inside. */
interface Atom {
  leaf: Inline;
  /** Marks and links around it, outermost first; keys say which are the same. */
  wraps: { key: string; node: Inline }[];
  len: number;
}

function atomsOf(nodes: Inline[], wraps: Atom['wraps'] = [], out: Atom[] = [], ids = { n: 0 }): Atom[] {
  for (const n of nodes) {
    if (n.t === 'text') for (const ch of n.v) out.push({ leaf: { t: 'text', v: ch }, wraps, len: ch.length });
    else if (n.t === 'mark') atomsOf(n.c, [...wraps, { key: `${n.k}:${n.m || DEFAULT_MARK[n.k]}`, node: n }], out, ids);
    else if (n.t === 'link') atomsOf(n.c, [...wraps, { key: `link:${ids.n++}`, node: n }], out, ids);
    else out.push({ leaf: n, wraps, len: n.t === 'br' ? 1 : n.t === 'image' ? 0 : n.v.length });
  }
  return out;
}

/** Atoms back into a tree; a wrap that runs longest from a point becomes the outer one. */
function treeOf(atoms: Atom[], open = new Set<string>()): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  while (i < atoms.length) {
    const a = atoms[i]!;
    const todo = a.wraps.filter((w) => !open.has(w.key));
    if (!todo.length) {
      out.push(a.leaf);
      i++;
      continue;
    }
    let best = todo[0]!;
    let bestEnd = i;
    for (const w of todo) {
      let j = i;
      while (j < atoms.length && atoms[j]!.wraps.some((x) => x.key === w.key)) j++;
      if (j > bestEnd) {
        best = w;
        bestEnd = j;
      }
    }
    const inner = treeOf(atoms.slice(i, bestEnd), new Set([...open, best.key]));
    const node = best.node;
    out.push(node.t === 'mark' ? { t: 'mark', k: node.k, m: node.m, c: inner } : node.t === 'link' ? { ...node, c: inner } : node);
    i = bestEnd;
  }
  return out;
}

export type Format = MarkKind | 'code';

/** The atoms a [from, to) range of the shown text covers. */
function inRange(atoms: Atom[], from: number, to: number): Atom[] {
  const out: Atom[] = [];
  let pos = 0;
  for (const a of atoms) {
    const end = pos + a.len;
    if (a.len > 0 ? end > from && pos < to : pos > from && pos < to) out.push(a);
    pos = end;
  }
  return out;
}

const hasMark = (a: Atom, k: MarkKind) => a.wraps.some((w) => w.node.t === 'mark' && w.node.k === k);

/** Whether all of a range of the shown text has a format. */
export function formatActive(nodes: Inline[], from: number, to: number, f: Format): boolean {
  const all = inRange(atomsOf(nodes), from, to).filter((a) => a.leaf.t === 'text' || a.leaf.t === 'code');
  // Spaces don't count (a mark leaves them outside).
  const words = all.filter((a) => a.leaf.t === 'code' || (a.leaf.t === 'text' && a.leaf.v.trim()));
  const sel = words.length ? words : all;
  if (!sel.length) return false;
  return f === 'code' ? sel.every((a) => a.leaf.t === 'code') : sel.every((a) => hasMark(a, f));
}

/** Turns a format on for a range of the shown text, or off if all of it has it. */
export function toggleFormat(nodes: Inline[], from: number, to: number, f: Format): Inline[] {
  const atoms = atomsOf(normalizeInline(nodes));
  const sel = new Set(inRange(atoms, from, to));
  const on = !formatActive(nodes, from, to, f);
  const out: Atom[] = [];
  if (f === 'code') {
    for (let i = 0; i < atoms.length; i++) {
      const a = atoms[i]!;
      if (!sel.has(a)) {
        out.push(a);
        continue;
      }
      if (!on && a.leaf.t === 'code') {
        for (const ch of a.leaf.v) out.push({ leaf: { t: 'text', v: ch }, wraps: a.wraps, len: ch.length });
      } else if (on && a.leaf.t === 'text') {
        // Neighbouring selected characters become one code span.
        const last = out[out.length - 1];
        if (last && last.leaf.t === 'code' && sel.has(atoms[i - 1]!) && atoms[i - 1]!.leaf.t === 'text') {
          last.leaf = { ...last.leaf, v: last.leaf.v + a.leaf.v };
          last.len += a.len;
        } else out.push({ leaf: { t: 'code', m: '', v: a.leaf.v }, wraps: a.wraps, len: a.len });
      } else out.push(a);
    }
  } else {
    let fresh: { key: string; node: Inline } | null = null;
    for (const a of atoms) {
      if (!sel.has(a) || a.leaf.t === 'raw' || a.leaf.t === 'image') {
        out.push(a);
        fresh = null;
        continue;
      }
      if (on) {
        if (hasMark(a, f)) {
          out.push(a);
          continue;
        }
        // One new mark over each selected run.
        fresh ??= { key: `${f}:${DEFAULT_MARK[f]}`, node: { t: 'mark', k: f, m: '', c: [] } };
        out.push({ ...a, wraps: [...a.wraps, fresh] });
      } else out.push({ ...a, wraps: a.wraps.filter((w) => !(w.node.t === 'mark' && w.node.k === f)) });
    }
  }
  return normalizeInline(treeOf(out));
}

/** Whether a text can be edited rich without changing it. */
export function richEditable(text: string): boolean {
  return serializeInline(parseInline(text)) === text;
}

/** What the reader sees (for caret positions): marks and markers left out, a line break is "\n". */
export function plainInline(nodes: Inline[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text' || n.t === 'code' || n.t === 'raw') out += n.v;
    else if (n.t === 'br') out += '\n';
    else if (n.t === 'mark' || n.t === 'link') out += plainInline(n.c);
  }
  return out;
}

/**
 * Tidies a model (from the editor's DOM): neighbouring texts and equal marks merged, empty marks
 * dropped, spaces at a mark's edges moved outside it (`** x**` is not bold in Markdown).
 */
export function normalizeInline(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  const push = (n: Inline) => {
    const last = out[out.length - 1];
    if (n.t === 'text') {
      if (!n.v) return;
      if (last?.t === 'text') last.v += n.v;
      else out.push({ ...n });
      return;
    }
    if (n.t === 'mark' && last?.t === 'mark' && last.k === n.k && (last.m || DEFAULT_MARK[last.k]) === (n.m || DEFAULT_MARK[n.k])) {
      last.c = normalizeInline([...last.c, ...n.c]);
      return;
    }
    out.push(n);
  };
  for (const n0 of nodes) {
    if (n0.t !== 'mark' && n0.t !== 'link') {
      push(n0);
      continue;
    }
    const c = normalizeInline(n0.c);
    if (n0.t === 'link') {
      push({ ...n0, c });
      continue;
    }
    let lead = '';
    let trail = '';
    const first = c[0];
    if (first?.t === 'text') {
      lead = /^\s*/.exec(first.v)![0];
      first.v = first.v.slice(lead.length);
      if (!first.v) c.shift();
    }
    const last = c[c.length - 1];
    if (last?.t === 'text') {
      trail = /\s*$/.exec(last.v)![0];
      last.v = last.v.slice(0, last.v.length - trail.length);
      if (!last.v) c.pop();
    }
    if (lead) push({ t: 'text', v: lead });
    if (c.length) push({ ...n0, c });
    if (trail) push({ t: 'text', v: trail });
  }
  return out;
}
