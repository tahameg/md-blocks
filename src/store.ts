/**
 * The local database: viewer-only data per Markdown file, kept in VS Code's global storage
 * (never in the file itself).
 *
 *   <root>/index.json        file id → where the file is and how to recognise it
 *   <root>/files/<id>.json   block anchors, block attributes (colours, table sizes), view state
 *
 * A file is identified by its path; if it is not known by path (renamed or moved outside VS Code),
 * by the same inode on the same device, then by its content (the set of block hashes), among the
 * known files whose old path no longer exists.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { Anchor } from './shared/reconcile';
import type { BlockAttrs, ViewState } from './shared/protocol';

export interface FileEntry {
  path: string;
  ino?: number;
  dev?: number;
  /** Hashes of the file's blocks when last seen (for recognising it by content). */
  prints: string[];
  seen: number;
}

interface Index {
  version: 1;
  files: Record<string, FileEntry>;
}

export interface FileMeta {
  version: 1;
  anchors: Anchor[];
  attrs: Record<string, BlockAttrs>;
  view: ViewState;
}

const emptyMeta = (): FileMeta => ({ version: 1, anchors: [], attrs: {}, view: {} });

export class MetaStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly root: string) {}

  /** Runs read-modify-write steps one at a time (several editors share one store). */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async readJson<T>(file: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8')) as T;
    } catch {
      return fallback;
    }
  }

  private async writeJson(file: string, data: unknown): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 1));
    await fs.rename(tmp, file);
  }

  private indexFile() {
    return path.join(this.root, 'index.json');
  }

  private metaFile(id: string) {
    return path.join(this.root, 'files', `${id}.json`);
  }

  /**
   * The id of the file at `key` (an absolute path, or a URI string for unsaved documents).
   * `prints` = its block hashes now.
   */
  resolve(key: string, isFile: boolean, prints: string[]): Promise<string> {
    return this.serial(async () => {
      const index = await this.readJson<Index>(this.indexFile(), { version: 1, files: {} });
      const st = isFile ? await fs.stat(key).catch(() => undefined) : undefined;
      let id = Object.keys(index.files).find((k) => index.files[k]!.path === key);
      if (!id && isFile) {
        const gone = Object.keys(index.files).filter((k) => !existsSync(index.files[k]!.path));
        if (st) id = gone.find((k) => index.files[k]!.ino === st.ino && index.files[k]!.dev === st.dev);
        if (!id && prints.length >= 2) {
          const mine = new Set(prints);
          let best = 0.5;
          for (const k of gone) {
            const theirs = index.files[k]!.prints;
            const inter = theirs.filter((h) => mine.has(h)).length;
            const score = inter / (mine.size + theirs.length - inter || 1);
            if (score > best) {
              best = score;
              id = k;
            }
          }
        }
      }
      id ??= randomUUID();
      index.files[id] = { path: key, ino: st?.ino, dev: st?.dev, prints: prints.slice(0, 300), seen: Date.now() };
      await this.writeJson(this.indexFile(), index);
      return id;
    });
  }

  /** After a save: remember how the file looks now. */
  touch(id: string, key: string, prints: string[]): Promise<void> {
    return this.serial(async () => {
      const index = await this.readJson<Index>(this.indexFile(), { version: 1, files: {} });
      const st = await fs.stat(key).catch(() => undefined);
      index.files[id] = { path: key, ino: st?.ino, dev: st?.dev, prints: prints.slice(0, 300), seen: Date.now() };
      await this.writeJson(this.indexFile(), index);
    });
  }

  /** A file (or a folder of files) was renamed or moved in VS Code. */
  rename(from: string, to: string): Promise<void> {
    return this.serial(async () => {
      const index = await this.readJson<Index>(this.indexFile(), { version: 1, files: {} });
      let changed = false;
      for (const e of Object.values(index.files)) {
        if (e.path === from || e.path.startsWith(from + path.sep)) {
          e.path = to + e.path.slice(from.length);
          changed = true;
        }
      }
      if (changed) await this.writeJson(this.indexFile(), index);
    });
  }

  load(id: string): Promise<FileMeta> {
    return this.serial(async () => ({ ...emptyMeta(), ...(await this.readJson<Partial<FileMeta>>(this.metaFile(id), {})) }));
  }

  /** Changes part of a file's meta (read-modify-write, so concurrent writers don't lose fields). */
  update(id: string, fn: (meta: FileMeta) => void): Promise<void> {
    return this.serial(async () => {
      const meta = { ...emptyMeta(), ...(await this.readJson<Partial<FileMeta>>(this.metaFile(id), {})) };
      fn(meta);
      await this.writeJson(this.metaFile(id), meta);
    });
  }
}
