/**
 * Runs the webview in a plain browser (for development and screenshots): a stand-in for
 * acquireVsCodeApi that plays the extension's part, and a stand-in for VS Code's native
 * context menu built from menus.json. Loaded before webview.js.
 */
import menus from '../menus.json';
import { parseDoc, serializeDoc, Block } from '../src/shared/blocks';
import type { BlockAttrs, ToExtension, ToWebview } from '../src/shared/protocol';

const params = new URLSearchParams(location.search);
// Like VS Code: the theme kind on the body, and where the diagram engine is.
document.body.classList.add('vscode-dark');
document.body.dataset.diagramSrc = new URL('../diagram.js', location.href).href;
const docFile = params.get('doc') ?? 'sample.md';
// Demo mode (?clean): no dev panel and a visible pointer, for recording GIFs.
if (params.has('clean')) {
  document.documentElement.classList.add('clean');
  const dot = document.createElement('div');
  dot.id = 'pointer';
  document.body.appendChild(dot);
  window.addEventListener('mousemove', (e) => {
    dot.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
  }, true);
  window.addEventListener('mousedown', () => dot.classList.add('down'), true);
  window.addEventListener('mouseup', () => dot.classList.remove('down'), true);
}
const out = document.getElementById('out')!;
const log = document.getElementById('log')!;
let doc = { lead: '', eol: '\n' as '\n' | '\r\n', blocks: [] as Block[] };
const attrs: Record<string, BlockAttrs> = JSON.parse(localStorage.getItem('mdb-attrs') ?? '{}');
const send = (m: ToWebview) => window.postMessage(m, '*');
// The assets folder (the extension keeps it in the workspace settings).
let assets: string | null = localStorage.getItem('mdb-assets');
// ?width=<px> (0 = full) tries other page widths.
// ?raw=<shortcut> tries another raw-mode key.
const settings = () => ({ pageWidth: Number(params.get('width') ?? (params.has('clean') ? 760 : 820)), rawShortcut: params.get('raw') ?? 'ctrl+shift+r', assets });
const setAssets = (a: string) => {
  assets = a;
  localStorage.setItem('mdb-assets', a);
  send({ type: 'settings', settings: settings() });
};

(window as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
  getState: () => null,
  setState: () => {},
  postMessage: async (m: ToExtension) => {
    (window as unknown as { __posted: ToExtension[] }).__posted.push(m);
    switch (m.type) {
      case 'ready': {
        const text = await (await fetch(docFile)).text();
        doc = parseDoc(text);
        // stable ids for the dev page, so stored attrs match
        doc.blocks.forEach((b, i) => (b.id = `blk${i}`));
        out.textContent = text;
        send({ type: 'init', blocks: doc.blocks, attrs, view: {}, settings: settings() });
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
      case 'image': {
        // No file dialog here: a picked / dropped file is the sample image; pasted bytes become a blob URL.
        log.textContent = `image ${m.id}: ${m.source.kind}`;
        await new Promise((r) => setTimeout(r, 400));
        // The first image: the extension asks for the folder (here: assets/ is chosen).
        if (!assets) setAssets('assets/');
        let url = 'assets/sample.png';
        if (m.source.kind === 'data') {
          const bytes = Uint8Array.from(atob(m.source.data), (c) => c.charCodeAt(0));
          url = URL.createObjectURL(new Blob([bytes]));
        }
        send({ type: 'image', id: m.id, url });
        break;
      }
      case 'assetsFolder': {
        // The extension shows a folder dialog; here it switches between two folders.
        setAssets(assets === 'assets/' ? 'docs/images/' : 'assets/');
        break;
      }
      default:
        log.textContent = JSON.stringify(m);
    }
  },
});
(window as unknown as { __posted: ToExtension[] }).__posted = [];
(window as unknown as { __text: () => string }).__text = () => serializeDoc(doc);

// ---- a stand-in native context menu ----
/** The `when` clauses menus.json uses: `key` or `key == 'value'`. */
function when(clause: string | undefined, context: Record<string, unknown>): boolean {
  if (!clause) return true;
  const m = /^(\w+)\s*==\s*'([^']*)'$/.exec(clause);
  return m ? context[m[1]!] === m[2] : !!context[clause];
}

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
  type Entry = { label: string; group: string; action?: string; sub?: { label: string; action: string; group: string }[] };
  const order = (g: string) => g.split('@')[0]!;
  const rank = (g: string) => Number(g.split('@')[1] ?? 0);
  const entries: Entry[] = [];
  for (const s of menus.submenus.filter((x) => x.section === section)) {
    if (!when(s.when, context)) continue;
    const sub = menus.commands
      .filter((x) => 'submenu' in x && x.submenu === s.id)
      .map((c) => ({ label: c.title, action: c.action, group: (c as { group: string }).group }));
    entries.push({ label: s.label, group: s.group, sub });
  }
  for (const c of menus.commands) {
    const g = 'sections' in c && c.sections ? (c.sections as unknown as Record<string, string | undefined>)[section] : undefined;
    if (g && when((c as { when?: string }).when, context)) entries.push({ label: c.title, group: g, action: c.action });
  }
  entries.sort((x, y) => order(x.group).localeCompare(order(y.group)) || rank(x.group) - rank(y.group));
  const run = (action: string) => {
    menuEl?.remove();
    menuEl = null;
    send({ type: 'menu', action, ctx: context });
  };
  const build = (host: HTMLElement, list: { label: string; group: string; action?: string; sub?: Entry['sub'] }[]) => {
    let last = '';
    for (const it of list) {
      if (last && order(it.group) !== last) host.appendChild(Object.assign(document.createElement('div'), { className: 'sep' }));
      last = order(it.group);
      const row = document.createElement('div');
      row.className = 'item';
      row.textContent = it.label;
      if (it.sub) {
        row.classList.add('has-sub');
        const flyout = document.createElement('div');
        flyout.className = 'fake-menu flyout';
        build(flyout, it.sub);
        row.appendChild(flyout);
      } else row.onclick = (ev) => {
        ev.stopPropagation();
        run(it.action!);
      };
      host.appendChild(row);
    }
  };
  build(menuEl, entries);
  if (!entries.length) build(menuEl, [{ label: 'Cut', group: '1', action: 'none' }, { label: 'Copy', group: '1', action: 'none' }, { label: 'Paste', group: '1', action: 'none' }]);
  menuEl.style.left = `${e.clientX}px`;
  menuEl.style.top = `${e.clientY}px`;
  document.body.appendChild(menuEl);
});
