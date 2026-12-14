/** The page width (`mdBlocks.pageWidth`): presets in a quick pick from the editor's title bar. */
import * as vscode from 'vscode';

export const DEFAULT_PAGE_WIDTH = 1200;

const PRESETS: { label: string; width: number }[] = [
  { label: 'Narrow', width: 760 },
  { label: 'Medium', width: 960 },
  { label: 'Wide', width: DEFAULT_PAGE_WIDTH },
  { label: 'Full width', width: 0 },
];

const describe = (w: number): string => (w > 0 ? `${w} px` : 'the whole editor');

export async function choosePageWidth(): Promise<void> {
  const config = vscode.workspace.getConfiguration('mdBlocks');
  const current = config.get<number>('pageWidth', DEFAULT_PAGE_WIDTH);
  type Item = vscode.QuickPickItem & { width?: number };
  const items: Item[] = PRESETS.map((p) => ({
    label: `${p.width === current ? '$(check) ' : ''}${p.label}`,
    description: describe(p.width),
    width: p.width,
  }));
  const custom = !PRESETS.some((p) => p.width === current);
  items.push({ label: `${custom ? '$(check) ' : ''}Custom…`, description: custom ? describe(current) : 'a width in pixels' });

  const pick = await vscode.window.showQuickPick(items, { title: 'Page width', placeHolder: `Now: ${describe(current)}` });
  if (!pick) return;
  let width = pick.width;
  if (width == null) {
    const text = await vscode.window.showInputBox({
      title: 'Page width',
      prompt: 'Width of the page in pixels (0 = the whole editor)',
      value: String(current),
      validateInput: (v) => (/^\d+$/.test(v.trim()) && (Number(v) === 0 || Number(v) >= 300) ? null : 'A whole number: 0, or 300 and more'),
    });
    if (text == null) return;
    width = Number(text.trim());
  }
  // Written where the setting is set now (this workspace or the user's settings).
  const target = config.inspect<number>('pageWidth')?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  await config.update('pageWidth', width, target);
}
