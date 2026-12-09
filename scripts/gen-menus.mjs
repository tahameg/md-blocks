// Writes the native context menus of menus.json into package.json's "contributes".
// Run by `npm run build`; edit menus.json, never the generated parts of package.json.
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const menus = JSON.parse(readFileSync(new URL('menus.json', root), 'utf8'));
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const c = pkg.contributes;

const WEBVIEW = "webviewId == 'mdBlocks.editor'";
const own = (cmd) => cmd.startsWith('mdBlocks.menu.');

const commands = [];
const seen = new Set();
for (const m of menus.commands) {
  const command = `mdBlocks.menu.${m.action}`;
  if (seen.has(command)) continue;
  seen.add(command);
  commands.push({ command, title: m.title, category: 'MD Blocks' });
}
c.commands = [...(c.commands ?? []).filter((x) => !own(x.command)), ...commands];

const webviewMenu = [];
for (const s of menus.submenus) {
  webviewMenu.push({
    submenu: s.id,
    group: s.group,
    when: `${WEBVIEW} && webviewSection == '${s.section}'${s.when ? ` && ${s.when}` : ''}`,
  });
}
for (const m of menus.commands) {
  for (const [section, group] of Object.entries(m.sections ?? {})) {
    webviewMenu.push({ command: `mdBlocks.menu.${m.action}`, group, when: `${WEBVIEW} && webviewSection == '${section}'${m.when ? ` && ${m.when}` : ''}` });
  }
}
c.submenus = menus.submenus.map((s) => ({ id: s.id, label: s.label }));
c.menus ??= {};
c.menus['webview/context'] = webviewMenu;
for (const s of menus.submenus) {
  c.menus[s.id] = menus.commands
    .filter((m) => m.submenu === s.id)
    .map((m) => ({ command: `mdBlocks.menu.${m.action}`, group: m.group }));
}
c.menus.commandPalette = [
  ...(c.menus.commandPalette ?? []).filter((x) => !own(x.command)),
  ...commands.map((x) => ({ command: x.command, when: 'false' })),
];

writeFileSync(new URL('package.json', root), JSON.stringify(pkg, null, 2) + '\n');
console.log(`menus: ${commands.length} commands, ${webviewMenu.length} menu entries`);
