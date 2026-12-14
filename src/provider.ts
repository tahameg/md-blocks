/**
 * The custom editor: the TextDocument is the truth (save, undo, dirty state and hot exit are VS
 * Code's); the webview shows it as blocks and sends back the edited block list, which is written
 * into the document as the smallest replacement.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Block, isEmptyBlock, parseDoc, serializeDoc } from './shared/blocks';
import { anchorsOf, reconcile } from './shared/reconcile';
import { hash, minimalDiff } from './shared/util';
import type { BlockAttrs, ImageSource, MenuContext, Settings, ToExtension, ToWebview, ViewState } from './shared/protocol';
import { Assets } from './assets';
import { MetaStore } from './store';
import { DEFAULT_PAGE_WIDTH } from './pageWidth';
import { DEFAULT_RAW_SHORTCUT } from './shared/shortcut';

export const VIEW_TYPE = 'mdBlocks.editor';

export class BlockEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly sessions = new Set<Session>();
  /** The last diagram engine load result of any view (for the VS Code test). */
  static diagramStatus: { ok: boolean; error?: string } | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly store: MetaStore,
    private readonly assets: Assets,
  ) {}

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const docDir = vscode.Uri.joinPath(document.uri, '..');
    const roots = [vscode.Uri.joinPath(this.context.extensionUri, 'dist'), docDir, ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri)];
    panel.webview.options = { enableScripts: true, localResourceRoots: roots };
    panel.webview.html = this.html(panel.webview, docDir);
    const session = new Session(document, panel, this.store, this.assets);
    this.sessions.add(session);
    panel.onDidDispose(() => {
      this.sessions.delete(session);
      session.dispose();
    });
  }

  /** A native context menu command: goes to the webview whose menu it was. */
  menu(action: string, ctx: MenuContext): void {
    const s = [...this.sessions].find((x) => x.panel.active) ?? [...this.sessions].find((x) => x.panel.visible);
    s?.post({ type: 'menu', action, ctx });
  }

  activeUri(): vscode.Uri | undefined {
    return [...this.sessions].find((x) => x.panel.active)?.document.uri;
  }

  settingsChanged(): void {
    for (const s of this.sessions) s.post({ type: 'settings', settings: s.settings() });
  }

  /** "Change assets folder": for the active editor's file. */
  async chooseAssetsFolder(uri?: vscode.Uri): Promise<void> {
    const doc = uri ?? this.activeUri() ?? [...this.sessions][0]?.document.uri;
    if (!doc) {
      void vscode.window.showInformationMessage('MD Blocks: open a Markdown file first.');
      return;
    }
    if (await this.assets.choose(doc)) this.settingsChanged();
  }

  private html(webview: vscode.Webview, docDir: vscode.Uri): string {
    const dist = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', f));
    const nonce = Array.from({ length: 24 }, () => Math.random().toString(36)[2]).join('');
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} https: data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<base href="${webview.asWebviewUri(docDir)}/">
<link rel="stylesheet" href="${dist('media/codicon.css')}">
<link rel="stylesheet" href="${dist('media/style.css')}">
</head>
<body data-diagram-src="${dist('diagram.js')}">
<div id="app"></div>
<script nonce="${nonce}" src="${dist('webview.js')}"></script>
</body>
</html>`;
  }
}


class Session {
  private lead = '';
  private eol: '\n' | '\r\n' = '\n';
  private blocks: Block[] = [];
  /** The document text that matches `blocks` (our own edits are not echoed back). */
  private expected = '';
  private fileId: Promise<string>;
  /** Anchors of blocks deleted in this session: an undo brings them back with their old id (and data). */
  private removed: ReturnType<typeof anchorsOf> = [];
  private writes: Promise<unknown> = Promise.resolve();
  private readonly subs: vscode.Disposable[] = [];

  constructor(
    readonly document: vscode.TextDocument,
    readonly panel: vscode.WebviewPanel,
    private readonly store: MetaStore,
    private readonly assets: Assets,
  ) {
    this.parse(document.getText(), []);
    this.fileId = this.store.resolve(this.key(), document.uri.scheme === 'file', this.prints());

    this.subs.push(
      panel.webview.onDidReceiveMessage((m: ToExtension) => void this.receive(m)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document !== document || e.contentChanges.length === 0) return;
        const text = document.getText();
        if (text === this.expected) return;
        this.parse(text, [...anchorsOf(this.blocks), ...this.removed]);
        this.post({ type: 'update', blocks: this.blocks });
      }),
      // A save right after typing: the last edit from the view must be in the file first.
      vscode.workspace.onWillSaveTextDocument((e) => {
        if (e.document !== document) return;
        e.waitUntil(
          this.writes.then(() => {
            const text = serializeDoc({ lead: this.lead, blocks: this.blocks, eol: this.eol });
            const current = document.getText();
            if (text === current) return [];
            this.expected = text;
            const d = minimalDiff(current, text);
            return [vscode.TextEdit.replace(new vscode.Range(document.positionAt(d.start), document.positionAt(d.end)), d.insert)];
          }),
        );
      }),
      vscode.workspace.onDidSaveTextDocument((d) => {
        if (d === document) void this.saveAnchors();
      }),
    );
  }

  dispose(): void {
    for (const s of this.subs) s.dispose();
  }

  post(m: ToWebview): void {
    void this.panel.webview.postMessage(m);
  }

  settings(): Settings {
    return {
      pageWidth: vscode.workspace.getConfiguration('mdBlocks').get<number>('pageWidth', DEFAULT_PAGE_WIDTH),
      rawShortcut: vscode.workspace.getConfiguration('mdBlocks').get<string>('rawModeShortcut', DEFAULT_RAW_SHORTCUT),
      assets: this.assets.label(this.document.uri),
    };
  }

  private key(): string {
    return this.document.uri.scheme === 'file' ? this.document.uri.fsPath : this.document.uri.toString();
  }

  private prints(): string[] {
    return [...new Set(this.blocks.filter((b) => !isEmptyBlock(b)).map((b) => hash(b.src)))];
  }

  private parse(text: string, old: ReturnType<typeof anchorsOf>): void {
    const doc = parseDoc(text);
    reconcile(old, doc.blocks);
    this.lead = doc.lead;
    this.eol = doc.eol;
    this.blocks = doc.blocks;
    this.expected = text;
  }

  private async receive(m: ToExtension): Promise<void> {
    switch (m.type) {
      case 'ready': {
        const id = await this.fileId;
        const meta = await this.store.load(id);
        // Same ids as last time: the stored anchors are matched to the blocks as they are now.
        reconcile(meta.anchors, this.blocks);
        if (!this.document.isDirty) await this.saveAnchors(false);
        this.post({ type: 'init', blocks: this.blocks, attrs: meta.attrs, view: meta.view, settings: this.settings() });
        break;
      }
      case 'edit': {
        const now = new Set(m.blocks.map((b) => b.id));
        const gone = anchorsOf(this.blocks.filter((b) => !now.has(b.id)));
        if (gone.length) this.removed = [...gone, ...this.removed].slice(0, 500);
        this.blocks = m.blocks;
        this.writes = this.writes.then(() => this.write()).catch((e) => console.error('[md-blocks] edit failed', e));
        break;
      }
      case 'attrs': {
        const id = await this.fileId;
        await this.store.update(id, (meta) => {
          if (m.attrs && Object.keys(m.attrs).length) meta.attrs[m.id] = m.attrs;
          else delete meta.attrs[m.id];
        });
        break;
      }
      case 'view': {
        const id = await this.fileId;
        const view: ViewState = m.view;
        await this.store.update(id, (meta) => (meta.view = { ...meta.view, ...view }));
        break;
      }
      case 'openLink':
        await this.openLink(m.href);
        break;
      case 'copy':
        await vscode.env.clipboard.writeText(m.text);
        break;
      case 'image': {
        let url: string | undefined;
        try {
          url = await this.addImage(m.source);
        } catch (e) {
          void vscode.window.showErrorMessage(`MD Blocks: could not add the image: ${e instanceof Error ? e.message : String(e)}`);
        }
        this.post({ type: 'image', id: m.id, url });
        // The first image may have set the assets folder.
        this.post({ type: 'settings', settings: this.settings() });
        break;
      }
      case 'diagramStatus':
        BlockEditorProvider.diagramStatus = { ok: m.ok, error: m.error };
        if (!m.ok) console.error('[md-blocks] diagram engine:', m.error);
        break;
      case 'undo':
      case 'redo':
        await this.writes; // the edit being undone must have reached the document
        await vscode.commands.executeCommand(m.type);
        break;
      case 'assetsFolder':
        if (await this.assets.choose(this.document.uri)) this.post({ type: 'settings', settings: this.settings() });
        break;
    }
  }

  private async addImage(source: ImageSource): Promise<string | undefined> {
    const doc = this.document.uri;
    switch (source.kind) {
      case 'pick':
        return this.assets.pick(doc);
      case 'data':
        return this.assets.add(doc, source.name, Buffer.from(source.data, 'base64'));
      case 'uri':
        return this.assets.copy(doc, vscode.Uri.parse(source.uri));
    }
  }

  private async write(): Promise<void> {
    const text = serializeDoc({ lead: this.lead, blocks: this.blocks, eol: this.eol });
    this.expected = text;
    const current = this.document.getText();
    if (current === text) return;
    const d = minimalDiff(current, text);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(this.document.uri, new vscode.Range(this.document.positionAt(d.start), this.document.positionAt(d.end)), d.insert);
    await vscode.workspace.applyEdit(edit);
  }

  /** On save: remember the blocks as they are in the file now, so the next open finds the same ids. */
  private async saveAnchors(prune = true): Promise<void> {
    if (this.document.getText() !== this.expected) return;
    const id = await this.fileId;
    const anchors = anchorsOf(this.blocks);
    const keep = new Set([...anchors, ...this.removed].map((a) => a.id));
    await this.store.update(id, (meta) => {
      meta.anchors = anchors;
      // On save: data of blocks that are gone (and can't come back with an undo) is dropped.
      if (prune) for (const k of Object.keys(meta.attrs)) if (!keep.has(k)) delete meta.attrs[k];
    });
    if (this.document.uri.scheme === 'file') await this.store.touch(id, this.key(), this.prints());
  }

  private async openLink(href: string): Promise<void> {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      await vscode.env.openExternal(vscode.Uri.parse(href));
      return;
    }
    const [file = '', frag] = href.split('#');
    if (!file) return;
    const base = path.dirname(this.document.uri.fsPath);
    const target = vscode.Uri.file(path.resolve(base, decodeURIComponent(file)));
    await vscode.commands.executeCommand('vscode.open', target);
    void frag;
  }
}

export type { BlockAttrs };
