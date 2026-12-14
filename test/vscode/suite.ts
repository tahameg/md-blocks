/**
 * Runs inside a real VS Code (scripts/test-vscode.mjs, a throw-away profile): opens a Markdown file in
 * MD Blocks and checks that the webview loaded (it registers its blocks in the local store), that
 * opening changed nothing in the file, and that an outside edit is taken in.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Assets } from '../../src/assets';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, fn: () => T | undefined | false, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await wait(100);
  }
}

export async function run(): Promise<void> {
  const out: string[] = [];
  const ok = (name: string, cond: boolean) => {
    out.push(`${cond ? 'PASS' : 'FAIL'} ${name}`);
    if (!cond) throw new Error(`${name}\n${out.join('\n')}`);
  };
  const dir = process.env.MDB_TEST_DIR!;
  const file = path.join(dir, 'doc.md');
  const original = readFileSync(path.join(__dirname, '..', '..', 'test', 'fixtures', 'nasty.md'), 'utf8');
  writeFileSync(file, original);

  try {
    const uri = vscode.Uri.file(file);
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdBlocks.editor');
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    ok('opens in the MD Blocks editor', tab?.input instanceof vscode.TabInputCustom && tab.input.viewType === 'mdBlocks.editor');

    // The webview says "ready" → the extension stores the block anchors.
    const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { publisher: string; name: string };
    const store = path.join(process.env.MDB_USER_DATA!, 'User', 'globalStorage', `${pkg.publisher}.${pkg.name}`);
    const meta = await until('anchors stored (webview loaded)', () => {
      const files = path.join(store, 'files');
      if (!existsSync(files)) return undefined;
      for (const f of readdirSync(files)) {
        const m = JSON.parse(readFileSync(path.join(files, f), 'utf8')) as { anchors: unknown[] };
        if (m.anchors.length) return m;
      }
      return undefined;
    });
    ok(`webview loaded, ${meta.anchors.length} blocks registered`, meta.anchors.length > 20);

    const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === file)!;
    await wait(500);
    ok('opening changed nothing', !doc.isDirty && doc.getText() === original && readFileSync(file, 'utf8') === original);

    const index = JSON.parse(readFileSync(path.join(store, 'index.json'), 'utf8')) as { files: Record<string, { path: string }> };
    ok('file registered by path', Object.values(index.files).some((e) => e.path === file));

    const commands = await vscode.commands.getCommands(true);
    ok('the page width command is registered', commands.includes('mdBlocks.pageWidth'));
    ok('the page is 1200 px wide by default', vscode.workspace.getConfiguration('mdBlocks').get('pageWidth') === 1200);

    // An edit from outside (another editor, git…) reaches the view without errors.
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(0, 0), '# Added outside\n\n');
    ok('outside edit applies', await vscode.workspace.applyEdit(edit));
    await doc.save();
    await wait(500);
    const meta2 = JSON.parse(readFileSync(path.join(store, 'files', readdirSync(path.join(store, 'files'))[0]!), 'utf8')) as { anchors: { head: string }[] };
    ok('anchors follow the saved file', meta2.anchors[0]?.head === '# Added outside');

    // Rename: the file keeps its id.
    const renamed = vscode.Uri.file(path.join(dir, 'renamed.md'));
    const we = new vscode.WorkspaceEdit();
    we.renameFile(uri, renamed);
    await vscode.workspace.applyEdit(we);
    await wait(500);
    const index2 = JSON.parse(readFileSync(path.join(store, 'index.json'), 'utf8')) as { files: Record<string, { path: string }> };
    ok('rename moves the entry', Object.values(index2.files).some((e) => e.path === renamed.fsPath));

    // Images: copied into the workspace's assets folder (a setting), never overwriting another file.
    const folder = vscode.workspace.workspaceFolders?.[0];
    ok('a workspace folder is open', !!folder);
    await vscode.workspace.getConfiguration('mdBlocks', folder!.uri).update('assetsFolder', 'pics', vscode.ConfigurationTarget.WorkspaceFolder);
    const assets = new Assets();
    const notes = vscode.Uri.file(path.join(dir, 'notes', 'n.md'));
    ok('assets folder label', assets.label(notes) === 'pics/');
    // Only folders inside the opened folder: a setting that leaves it is ignored.
    await vscode.workspace.getConfiguration('mdBlocks', folder!.uri).update('assetsFolder', '../outside', vscode.ConfigurationTarget.WorkspaceFolder);
    ok('an assets folder outside the opened folder is ignored', assets.folder(notes) === undefined);
    ok('set() refuses a folder outside', (await assets.set(notes, '../outside')) === undefined);
    ok('set() takes a folder inside', (await assets.set(notes, './pics/')) !== undefined && assets.label(notes) === 'pics/');
    ok('a file outside the opened folder gets no assets folder', assets.folder(vscode.Uri.file('/tmp/elsewhere/x.md')) === undefined);
    const u1 = await assets.add(notes, 'my pic.png', new Uint8Array([1, 2, 3]));
    const u2 = await assets.add(notes, 'my pic.png', new Uint8Array([4, 5]));
    const u3 = await assets.add(notes, 'my pic.png', new Uint8Array([1, 2, 3]));
    ok(`image urls relative to the file (${u1}, ${u2}, ${u3})`, u1 === '../pics/my%20pic.png' && u2 === '../pics/my%20pic-1.png' && u3 === u1);
    ok('image bytes copied', readFileSync(path.join(dir, 'pics', 'my pic-1.png')).equals(Buffer.from([4, 5])));
    const [c1, c2] = await Promise.all([assets.add(notes, 'same.png', new Uint8Array([7])), assets.add(notes, 'same.png', new Uint8Array([8]))]);
    ok(
      `images added at once get their own files (${c1}, ${c2})`,
      c1 !== c2 &&
        readFileSync(path.join(dir, 'pics', 'same.png')).equals(Buffer.from([7])) &&
        readFileSync(path.join(dir, 'pics', 'same-1.png')).equals(Buffer.from([8])),
    );

    // A diagram: the file opens, the webview registers a diagram block, nothing in the file changes.
    const dgFile = path.join(dir, 'diagram.md');
    const dgText = '# D\n\n```mermaid\nflowchart TD\n  A --> B\n```\n';
    writeFileSync(dgFile, dgText);
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(dgFile), 'mdBlocks.editor');
    await until('diagram block registered', () => {
      for (const f of readdirSync(path.join(store, 'files'))) {
        const m = JSON.parse(readFileSync(path.join(store, 'files', f), 'utf8')) as { anchors: { type: string }[] };
        if (m.anchors.some((x) => x.type === 'diagram')) return true;
      }
      return undefined;
    });
    let status: { ok: boolean; error?: string } | undefined;
    for (let i = 0; i < 150 && !status; i++) {
      status = await vscode.commands.executeCommand<{ ok: boolean; error?: string } | undefined>('mdBlocks._diagramStatus');
      if (!status) await wait(100);
    }
    ok(`the diagram engine loads in the webview (${status ? (status.ok ? 'ok' : status.error) : 'no status'})`, !!status?.ok);
    await wait(500);
    ok('a diagram file opens unchanged', readFileSync(dgFile, 'utf8') === dgText);

    // Ctrl+Z on the diagram canvas runs VS Code's undo command for the custom editor's document.
    const dgDoc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === dgFile)!;
    const add = new vscode.WorkspaceEdit();
    add.insert(dgDoc.uri, new vscode.Position(0, 0), 'x');
    await vscode.workspace.applyEdit(add);
    await wait(300);
    await vscode.commands.executeCommand('undo');
    await wait(500);
    ok('the undo command reverts an edit while MD Blocks is the active editor', dgDoc.getText() === dgText);
  } catch (e) {
    // A timeout or an error is a failure too (not only a failed check).
    if (!String(e).includes('\n')) out.push(`FAIL ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  } finally {
    writeFileSync(path.join(dir, 'result.txt'), out.join('\n') + '\n');
  }
}
