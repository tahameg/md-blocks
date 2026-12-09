import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDoc, serializeDoc, Block } from '../src/shared/blocks';
import { blockText, setBlockText, newBlockSrc, convertSrc, todoChecked, setTodoChecked, codeLang, setCodeLang } from '../src/shared/codec';
import { parseTable, tableToSrc, emptyTable } from '../src/shared/table';
import { anchorsOf, reconcile } from '../src/shared/reconcile';
import { minimalDiff } from '../src/shared/util';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
let n = 0;
const ids = () => `id${n++}`;

describe('round trip', () => {
  for (const name of ['nasty.md', 'crlf.md']) {
    it(`parse + serialize is byte-identical: ${name}`, () => {
      const src = fx(name);
      expect(serializeDoc(parseDoc(src))).toBe(src);
    });
  }
  it('edge inputs', () => {
    for (const s of ['', '\n', '\n\n', 'x', 'x\n', '\n\nx\n\n', '# h', '- a\n- b', '|a|\n|-|', '---', '---\nfoo']) {
      expect(serializeDoc(parseDoc(s))).toBe(s);
    }
  });
  it('types', () => {
    const d = parseDoc(fx('nasty.md'));
    expect(d.blocks.map((b) => b.type)).toMatchInlineSnapshot(`
      [
        "raw",
        "h1",
        "h2",
        "paragraph",
        "bullet",
        "bullet",
        "bullet",
        "todo",
        "todo",
        "numbered",
        "numbered",
        "numbered",
        "quote",
        "code",
        "code",
        "raw",
        "raw",
        "table",
        "divider",
        "raw",
        "paragraph",
        "paragraph",
      ]
    `);
  });
  it('every block text round-trips through its codec', () => {
    const d = parseDoc(fx('nasty.md'));
    for (const b of d.blocks) expect(setBlockText(b, blockText(b))).toBe(b.src);
  });
});

describe('codec', () => {
  const blk = (type: Block['type'], src: string): Block => ({ id: 'x', type, src });
  it('list items', () => {
    const b = blk('bullet', '- item two\n  continued line\n  - nested child');
    expect(blockText(b)).toBe('item two\ncontinued line\n- nested child');
    expect(setBlockText(b, 'new\nmore')).toBe('- new\n  more');
    const t = blk('todo', '- [ ] todo open');
    expect(blockText(t)).toBe('todo open');
    expect(todoChecked(t)).toBe(false);
    expect(setTodoChecked(t, true)).toBe('- [x] todo open');
    expect(setBlockText(t, '')).toBe('- [ ]');
    const o = blk('numbered', '3) paren');
    expect(newBlockSrc('numbered', 'next', { like: o, number: 4 })).toBe('4) next');
  });
  it('headings, quotes, code', () => {
    expect(blockText(blk('h1', '# Heading one #'))).toBe('Heading one');
    expect(setBlockText(blk('h2', 'Setext\n---'), 'New')).toBe('## New');
    expect(blockText(blk('quote', '> a\n> > b\nlazy'))).toBe('a\n> b\nlazy');
    const c = blk('code', '```js\nconst a = 1;\n```');
    expect(blockText(c)).toBe('const a = 1;');
    expect(codeLang(c)).toBe('js');
    expect(setCodeLang(c, 'ts')).toBe('```ts\nconst a = 1;\n```');
    expect(setBlockText(c, 'x\n```\ny')).toBe('````js\nx\n```\ny\n````');
    expect(convertSrc(blk('paragraph', 'hello'), 'h2')).toBe('## hello');
    expect(convertSrc(blk('bullet', '- hello'), 'todo')).toBe('- [ ] hello');
  });
});

describe('table', () => {
  const src = '| Name | Age | Note |\n|:-----|----:|:----:|\n| Ali  | 30  | a \\| b |\n| Ayşe | 25 |';
  it('parses cells, escapes and alignment', () => {
    const m = parseTable(src);
    expect(m.header).toEqual(['Name', 'Age', 'Note']);
    expect(m.align).toEqual(['left', 'right', 'center']);
    expect(m.rows).toEqual([['Ali', '30', 'a | b'], ['Ayşe', '25', '']]);
  });
  it('one cell edit changes one line (compact table)', () => {
    const m = parseTable(src);
    m.rows[1]![0] = 'Zeynep';
    const out = tableToSrc(m, src).split('\n');
    const old = src.split('\n');
    expect(out.filter((l, i) => l !== old[i])).toHaveLength(1);
    expect(parseTable(out.join('\n')).rows[1]).toEqual(['Zeynep', '25', '']);
  });
  it('aligned table stays aligned', () => {
    const pretty = tableToSrc({ header: ['a', 'b'], align: [null, null], rows: [['1', '2']] });
    expect(pretty).toBe('| a   | b   |\n| --- | --- |\n| 1   | 2   |');
    const m = parseTable(pretty);
    m.rows[0]![0] = 'long value';
    expect(tableToSrc(m, pretty)).toBe('| a          | b   |\n| ---------- | --- |\n| long value | 2   |');
    const m2 = parseTable(pretty);
    m2.rows[0]![1] = 'x';
    expect(tableToSrc(m2, pretty).split('\n')[0]).toBe('| a   | b   |');
  });
  it('newlines and pipes in cells', () => {
    const m = emptyTable(2, 1);
    m.rows[0] = ['line1\nline2', 'a|b'];
    const s = tableToSrc(m);
    expect(s).toContain('line1<br>line2');
    expect(s).toContain('a\\|b');
    expect(parseTable(s).rows[0]).toEqual(['line1\nline2', 'a|b']);
  });
  it('an empty new table parses back as a table', () => {
    const d = parseDoc(newBlockSrc('table') + '\n');
    expect(d.blocks.map((b) => b.type)).toEqual(['table']);
  });
});

describe('reconcile', () => {
  it('keeps ids through edits, inserts and moves', () => {
    const a = parseDoc('# T\n\npara one\n\npara two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n', ids);
    const anchors = anchorsOf(a.blocks);
    const b = parseDoc('# T\n\nnew para\n\npara one edited\n\npara two\n\n| a | b |\n|---|---|\n| 1 | 3 |\n', ids);
    reconcile(anchors, b.blocks, ids);
    expect(b.blocks[0]!.id).toBe(a.blocks[0]!.id);
    expect(b.blocks[3]!.id).toBe(a.blocks[2]!.id);
    expect(b.blocks[4]!.id).toBe(a.blocks[3]!.id); // table found by header
    expect(new Set(b.blocks.map((x) => x.id)).size).toBe(b.blocks.length);
  });
});

describe('minimalDiff', () => {
  it('replaces only the changed middle', () => {
    expect(minimalDiff('hello world', 'hello brave world')).toEqual({ start: 6, end: 6, insert: 'brave ' });
    const d = minimalDiff('a\r\nb', 'a\r\r\nb');
    const a = 'a\r\nb';
    expect(a.slice(0, d.start) + d.insert + a.slice(d.end)).toBe('a\r\r\nb');
  });
});
