/**
 * The assets folder: where images added in the editor are copied. One per workspace folder, always
 * inside it (the webview can only show files from the opened folders), kept in the
 * `mdBlocks.assetsFolder` setting relative to the workspace folder.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { assetsPath, cleanName, pathToUrl } from './shared/image';

const KEY = 'assetsFolder';
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'];

export class Assets {
  /** The folder picker that is open (several images at once ask only once). */
  private asking: Promise<vscode.Uri | undefined> | undefined;
  /** Copies run one after the other, so two files never get the same free name. */
  private copies: Promise<unknown> = Promise.resolve();

  /** The opened folder that holds the document (images can only go there). */
  private workspaceFolder(doc: vscode.Uri): vscode.WorkspaceFolder | undefined {
    return doc.scheme === 'file' ? vscode.workspace.getWorkspaceFolder(doc) : undefined;
  }

  /** The chosen assets folder for a document, if any (a setting that leaves the folder is ignored). */
  folder(doc: vscode.Uri): vscode.Uri | undefined {
    const ws = this.workspaceFolder(doc);
    if (!ws) return undefined;
    const value = vscode.workspace.getConfiguration('mdBlocks', ws.uri).get<string>(KEY, '');
    const rel = value.trim() ? assetsPath(value) : null;
    return rel ? vscode.Uri.joinPath(ws.uri, rel) : undefined;
  }

  /** The assets folder as shown to the user. */
  label(doc: vscode.Uri): string | null {
    const f = this.folder(doc);
    const ws = this.workspaceFolder(doc);
    if (!f || !ws) return null;
    const rel = path.relative(ws.uri.fsPath, f.fsPath).split(path.sep).join('/');
    return (rel || '.') + '/';
  }

  /** Asks for the assets folder (first image, or "change"). Undefined = cancelled. */
  choose(doc: vscode.Uri): Promise<vscode.Uri | undefined> {
    this.asking ??= this.ask(doc).finally(() => (this.asking = undefined));
    return this.asking;
  }

  /** Saves a folder (a path inside the document's workspace folder) as the assets folder. */
  async set(doc: vscode.Uri, rel: string): Promise<vscode.Uri | undefined> {
    const ws = this.workspaceFolder(doc);
    const clean = assetsPath(rel);
    if (!ws || !clean) return undefined;
    await vscode.workspace.getConfiguration('mdBlocks', ws.uri).update(KEY, clean, vscode.ConfigurationTarget.WorkspaceFolder);
    return vscode.Uri.joinPath(ws.uri, clean);
  }

  private async ask(doc: vscode.Uri): Promise<vscode.Uri | undefined> {
    const ws = this.workspaceFolder(doc);
    if (!ws) {
      void vscode.window.showWarningMessage(
        doc.scheme === 'file'
          ? 'MD Blocks: to add images, open the folder that holds this file (File > Open Folder). The assets folder must be inside it.'
          : 'MD Blocks: save the file in an opened folder first, then add images.',
      );
      return undefined;
    }
    const current = this.label(doc);
    type Item = vscode.QuickPickItem & { rel?: string; action?: 'new' | 'browse' };
    const dirs = await listFolders(ws.uri);
    const items: Item[] = [
      { label: '$(new-folder) New folder…', action: 'new', alwaysShow: true },
      { label: '$(folder-opened) Browse…', action: 'browse', alwaysShow: true },
      { label: `Folders in ${ws.name}`, kind: vscode.QuickPickItemKind.Separator },
      { label: `$(root-folder) ${ws.name}`, rel: '.', description: current === './' ? 'current' : 'the workspace folder itself' },
      ...dirs.map((d) => ({ label: `$(folder) ${d}/`, rel: d, description: current === `${d}/` ? 'current' : undefined })),
    ];
    const pick = await vscode.window.showQuickPick(items, {
      title: `Assets folder for images in "${ws.name}"`,
      placeHolder: 'Where should added images be copied? (a folder inside the opened folder)',
      matchOnDescription: true,
    });
    if (!pick) return undefined;
    if (pick.rel) return this.set(doc, pick.rel);
    if (pick.action === 'new') {
      const rel = await vscode.window.showInputBox({
        title: `New assets folder in "${ws.name}"`,
        prompt: `A path inside ${ws.uri.fsPath}`,
        value: current?.replace(/\/$/, '') ?? 'assets',
        validateInput: (v) => (v.trim() && assetsPath(v) ? undefined : 'A folder inside the opened folder, like assets or docs/images'),
      });
      return rel ? this.set(doc, rel) : undefined;
    }
    // Browse: the system dialog can go anywhere, so a folder outside is refused (and asked again).
    for (;;) {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        defaultUri: this.folder(doc) ?? ws.uri,
        openLabel: 'Use as Assets Folder',
        title: `Assets folder for images (inside ${ws.uri.fsPath})`,
      });
      const uri = picked?.[0];
      if (!uri) return undefined;
      const rel = path.relative(ws.uri.fsPath, uri.fsPath);
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) return this.set(doc, rel.split(path.sep).join('/') || '.');
      const again = await vscode.window.showErrorMessage(
        `MD Blocks: the assets folder must be inside the opened folder ${ws.uri.fsPath}.`,
        'Choose Again',
      );
      if (again !== 'Choose Again') return undefined;
    }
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
    const files = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectMany: false,
      defaultUri: this.workspaceFolder(doc)?.uri,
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

const SKIP = new Set(['node_modules', 'dist', 'out', 'build', 'target', '__pycache__']);

/** Folders inside a workspace folder (a few levels deep, no hidden or build folders), as '/' paths. */
async function listFolders(root: vscode.Uri, depth = 3, max = 400): Promise<string[]> {
  const out: string[] = [];
  let level: string[] = [''];
  for (let d = 0; d < depth && level.length && out.length < max; d++) {
    const next: string[] = [];
    for (const rel of level) {
      let entries: [string, vscode.FileType][];
      try {
        entries = await vscode.workspace.fs.readDirectory(rel ? vscode.Uri.joinPath(root, rel) : root);
      } catch {
        continue;
      }
      for (const [name, type] of entries.sort((a, b) => a[0].localeCompare(b[0]))) {
        if (!(type & vscode.FileType.Directory) || name.startsWith('.') || SKIP.has(name)) continue;
        const p = rel ? `${rel}/${name}` : name;
        out.push(p);
        next.push(p);
        if (out.length >= max) break;
      }
    }
    level = next;
  }
  return out.sort((a, b) => a.localeCompare(b));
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
