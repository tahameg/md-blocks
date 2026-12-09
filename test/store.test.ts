import { mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MetaStore } from '../src/store';

describe('MetaStore identity', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mdb-'));
  const store = new MetaStore(path.join(dir, 'db'));
  const a = path.join(dir, 'a.md');
  writeFileSync(a, '# hi\n');

  it('same path → same id; attrs persist', async () => {
    const id = await store.resolve(a, true, ['h1', 'h2']);
    expect(await store.resolve(a, true, ['h1', 'h2'])).toBe(id);
    await store.update(id, (m) => (m.attrs.x = { color: 'blue' }));
    expect((await store.load(id)).attrs.x).toEqual({ color: 'blue' });
  });

  it('moved outside VS Code → found by inode', async () => {
    const id = await store.resolve(a, true, ['h1', 'h2']);
    const b = path.join(dir, 'b.md');
    renameSync(a, b);
    expect(await store.resolve(b, true, ['zz'])).toBe(id);
    renameSync(b, a);
    expect(await store.resolve(a, true, ['zz'])).toBe(id);
  });

  it('replaced by a copy (new inode) → found by content', async () => {
    const c = path.join(dir, 'c.md');
    writeFileSync(c, 'x');
    const id = await store.resolve(c, true, ['p1', 'p2', 'p3', 'p4']);
    const d = path.join(dir, 'd.md');
    writeFileSync(d, 'x'); // a different inode
    const { unlinkSync } = await import('node:fs');
    unlinkSync(c);
    expect(await store.resolve(d, true, ['p1', 'p2', 'p3', 'p9'])).toBe(id);
  });

  it('rename in VS Code moves the entry', async () => {
    const e = path.join(dir, 'e.md');
    writeFileSync(e, 'x');
    const id = await store.resolve(e, true, ['q']);
    await store.rename(e, path.join(dir, 'f.md'));
    renameSync(e, path.join(dir, 'f.md'));
    expect(await store.resolve(path.join(dir, 'f.md'), true, ['q'])).toBe(id);
  });
});
