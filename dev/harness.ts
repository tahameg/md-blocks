/**
 * Runs the webview in a plain browser (for development and screenshots): a stand-in for
 * acquireVsCodeApi that plays the extension's part, and a stand-in for VS Code's native
 * context menu built from menus.json. Loaded before webview.js.
 */
import menus from '../menus.json';
import { parseDoc, serializeDoc, Block } from '../src/shared/blocks';
import type { BlockAttrs, ToExtension, ToWebview } from '../src/shared/protocol';

const out = document.getElementById('out')!;
const log = document.getElementById('log')!;
let doc = { lead: '', eol: '\n' as '\n' | '\r\n', blocks: [] as Block[] };
const attrs: Record<string, BlockAttrs> = JSON.parse(localStorage.getItem('mdb-attrs') ?? '{}');
const send = (m: ToWebview) => window.postMessage(m, '*');

(window as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
  getState: () => null,
  setState: () => {},
  postMessage: async (m: ToExtension) => {
    (window as unknown as { __posted: ToExtension[] }).__posted.push(m);
    switch (m.type) {
      case 'ready': {
        const text = await (await fetch('sample.md')).text();
        doc = parseDoc(text);
        // stable ids for the dev page, so stored attrs match
        doc.blocks.forEach((b, i) => (b.id = `blk${i}`));
        out.textContent = text;
        send({ type: 'init', blocks: doc.blocks, attrs, view: {}, settings: { pageWidth: 820 } });
        break;
      }
      case 'edit':
        doc.blocks = m.blocks;
        out.textContent = serializeDoc(doc);
        break;
      case 'attrs':
        if (m.attrs) attrs[m.id] = m.attrs;
        else delete attrs[m.id];
        localStorage.setItem('mdb-attrs', JSON.stringify(attrs));
        log.textContent = `attrs ${m.id}: ${JSON.stringify(m.attrs)}`;
        break;
      default:
        log.textContent = JSON.stringify(m);
    }
  },
});
(window as unknown as { __posted: ToExtension[] }).__posted = [];
(window as unknown as { __text: () => string }).__text = () => serializeDoc(doc);

// ---- a stand-in native context menu ----
let menuEl: HTMLElement | null = null;
window.addEventListener('mousedown', (e) => {
  if (menuEl && !menuEl.contains(e.target as Node)) {
    menuEl.remove();
    menuEl = null;
  }
});
window.addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented) return;
  e.preventDefault();
  let context: Record<string, unknown> = {};
  let el = e.target as HTMLElement | null;
  while (el) {
    el = el.closest('[data-vscode-context]');
    if (!el) break;
    context = { ...JSON.parse(el.dataset.vscodeContext!), ...context };
    el = el.parentElement;
  }
  const section = context.webviewSection as string;
  menuEl?.remove();
  menuEl = document.createElement('div');
  menuEl.className = 'fake-menu';
  const add = (label: string, action: string) => {
    const it = document.createElement('div');
    it.textContent = label;
    it.onclick = () => {
      menuEl?.remove();
      menuEl = null;
      send({ type: 'menu', action, ctx: context });
    };
    menuEl!.appendChild(it);
  };
  for (const s of menus.submenus.filter((x) => x.section === section)) {
    if (s.when === 'blockTextual' && !context.blockTextual) continue;
    const head = document.createElement('div');
    head.className = 'sub';
    head.textContent = s.label + ' ▸';
    menuEl.appendChild(head);
    for (const c of menus.commands.filter((x) => 'submenu' in x && x.submenu === s.id)) add('   ' + c.title, c.action);
  }
  for (const c of menus.commands) if ('sections' in c && c.sections && section in c.sections) add(c.title, c.action);
  if (!menuEl.children.length) add('(Cut / Copy / Paste)', 'none');
  menuEl.style.left = `${e.clientX}px`;
  menuEl.style.top = `${e.clientY}px`;
  document.body.appendChild(menuEl);
});
