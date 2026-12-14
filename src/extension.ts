import * as vscode from 'vscode';
import menus from '../menus.json';
import { Assets } from './assets';
import { BlockEditorProvider, VIEW_TYPE } from './provider';
import { MetaStore } from './store';
import { choosePageWidth } from './pageWidth';
import type { MenuContext } from './shared/protocol';

export function activate(context: vscode.ExtensionContext): void {
  const store = new MetaStore(context.globalStorageUri.fsPath);
  const assets = new Assets();
  const provider = new BlockEditorProvider(context, store, assets);

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false,
    }),

    // Native context menu entries: forwarded to the webview that showed the menu.
    ...[...new Set(menus.commands.map((m) => m.action))].map((action) =>
      vscode.commands.registerCommand(`mdBlocks.menu.${action}`, (ctx: MenuContext) => provider.menu(action, ctx ?? {})),
    ),

    vscode.commands.registerCommand('mdBlocks.openAsText', (uri?: vscode.Uri) => {
      const target = uri ?? provider.activeUri();
      if (target) void vscode.commands.executeCommand('vscode.openWith', target, 'default');
    }),
    vscode.commands.registerCommand('mdBlocks.pageWidth', () => choosePageWidth()),
    vscode.commands.registerCommand('mdBlocks.openAsBlocks', (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) void vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE);
    }),

    // Internal (not in the palette): for the VS Code test.
    vscode.commands.registerCommand('mdBlocks._diagramStatus', () => BlockEditorProvider.diagramStatus),
    vscode.commands.registerCommand('mdBlocks.chooseAssetsFolder', (uri?: vscode.Uri) => provider.chooseAssetsFolder(uri)),

    vscode.workspace.onDidRenameFiles((e) => {
      for (const f of e.files) if (f.oldUri.scheme === 'file') void store.rename(f.oldUri.fsPath, f.newUri.fsPath);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('mdBlocks')) provider.settingsChanged();
    }),
  );
}

export function deactivate(): void {}
