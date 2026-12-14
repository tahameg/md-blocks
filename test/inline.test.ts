import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TEXTUAL, parseDoc } from '../src/shared/blocks';
import { blockText } from '../src/shared/codec';
import { Format, Inline, formatActive, normalizeInline, parseInline, plainInline, richEditable, serializeInline, toggleFormat } from '../src/shared/inline';
import { formatShortcut, matchesShortcut, parseShortcut } from '../src/shared/shortcut';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

describe('inline Markdown model', () => {
  it('keeps every marker as written', () => {
    for (const t of [
      'plain text',
      '**bold** and *it* and __b__ _i_',
      '~~del~~ `code` ``a`b``',
      '[link](https://x.com "T") <https://a.b> https://c.d/x_y',
      'snake_case 5 * 3 a*b',
      'a\\*b &amp; <kbd>x</kbd>',
      '![alt](p.png)',
      'two\nlines',
      'İstanbul [ref][x] ***both***',
    ]) {
      expect(richEditable(t), t).toBe(true);
      expect(serializeInline(parseInline(t))).toBe(t);
    }
  });

  it('texts it would change are not edited rich', () => {
    for (const t of ['hard\\\nbreak', '[a](u \'t\')', '` a `']) expect(richEditable(t), t).toBe(false);
  });

  it('every text block of the fixture: rich only when nothing changes', () => {
    const doc = parseDoc(fx('nasty.md'));
    let rich = 0;
    for (const b of doc.blocks.filter((x) => TEXTUAL.has(x.type))) {
      const text = blockText(b);
      if (richEditable(text)) {
        rich++;
        expect(serializeInline(parseInline(text))).toBe(text);
      }
    }
    expect(rich).toBeGreaterThan(5);
  });

  it('typed markup characters stay text', () => {
    expect(serializeInline([{ t: 'text', v: '*hi* and `x` and [a](b)' }])).toBe('\\*hi\\* and \\`x\\` and \\[a\\](b)');
    expect(serializeInline([{ t: 'text', v: 'snake_case 5 * 3' }])).toBe('snake_case 5 * 3');
  });

  it('spaces at the edges of a mark go outside it; equal marks merge', () => {
    const m: Inline[] = [
      { t: 'mark', k: 'strong', m: '', c: [{ t: 'text', v: ' word ' }] },
      { t: 'text', v: 'x' },
      { t: 'mark', k: 'em', m: '', c: [{ t: 'text', v: 'a' }] },
      { t: 'mark', k: 'em', m: '', c: [{ t: 'text', v: 'b' }] },
      { t: 'mark', k: 's', m: '', c: [] },
    ];
    expect(serializeInline(m)).toBe(' **word** x*ab*');
    expect(normalizeInline(m)).toHaveLength(4);
  });

  it('code spans pick a fence that fits', () => {
    expect(serializeInline([{ t: 'code', m: '', v: 'a`b' }])).toBe('``a`b``');
    expect(serializeInline([{ t: 'code', m: '', v: '`x' }])).toBe('`` `x ``');
  });

  it('plain text for caret positions', () => {
    expect(plainInline(parseInline('**a** [b](u) `c`\nd &amp;'))).toBe('a b c\nd &');
  });
});

describe('line breaks and empty lines', () => {
  const br: Inline = { t: 'br' };
  const tx = (v: string): Inline => ({ t: 'text', v });

  it('an empty line is written as a line holding only <br>', () => {
    expect(serializeInline([tx('a'), br, br, tx('b')])).toBe('a\n<br>\nb');
    expect(serializeInline([tx('a'), br, br, br, tx('b')])).toBe('a\n<br>\n<br>\nb');
    // a break at the end leaves an empty last line
    expect(serializeInline([tx('a'), br])).toBe('a\n<br>');
    expect(serializeInline([tx('a'), br, tx('b')])).toBe('a\nb');
  });

  it('reads back as the same breaks, and such texts are edited rich', () => {
    for (const t of ['a\n<br>\nb', 'a\n<br>\n<br>\nb', 'a\n<br>', '**a\n<br>\nb**']) {
      expect(richEditable(t), t).toBe(true);
      expect(serializeInline(parseInline(t))).toBe(t);
    }
    expect(parseInline('a\n<br>\nb')).toEqual([tx('a'), br, br, tx('b')]);
  });

  it('<br> elsewhere stays as written', () => {
    expect(parseInline('a<br>b')).toEqual([tx('a'), { t: 'raw', src: '<br>', v: '<br>' }, tx('b')]);
    expect(parseInline('<br>\nb')[0]).toEqual({ t: 'raw', src: '<br>', v: '<br>' });
    // typed by the user, it stays text
    expect(serializeInline([tx('a'), br, tx('<br>'), br, tx('b')])).not.toBe('a\n<br>\nb');
  });
});

describe('shortcuts', () => {
  it('parses, matches and shows', () => {
    const s = parseShortcut('ctrl+shift+r')!;
    expect(matchesShortcut(s, { key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false })).toBe(true);
    expect(matchesShortcut(s, { key: 'r', code: 'KeyR', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false })).toBe(false);
    expect(formatShortcut(s)).toBe('Ctrl+Shift+R');
    expect(formatShortcut(parseShortcut('Alt + M')!)).toBe('Alt+M');
    expect(parseShortcut('ctrl+shift')).toBeNull();
    expect(parseShortcut('hyper+x')).toBeNull();
    const f = parseShortcut('cmd+alt+f2')!;
    expect(matchesShortcut(f, { key: 'F2', code: 'F2', ctrlKey: false, shiftKey: false, altKey: true, metaKey: true })).toBe(true);
  });
});

describe('editing a model', () => {
  it('a new bold next to an old one merges', () => {
    const m: Inline[] = [
      { t: 'mark', k: 'strong', m: '**', c: [{ t: 'text', v: 'a' }] },
      { t: 'mark', k: 'strong', m: '', c: [{ t: 'text', v: 'b' }] },
    ];
    expect(serializeInline(m)).toBe('**ab**');
  });
  it('an unchanged text keeps its markers', () => {
    const t = '__b__ and _i_ and ``c``';
    expect(serializeInline(parseInline(t))).toBe(t);
  });
});

describe('a mark whose marker no longer works', () => {
  it('a_i_ b keeps its italic with *', () => {
    expect(serializeInline([{ t: 'text', v: 'a' }, { t: 'mark', k: 'em', m: '_', c: [{ t: 'text', v: 'i' }] }, { t: 'text', v: ' b' }])).toBe('a*i* b');
  });
  it('never escapes the whole text', () => {
    expect(serializeInline([{ t: 'text', v: 'x' }, { t: 'mark', k: 'strong', m: '__', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: '! [y]' }])).toBe('x**b**! [y]');
  });
});

describe('toolbar formats', () => {
  const fmt = (t: string, a: number, b: number, f: Format) => serializeInline(toggleFormat(parseInline(t), a, b, f));
  it('bold on and off', () => {
    expect(fmt('Bu bir paragraf', 0, 2, 'strong')).toBe('**Bu** bir paragraf');
    expect(fmt('**Bu** bir paragraf', 0, 2, 'strong')).toBe('Bu bir paragraf');
    expect(fmt('Bu **bir** paragraf', 0, 6, 'strong')).toBe('**Bu bir** paragraf');
    expect(fmt('a **b** c', 0, 5, 'strong')).toBe('**a b c**');
  });
  it('italic inside bold keeps the nesting', () => {
    expect(fmt('*a **b** c*', 0, 1, 'em')).toBe('a ***b** c*');
    expect(fmt('**ab**', 1, 2, 'em')).toBe('**a*b***');
  });
  it('code and strikethrough', () => {
    expect(fmt('say hi now', 4, 6, 'code')).toBe('say `hi` now');
    expect(fmt('say `hi` now', 4, 6, 'code')).toBe('say hi now');
    expect(fmt('old text', 0, 3, 's')).toBe('~~old~~ text');
  });
  it('links keep their text formatted', () => {
    expect(fmt('see [the docs](u) now', 4, 12, 'strong')).toBe('see [**the docs**](u) now');
  });
  it('active state', () => {
    expect(formatActive(parseInline('**ab** c'), 0, 2, 'strong')).toBe(true);
    expect(formatActive(parseInline('**ab** c'), 0, 4, 'strong')).toBe(false);
  });
});

describe('toolbar over a selection with spaces', () => {
  it('a bold word selected with its space counts as bold', () => {
    expect(formatActive(parseInline('**Bu** bir'), 0, 3, 'strong')).toBe(true);
    expect(serializeInline(toggleFormat(parseInline('**Bu** bir'), 0, 3, 'strong'))).toBe('Bu bir');
  });
});
