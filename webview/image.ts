/**
 * Image blocks: the "add an image" panel (upload a file or embed a link), the image with its caption,
 * and images that arrive by paste or drop. The extension copies files into the workspace's assets
 * folder and answers with the URL that goes into the Markdown.
 */
import type { Block } from '../src/shared/blocks';
import { altText, parseImage, setImageAlt, setImageUrl } from '../src/shared/image';
import type { ImageSource } from '../src/shared/protocol';
import { h, md } from './dom';
import { insertAt, makeBlock, removeBlocks, selectOnly } from './ops';
import { S, byId, commit, indexOf, post, render } from './state';

/** Blocks waiting for the extension to copy an image. */
const pending = new Set<string>();
/** Image blocks showing the panel to pick another image. */
const replacing = new Set<string>();
/** Blocks made for a pasted / dropped image: removed again if the image doesn't come. */
const transient = new Set<string>();
let tab: 'upload' | 'link' = 'upload';
let assets: string | null = null;

export function setAssetsLabel(label: string | null): void {
  if (label === assets) return;
  assets = label;
  render();
}

/** Part of the render key: what the image block shows besides its source. */
export function imageKey(b: Block): string {
  return showsPanel(b) ? `panel|${pending.has(b.id)}|${replacing.has(b.id)}|${tab}|${assets}` : 'image';
}

function showsPanel(b: Block): boolean {
  return !b.src.trim() || replacing.has(b.id) || pending.has(b.id);
}

/** An image block that takes the next pasted / dropped image. */
export function wantsImage(b: Block | undefined): boolean {
  return !!b && b.type === 'image' && showsPanel(b) && !pending.has(b.id);
}

export function buildImage(b: Block, body: HTMLElement): void {
  body.appendChild(showsPanel(b) ? panel(b) : figure(b));
}

function panel(b: Block): HTMLElement {
  const el = h('div', 'img-panel');
  const tabs = el.appendChild(h('div', 'img-tabs'));
  for (const [name, label] of [
    ['upload', 'Upload'],
    ['link', 'Embed link'],
  ] as const) {
    const t = tabs.appendChild(h('button', `img-tab${tab === name ? ' active' : ''}`));
    t.textContent = label;
    t.addEventListener('click', () => {
      tab = name;
      render();
      if (name === 'link') document.querySelector<HTMLInputElement>(`.block[data-id="${b.id}"] .img-url`)?.focus();
    });
  }
  if (replacing.has(b.id) && !pending.has(b.id)) {
    const cancel = tabs.appendChild(h('button', 'img-tab img-cancel'));
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => {
      replacing.delete(b.id);
      render();
    });
  }
  const page = el.appendChild(h('div', 'img-page'));

  if (pending.has(b.id)) {
    const wait = page.appendChild(h('div', 'img-hint'));
    wait.append(h('span', 'codicon codicon-loading codicon-modifier-spin'), ' Adding the image…');
    return el;
  }

  if (tab === 'upload') {
    const pick = page.appendChild(h('button', 'img-btn img-pick'));
    pick.append(h('span', 'codicon codicon-file-media'), ' Choose an image');
    pick.addEventListener('click', () => request(b.id, { kind: 'pick' }));
    page.appendChild(h('div', 'img-hint')).textContent = 'or drop an image here (hold Shift while dragging), or paste one with Ctrl+V';
    const where = page.appendChild(h('div', 'img-assets'));
    if (assets) {
      where.append('Images are copied to ', h('code'), ' · ');
      where.querySelector('code')!.textContent = assets;
    } else where.append('The first time, you choose an assets folder inside the opened folder. ');
    const change = where.appendChild(h('a', 'img-change', { href: '#' }));
    change.textContent = assets ? 'Change folder' : 'Choose now';
    change.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      post({ type: 'assetsFolder' });
    });
  } else {
    const row = page.appendChild(h('div', 'img-row'));
    const input = row.appendChild(h('input', 'img-url', { placeholder: 'Paste the image link…', spellcheck: 'false' }));
    const embed = row.appendChild(h('button', 'img-btn'));
    embed.textContent = 'Embed image';
    const go = () => {
      const url = input.value.trim();
      if (url) setUrl(b.id, url);
    };
    embed.addEventListener('click', go);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      } else if (e.key === 'Escape') input.blur();
    });
    page.appendChild(h('div', 'img-hint')).textContent = 'Works with any image on the web, or a path relative to this file.';
  }
  return el;
}

function figure(b: Block): HTMLElement {
  const el = h('figure', 'img-figure');
  const frame = el.appendChild(h('div', 'img-frame'));
  const tmp = h('div');
  tmp.innerHTML = md.renderInline(b.src);
  const img = tmp.querySelector('img') ?? h('img');
  img.draggable = false;
  frame.appendChild(img);
  img.addEventListener('error', () => {
    const broken = h('div', 'img-broken');
    broken.append(h('span', 'codicon codicon-warning'), ` Image not found: ${decodeSafe(parseImage(b.src)?.dest ?? '')}`);
    img.replaceWith(broken);
  });
  const tools = frame.appendChild(h('div', 'img-tools'));
  const replace = tools.appendChild(h('span', 'g-btn img-replace codicon codicon-replace', { title: 'Replace image' }));
  replace.addEventListener('click', (e) => {
    e.stopPropagation();
    replaceImage(b.id);
  });

  const cap = el.appendChild(h('input', 'img-caption', { placeholder: 'Add a caption (alt text)', spellcheck: 'true' }));
  cap.value = altText(parseImage(b.src)?.alt ?? '');
  cap.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      cap.blur();
    }
  });
  cap.addEventListener('change', () => {
    const blk = byId(b.id);
    if (!blk) return;
    const src = setImageAlt(blk.src, cap.value);
    if (src === blk.src) return;
    blk.src = src;
    commit();
    render();
  });
  return el;
}

function decodeSafe(s: string): string {
  try {
    return decodeURI(s.replace(/^<|>$/g, ''));
  } catch {
    return s;
  }
}

export function replaceImage(id: string): void {
  replacing.add(id);
  tab = 'upload';
  selectOnly(id);
  render();
}

function setUrl(id: string, url: string): void {
  const b = byId(id);
  if (!b) return;
  b.src = setImageUrl(b.src, url);
  replacing.delete(id);
  transient.delete(id);
  commit();
  selectOnly(id);
  render();
}

function request(id: string, source: ImageSource): void {
  pending.add(id);
  render();
  post({ type: 'image', id, source });
}

/** The extension's answer: the image's URL, or nothing (cancelled / failed). */
export function imageDone(id: string, url: string | undefined): void {
  pending.delete(id);
  const b = byId(id);
  if (!b) return;
  if (url) setUrl(id, url);
  else if (transient.has(id)) {
    transient.delete(id);
    removeBlocks([id]);
    if (!S.blocks.length) S.blocks.push(makeBlock('paragraph', ''));
    commit();
    render();
  } else render();
}

// ---- paste and drop -------------------------------------------------------------------------

export function imageFiles(dt: DataTransfer | null): File[] {
  return dt ? [...dt.files].filter((f) => f.type.startsWith('image/')) : [];
}

/** Explorer drops: file URIs of images. */
export function imageUris(dt: DataTransfer | null): string[] {
  if (!dt) return [];
  const list = dt.getData('application/vnd.code.uri-list') || dt.getData('text/uri-list');
  return list
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^file:/i.test(l) && /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(l));
}

/** True while something from outside (files) is dragged over the page. */
export function isExternalDrag(dt: DataTransfer | null): boolean {
  const types = [...(dt?.types ?? [])];
  return types.includes('Files') || types.includes('application/vnd.code.uri-list') || types.includes('text/uri-list');
}

type Item = { file: File } | { uri: string };

/**
 * Adds images: the first fills `fill` (an empty image block) if given, the others get new image
 * blocks at `index`. Returns false when there was nothing to add.
 */
export function addImages(items: Item[], fill: Block | undefined, index: number): boolean {
  if (!items.length) return false;
  const ids: string[] = [];
  let at = index;
  items.forEach((it, i) => {
    let id: string;
    if (i === 0 && fill && wantsImage(fill)) id = fill.id;
    else {
      const b = makeBlock('image', '');
      insertAt(at++, b);
      transient.add(b.id);
      id = b.id;
    }
    ids.push(id);
    pending.add(id);
    if ('uri' in it) post({ type: 'image', id, source: { kind: 'uri', uri: it.uri } });
    else
      toBase64(it.file).then(
        (data) => post({ type: 'image', id, source: { kind: 'data', name: fileName(it.file), data } }),
        () => imageDone(id, undefined),
      );
  });
  S.editing = null;
  S.selected = new Set(ids);
  S.anchor = ids[0] ?? null;
  commit();
  render();
  return true;
}

/** Index right after a block (or the end). */
export function after(b: Block | undefined): number {
  return b ? indexOf(b.id) + 1 : S.blocks.length;
}

function fileName(f: File): string {
  const ext = (f.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg').replace(/[^a-z0-9]/gi, '');
  if (f.name && f.name !== 'image.png') return f.name;
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `pasted-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}

function toBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}
