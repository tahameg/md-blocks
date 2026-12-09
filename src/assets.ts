/**
 * The assets folder: where images added in the editor are copied. One per workspace folder, kept in
 * the `mdBlocks.assetsFolder` setting (relative to the workspace folder). A file outside any
 * workspace folder keeps its choice in the window's workspace state instead.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { cleanName, pathToUrl } from './shared/image';

const KEY = 'assetsFolder';
const STATE_KEY = 'mdBlocks.assetsFolder';
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'];

interface Scope {
  /** The workspace folder of the document (undefined = none). */
  folder?: vscode.WorkspaceFolder;
  /** The assets folder must be inside this one (the workspace folder, or the document's folder). */
  base: vscode.Uri;
}

export class Assets {
  /** The folder dialog that is open (several images at once ask only once). */
  private asking: Promise<vscode.Uri | undefined> | undefined;
  /** Copies run one after the other, so two files never get the same free name. */
  private copies: Promise<unknown> = Promise.resolve();

  constructor(private readonly state: vscode.Memento) {}

  private scope(doc: vscode.Uri): Scope | undefined {
    if (doc.scheme !== 'file') return undefined;
    const folder = vscode.workspace.getWorkspaceFolder(doc);
    return { folder, base: folder?.uri ?? vscode.Uri.joinPath(doc, '..') };
  }

  /** The chosen assets folder for a document, if any. */
  folder(doc: vscode.Uri): vscode.Uri | undefined {
    const s = this.scope(doc);
    if (!s) return undefined;
    if (s.folder) {
      const rel = vscode.workspace.getConfiguration('mdBlocks', s.folder.uri).get<string>(KEY, '').trim();
      if (!rel) return undefined;
      return path.isAbsolute(rel) ? vscode.Uri.file(rel) : vscode.Uri.joinPath(s.folder.uri, rel);
    }
    const saved = this.state.get<string>(STATE_KEY);
    return saved && inside(s.base.fsPath, saved) ? vscode.Uri.file(saved) : undefined;
  }

  /** The assets folder as shown to the user. */
  label(doc: vscode.Uri): string | null {
    const f = this.folder(doc);
    const s = this.scope(doc);
    if (!f || !s) return null;
    const rel = path.relative(s.base.fsPath, f.fsPath).split(path.sep).join('/');
    return (rel || '.') + '/';
  }

  /** Asks for the assets folder (first image, or "change"). Undefined = cancelled. */
  choose(doc: vscode.Uri): Promise<vscode.Uri | undefined> {
    this.asking ??= this.ask(doc).finally(() => (this.asking = undefined));
    return this.asking;
  }

  private async ask(doc: vscode.Uri): Promise<vscode.Uri | undefined> {
    const s = this.scope(doc);
    if (!s) {
      void vscode.window.showWarningMessage('MD Blocks: save the file first, then add images.');
      return undefined;
    }
    const current = this.folder(doc);
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri: current ?? s.base,
      openLabel: 'Use as Assets Folder',
      title: s.folder ? `Assets folder for images in "${s.folder.name}"` : 'Assets folder for images',
    });
    const uri = picked?.[0];
    if (!uri) return undefined;
    if (!inside(s.base.fsPath, uri.fsPath)) {
      void vscode.window.showErrorMessage(`MD Blocks: the assets folder must be inside ${s.base.fsPath}.`);
      return undefined;
    }
    if (s.folder) {
      const rel = path.relative(s.folder.uri.fsPath, uri.fsPath).split(path.sep).join('/') || '.';
      await vscode.workspace.getConfiguration('mdBlocks', s.folder.uri).update(KEY, rel, vscode.ConfigurationTarget.WorkspaceFolder);
    } else await this.state.update(STATE_KEY, uri.fsPath);
    return uri;
  }

  /** The assets folder, asking for it the first time. */
  async ensure(doc: vscode.Uri): Promise<vscode.Uri | undefined> {
    return this.folder(doc) ?? (await this.choose(doc));
  }

  /** Copies an image into the assets folder; returns the URL for the Markdown (relative to the document). */
  async add(doc: vscode.Uri, name: string, bytes: Uint8Array): Promise<string | undefined> {
    const dir = await this.ensure(doc);
    if (!dir) return undefined;
    const write = this.copies.then(async () => {
      await vscode.workspace.fs.createDirectory(dir);
      const uri = await freeName(dir, cleanName(name), bytes);
      await vscode.workspace.fs.writeFile(uri, bytes);
      return uri;
    });
    this.copies = write.catch(() => undefined);
    const target = await write;
    const rel = path.relative(path.dirname(doc.fsPath), target.fsPath).split(path.sep).join('/');
    return pathToUrl(rel);
  }

  /** Lets the user pick an image file, then copies it. */
  async pick(doc: vscode.Uri): Promise<string | undefined> {
    if (!(await this.ensure(doc))) return undefined;
    const s = this.scope(doc);
    const files = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectMany: false,
      defaultUri: s?.base,
      filters: { Images: IMAGE_EXTS },
      openLabel: 'Add Image',
      title: 'Add an image',
    });
    const file = files?.[0];
    if (!file) return undefined;
    return this.copy(doc, file);
  }

  async copy(doc: vscode.Uri, file: vscode.Uri): Promise<string | undefined> {
    const bytes = await vscode.workspace.fs.readFile(file);
    return this.add(doc, path.basename(file.path), bytes);
  }
}

function inside(base: string, p: string): boolean {
  const rel = path.relative(base, p);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** `name`, or `name-1`, `name-2`…: never overwrites another file (the same bytes are reused). */
async function freeName(dir: vscode.Uri, name: string, bytes: Uint8Array): Promise<vscode.Uri> {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 0; ; i++) {
    const uri = vscode.Uri.joinPath(dir, i ? `${stem}-${i}${ext}` : name);
    let old: Uint8Array;
    try {
      old = await vscode.workspace.fs.readFile(uri);
    } catch {
      return uri;
    }
    if (Buffer.from(old).equals(Buffer.from(bytes))) return uri;
  }
}
