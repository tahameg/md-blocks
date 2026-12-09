/**
 * Diagram blocks (```mermaid): a visual canvas where nodes are added, connected, renamed and
 * restyled, and a Code tab with the Mermaid text. The text is the truth: every canvas gesture is a
 * minimal edit of it (Visimer), and edits from outside (undo, another editor) flow back in.
 * The engine (Mermaid + Visimer, a few MB) is loaded only when the page has a diagram.
 */
import type { Block } from '../src/shared/blocks';
import { blockText, setBlockText } from '../src/shared/codec';
import type { DiagramLib } from './diagram-lib';
import { h } from './dom';
import { S, byId, commit, flushCommit, post, render, setAttrs } from './state';

type Editor = InstanceType<DiagramLib['MermaidWysiwygEditor']>;
type View = InstanceType<DiagramLib['MermaidCanvasView']>;

interface Instance {
  el: HTMLElement;
  editor?: Editor;
  view?: View;
  unbind: (() => void)[];
  code: HTMLTextAreaElement;
  addBtn?: HTMLElement;
}

const DEFAULT_HEIGHT = 340;

/**
 * The engine gets the code with a final newline (a block's text has none): Visimer 1.2.0 throws
 * "Overlapping text edits" when a delete reaches the last line of a text without one.
 */
const toEngine = (text: string) => text + '\n';
const fromEngine = (code: string) => code.replace(/\n$/, '');
const instances = new Map<string, Instance>();
// For debugging in devtools / tests.
(window as unknown as { __mdbDiagrams: typeof instances }).__mdbDiagrams = instances;
/** Blocks showing their Mermaid code instead of the canvas (per session, not saved). */
const codeMode = new Set<string>();

// ---- loading the engine ---------------------------------------------------------------------

// The page's script nonce (the CSP only runs scripts that carry it).
const nonce = (document.currentScript as HTMLScriptElement | null)?.nonce ?? document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce ?? '';
let loading: Promise<DiagramLib> | undefined;

function loadLib(): Promise<DiagramLib> {
  loading ??= new Promise<DiagramLib>((resolve, reject) => {
    const w = window as unknown as { __mdbDiagramLib?: DiagramLib };
    if (w.__mdbDiagramLib) return resolve(w.__mdbDiagramLib);
    const src = document.body.dataset.diagramSrc;
    // No engine URL: the page came from an older MD Blocks still running (updated without a reload).
    if (!src) return reject(new Error('reload the window (Developer: Reload Window) after updating MD Blocks'));
    const s = document.createElement('script');
    s.src = src;
    if (nonce) s.nonce = nonce;
    s.onload = () => (w.__mdbDiagramLib ? resolve(w.__mdbDiagramLib) : reject(new Error('diagram engine did not load')));
    s.onerror = () => reject(new Error('diagram engine did not load'));
    document.head.appendChild(s);
  }).then((lib) => {
    lib.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', ...themeConfig() });
    return lib;
  });
  loading.catch(() => (loading = undefined));
  return loading;
}

function isDark(): boolean {
  const c = document.body.classList;
  return (c.contains('vscode-dark') || c.contains('vscode-high-contrast')) && !c.contains('vscode-high-contrast-light');
}

function themeConfig(): Record<string, unknown> {
  const css = getComputedStyle(document.documentElement);
  const font = css.getPropertyValue('--vscode-font-family').trim() || 'system-ui, sans-serif';
  return { theme: isDark() ? 'dark' : 'default', fontFamily: font, themeVariables: { fontFamily: font } };
}

// VS Code switches the theme by changing the body's classes.
new MutationObserver(() => {
  for (const inst of instances.values()) inst.view?.setMermaidConfig(themeConfig());
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

// ---- the block --------------------------------------------------------------------------------

/** Part of the render key (the source is not: the canvas follows source changes without a rebuild). */
export function diagramKey(b: Block): string {
  return `${codeMode.has(b.id)}|${S.attrs[b.id]?.diagram?.height ?? ''}`;
}

export function buildDiagram(b: Block, body: HTMLElement): void {
  destroy(b.id);
  const wrap = body.appendChild(h('div', 'dg'));
  const head = wrap.appendChild(h('div', 'dg-head'));
  const tabs = head.appendChild(h('div', 'dg-tabs'));
  for (const [mode, label] of [
    ['diagram', 'Diagram'],
    ['code', 'Mermaid'],
  ] as const) {
    const t = tabs.appendChild(h('button', `dg-tab${codeMode.has(b.id) === (mode === 'code') ? ' active' : ''}`));
    t.textContent = label;
    t.addEventListener('click', () => setMode(b.id, mode === 'code'));
  }
  const tools = head.appendChild(h('div', 'dg-tools'));
  const tool = (icon: string, title: string, fn: () => void) => {
    const btn = tools.appendChild(h('span', `g-btn codicon codicon-${icon}`, { title }));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      fn();
    });
    return btn;
  };

  const canvas = wrap.appendChild(h('div', 'dg-canvas'));
  canvas.style.height = `${S.attrs[b.id]?.diagram?.height ?? DEFAULT_HEIGHT}px`;
  const status = canvas.appendChild(h('div', 'dg-status'));
  status.textContent = 'Loading the diagram editor…';

  const code = wrap.appendChild(h('textarea', 'dg-code', { spellcheck: 'false' }));
  code.value = blockText(b);
  const vres = wrap.appendChild(h('div', 'dg-vresize', { title: 'Drag to change the height · double-click to reset' }));
  vres.addEventListener('mousedown', (e) => startResize(e, b.id, canvas));
  vres.addEventListener('dblclick', () => saveHeight(b.id, undefined));

  // Undo / redo on the canvas: VS Code's (one history for the whole file), not the canvas's own.
  wrap.addEventListener(
    'keydown',
    (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const t = e.target as HTMLElement;
      if (!mod || (k !== 'z' && k !== 'y') || !t.closest('.dg-canvas') || t.isContentEditable) return;
      e.preventDefault();
      e.stopPropagation();
      flushCommit(); // the last canvas change must be in the file before it is undone
      post({ type: k === 'y' || e.shiftKey ? 'redo' : 'undo' });
    },
    true,
  );

  const inst: Instance = { el: wrap, unbind: [], code };
  instances.set(b.id, inst);
  wrap.classList.toggle('show-code', codeMode.has(b.id));

  if (!codeMode.has(b.id)) {
    const add = tool('add', 'Add an item', () => addItem(inst));
    inst.addBtn = add;
    const connect = tool('git-compare', 'Connect: drag from one node to another (or hold Alt and drag)', () => {
      const next = inst.view?.currentTool === 'connect' ? 'select' : 'connect';
      inst.view?.setTool(next);
    });
    tool('screen-full', 'Fit to view', () => inst.view?.fitView());
    void mount(b.id, inst, canvas, status, connect);
  }
  wireCode(b.id, inst);
}

async function mount(id: string, inst: Instance, canvas: HTMLElement, status: HTMLElement, connect: HTMLElement): Promise<void> {
  let lib: DiagramLib;
  try {
    lib = await loadLib();
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    status.textContent = `The diagram editor could not be loaded: ${error}`;
    post({ type: 'diagramStatus', ok: false, error });
    return;
  }
  post({ type: 'diagramStatus', ok: true });
  if (instances.get(id) !== inst) return; // rebuilt meanwhile
  const b = byId(id);
  if (!b) return;
  status.remove();
  const editor = new lib.MermaidWysiwygEditor({ code: toEngine(blockText(b)) });
  const css = getComputedStyle(document.documentElement);
  const view = new lib.MermaidCanvasView({
    editor,
    container: canvas,
    mermaid: lib.mermaid,
    mermaidConfig: themeConfig(),
    panZoom: true,
    accentColor: css.getPropertyValue('--vscode-focusBorder').trim() || '#0078d4',
  });
  inst.editor = editor;
  inst.view = view;
  inst.unbind.push(
    editor.on('change', ({ code: full, origin }) => {
      if (origin === 'external') return;
      const blk = byId(id);
      if (!blk) return;
      const code = fromEngine(full);
      blk.src = setBlockText(blk, code);
      inst.code.value = code;
      // Debounced: a label typed on the canvas (committed live) becomes one edit, one undo step.
      commit(true);
    }),
    view.on('toolChange', (t) => connect.classList.toggle('active', t === 'connect')),
    editor.on('change', () => updateAdd(inst)),
  );
  updateAdd(inst);
}

// ---- adding items ------------------------------------------------------------------------------

type Op = Parameters<Editor['dispatch']>[0];

/** What "+" adds to this kind of diagram (null: nothing it can add). */
function addOp(editor: Editor): { op: Op; what: string } | null {
  const r = editor.result;
  if (r.flowchart) return { op: { type: 'addNode', shape: 'rect', label: 'New node' }, what: 'a node' };
  if (r.sequence) return { op: { type: 'seq.addParticipant', name: 'New' }, what: 'a participant' };
  if (r.state) return { op: { type: 'st.addState', label: 'New state' }, what: 'a state' };
  if (r.classGraph) return { op: { type: 'cl.addClass', name: 'NewClass' }, what: 'a class' };
  if (r.er) return { op: { type: 'er.addEntity', name: 'NEW_ENTITY' }, what: 'an entity' };
  if (r.pie) return { op: { type: 'pie.addSlice', label: 'New', value: 10 }, what: 'a slice' };
  if (r.gantt) return { op: { type: 'gantt.addTask', name: 'New task' }, what: 'a task' };
  if (r.lineItems) return { op: { type: 'li.addItem', text: 'New item' }, what: 'an item' };
  return null;
}

function updateAdd(inst: Instance): void {
  if (!inst.addBtn || !inst.editor) return;
  const a = addOp(inst.editor);
  inst.addBtn.classList.toggle('disabled', !a);
  inst.addBtn.title = a ? `Add ${a.what}` : `Adding items is not supported for this kind of diagram (use the Mermaid tab)`;
}

/** "+": adds the diagram's kind of item, brings it into view and opens its label for typing. */
function addItem(inst: Instance): void {
  const { editor, view } = inst;
  if (!editor || !view) return;
  const a = addOp(editor);
  if (!a) return;
  let created: string | undefined;
  try {
    created = editor.dispatch(a.op, 'canvas')?.created?.[0];
  } catch (e) {
    console.error('[md-blocks] add item failed', e);
    return;
  }
  // The canvas opens the label editor of this entity after its next render (what its own
  // addNode does for flowcharts; Visimer 1.2.0 has no public API for other kinds).
  if (created) (view as unknown as { pendingEditEntity: string | null }).pendingEditEntity = created;
  // On that render, show the whole diagram first: the new item may be outside the view.
  const off = view.on('render', ({ ok }) => {
    off();
    if (ok) view.fitView();
  });
}

/** The Mermaid tab: a plain textarea, live into the block (and the canvas when it shows). */
function wireCode(id: string, inst: Instance): void {
  const ta = inst.code;
  const grow = () => {
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(120, ta.scrollHeight)}px`;
  };
  ta.addEventListener('input', () => {
    const b = byId(id);
    if (!b) return;
    b.src = setBlockText(b, ta.value);
    inst.editor?.setCode(toEngine(ta.value), 'external');
    commit(true);
    grow();
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      document.execCommand('insertText', false, '    ');
    }
  });
  if (codeMode.has(id)) requestAnimationFrame(grow);
}

function setMode(id: string, code: boolean): void {
  if (code) codeMode.add(id);
  else codeMode.delete(id);
  // The render key changed: the block is rebuilt in the new mode. Not selected (a Backspace right
  // after would delete the whole diagram); the code gets the focus.
  S.selected.clear();
  render();
  if (code) instances.get(id)?.code.focus();
}

/** After every render: follow source changes from outside, drop instances of removed blocks. */
export function afterDiagramRender(): void {
  for (const [id, inst] of instances) {
    const b = byId(id);
    if (!b || b.type !== 'diagram' || !inst.el.isConnected) {
      destroy(id);
      continue;
    }
    const text = blockText(b);
    if (inst.editor && inst.editor.code !== toEngine(text)) inst.editor.setCode(toEngine(text), 'external');
    if (inst.code.value !== text && document.activeElement !== inst.code) inst.code.value = text;
  }
}

function destroy(id: string): void {
  const inst = instances.get(id);
  if (!inst) return;
  instances.delete(id);
  for (const u of inst.unbind) u();
  inst.view?.destroy();
}

// ---- height (viewer-only) ---------------------------------------------------------------------

function saveHeight(id: string, height: number | undefined): void {
  const rest = { ...(S.attrs[id] ?? {}) };
  delete rest.diagram;
  setAttrs(id, height ? { ...rest, diagram: { height } } : rest);
  render();
}

function startResize(e: MouseEvent, id: string, canvas: HTMLElement): void {
  e.preventDefault();
  const y0 = e.clientY;
  const h0 = canvas.getBoundingClientRect().height;
  let hgt = h0;
  document.body.classList.add('dragging');
  const move = (ev: MouseEvent) => {
    hgt = Math.max(120, Math.round(h0 + ev.clientY - y0));
    canvas.style.height = `${hgt}px`;
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    document.body.classList.remove('dragging');
    saveHeight(id, hgt);
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}
