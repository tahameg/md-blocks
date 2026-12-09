import { describe, expect, it } from 'vitest';
import { parseDoc, serializeDoc } from '../src/shared/blocks';
import { convertSrc, newBlockSrc } from '../src/shared/codec';
import { altText, assetsPath, cleanName, imageSrc, parseImage, pathToUrl, setImageAlt, setImageUrl, toDest } from '../src/shared/image';

const types = (s: string) => parseDoc(s).blocks.map((b) => b.type);

describe('image blocks', () => {
  it('a paragraph that is exactly one image is an image block', () => {
    for (const s of [
      '![a](b.png)',
      '![](b.png)',
      '![alt text](assets/my%20pic.png "Title")',
      "![a](b.png 'single')",
      '![a](b.png (paren title))',
      '![a](<path with spaces.png>)',
      '![a \\[x\\]](b.png)',
      '![a](https://example.com/x(1).png)',
      '  ![a](b.png)  ',
    ]) {
      expect(types(s), s).toEqual(['image']);
      expect(serializeDoc(parseDoc(s))).toBe(s);
    }
  });

  it('anything else stays a paragraph', () => {
    for (const s of [
      '[![badge](a.svg)](https://x)',
      '![a][ref]\n\n[ref]: b.png',
      '![a](b.png) ![c](d.png)',
      'see ![a](b.png)',
      '![a](b.png) text',
      '![a](b.png)\n![c](d.png)',
      '![a](b.png\n',
    ]) {
      expect(types(s)[0], s).toBe('paragraph');
      expect(serializeDoc(parseDoc(s))).toBe(s);
    }
  });

  it('keeps its neighbours and separators', () => {
    const s = '# T\n\n![a](b.png)\n\ntext\n';
    expect(types(s)).toEqual(['h1', 'image', 'paragraph']);
    expect(serializeDoc(parseDoc(s))).toBe(s);
  });

  it('parts', () => {
    expect(parseImage('![a b](c.png "t")')).toEqual({ alt: 'a b', dest: 'c.png', title: '"t"' });
    expect(parseImage('![a](<c d.png>)')).toEqual({ alt: 'a', dest: '<c d.png>', title: '' });
    expect(parseImage('text')).toBeNull();
    expect(imageSrc({ alt: 'x', dest: 'y.png', title: '' })).toBe('![x](y.png)');
  });

  it('a new URL keeps the alt text and the title', () => {
    expect(setImageUrl('![cat](old.png "Cat")', 'new.png')).toBe('![cat](new.png "Cat")');
    expect(setImageUrl('', 'https://x/y.png')).toBe('![](https://x/y.png)');
    expect(setImageUrl('', 'a b.png')).toBe('![](<a b.png>)');
  });

  it('destinations and file paths stay valid Markdown', () => {
    expect(toDest('https://x/y.png')).toBe('https://x/y.png');
    expect(toDest('my pic (1).png')).toBe('<my pic (1).png>');
    expect(pathToUrl('assets/my pic (1).png')).toBe('assets/my%20pic%20%281%29.png');
    expect(pathToUrl('../resimler/görsel #2.png')).toBe('../resimler/görsel%20%232.png');
    expect(pathToUrl('a%b.png')).toBe('a%25b.png');
    for (const p of ['assets/my pic (1).png', '../resimler/görsel #2.png', 'a[1].png', 'x%y.png']) {
      const src = setImageUrl('', pathToUrl(p));
      expect(types(src), src).toEqual(['image']);
    }
    for (const u of ['a b.png', 'x(1).png', 'https://e.com/a b (c).png']) {
      const src = setImageUrl('![k](z.png)', u);
      expect(types(src), src).toEqual(['image']);
    }
  });

  it('caption = alt text, escaped', () => {
    const src = setImageAlt('![](a.png)', 'A [big] cat\\dog');
    expect(src).toBe('![A \\[big\\] cat\\\\dog](a.png)');
    expect(types(src)).toEqual(['image']);
    expect(altText(parseImage(src)!.alt)).toBe('A [big] cat\\dog');
    expect(setImageAlt(src, 'A [big] cat\\dog')).toBe(src);
    expect(setImageAlt('![x](a.png "t")', 'line\nbreak')).toBe('![line break](a.png "t")');
  });

  it('an image block without an image writes nothing', () => {
    const d = parseDoc('a\n\nb\n');
    d.blocks.splice(1, 0, { id: 'i', type: 'image', src: '' });
    d.blocks[0]!.sep = undefined;
    expect(serializeDoc(d)).toBe('a\n\nb\n');
    expect(newBlockSrc('image')).toBe('');
    expect(convertSrc({ id: 'x', type: 'paragraph', src: 'hello' }, 'image')).toBe('');
  });

  it('file names', () => {
    expect(cleanName('photo.jpg')).toBe('photo.jpg');
    expect(cleanName('C:\\Users\\me\\a:b?.png')).toBe('a-b-.png');
    expect(cleanName('../../etc/x.png')).toBe('x.png');
    expect(cleanName('')).toBe('image.png');
    expect(cleanName('noext')).toBe('noext.png');
    expect(cleanName('.hidden.png')).toBe('hidden.png');
  });

  it('assets folder paths stay inside the workspace folder', () => {
    expect(assetsPath('assets')).toBe('assets');
    expect(assetsPath(' ./docs//images/ ')).toBe('docs/images');
    expect(assetsPath('docs\\img')).toBe('docs/img');
    expect(assetsPath('.')).toBe('.');
    expect(assetsPath('')).toBe('.');
    for (const bad of ['..', '../x', 'a/../../x', '/abs', 'C:/x', 'c:\\x', '~/x', 'a:b']) expect(assetsPath(bad), bad).toBeNull();
  });
});
