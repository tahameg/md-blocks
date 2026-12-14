/** The "/" menu: type "/" in a block, pick a block type. Styled like VS Code's suggest widget. */
import type { Block, BlockType } from '../src/shared/blocks';
import type { DiagramKind } from '../src/shared/diagram';
import { fold } from '../src/shared/util';
import { h } from './dom';
import type { Ed } from './editor';
import { applySlash } from './edit';

interface Item {
  type: BlockType;
  label: string;
  hint: string;
  icon: string;
  keys: string;
  /** Diagram items: which kind of diagram to start from. */
  diagram?: DiagramKind;
}

const ITEMS: Item[] = [
  { type: 'paragraph', label: 'Text', hint: 'Plain text', icon: 'T', keys: 'text paragraph plain metin yazi duz' },
  { type: 'h1', label: 'Heading 1', hint: 'Big section heading', icon: 'H1', keys: 'heading title h1 baslik' },
  { type: 'h2', label: 'Heading 2', hint: 'Medium section heading', icon: 'H2', keys: 'heading subtitle h2 baslik' },
  { type: 'h3', label: 'Heading 3', hint: 'Small section heading', icon: 'H3', keys: 'heading h3 baslik' },
  { type: 'bullet', label: 'Bulleted list', hint: 'A simple list', icon: '•', keys: 'bullet list unordered ul madde liste' },
  { type: 'numbered', label: 'Numbered list', hint: 'A list with numbers', icon: '1.', keys: 'numbered ordered list ol numara sirali liste' },
  { type: 'todo', label: 'To-do list', hint: 'Track tasks with checkboxes', icon: '☑', keys: 'todo task checkbox check yapilacak gorev' },
  { type: 'image', label: 'Image', hint: 'Upload or embed with a link', icon: '\u{1F5BC}\uFE0E', keys: 'image picture photo img resim gorsel fotograf' },
  { type: 'diagram', diagram: 'flowchart', label: 'Diagram', hint: 'A flowchart you draw (Mermaid)', icon: '◇', keys: 'diagram flowchart flow chart graph mermaid diyagram akis semasi' },
  { type: 'table', label: 'Table', hint: 'A Markdown table', icon: '▦', keys: 'table grid tablo' },
  { type: 'quote', label: 'Quote', hint: 'Capture a quote', icon: '❝', keys: 'quote blockquote alinti' },
  { type: 'code', label: 'Code', hint: 'A code block', icon: '</>', keys: 'code snippet fence kod' },
  { type: 'diagram', diagram: 'sequence', label: 'Sequence diagram', hint: 'Messages between participants', icon: '⇄', keys: 'sequence diagram mermaid uml sira diyagram' },
  { type: 'diagram', diagram: 'class', label: 'Class diagram', hint: 'Classes and their relations', icon: '▤', keys: 'class diagram mermaid uml sinif diyagram' },
  { type: 'diagram', diagram: 'state', label: 'State diagram', hint: 'States and transitions', icon: '◎', keys: 'state machine diagram mermaid durum diyagram' },
  { type: 'diagram', diagram: 'er', label: 'ER diagram', hint: 'Entities and relationships', icon: '⊞', keys: 'er entity relationship database diagram mermaid veritabani' },
  { type: 'diagram', diagram: 'gantt', label: 'Gantt chart', hint: 'A plan on a timeline', icon: '▦', keys: 'gantt chart timeline plan schedule mermaid zaman plani' },
  { type: 'diagram', diagram: 'mindmap', label: 'Mind map', hint: 'Ideas around a centre', icon: '✺', keys: 'mind map mindmap mermaid zihin haritasi' },
  { type: 'diagram', diagram: 'pie', label: 'Pie chart', hint: 'Shares of a whole', icon: '◔', keys: 'pie chart mermaid pasta grafik' },
  { type: 'divider', label: 'Divider', hint: 'Separate sections', icon: '—', keys: 'divider separator hr line rule ayirici cizgi' },
];

let menu: HTMLElement | null = null;
let blockId = '';
let ed: Ed | null = null;
let slashPos = 0;
let shown: Item[] = [];
let index = 0;
let misses = 0;

export function isOpen(): boolean {
  return !!menu;
}

export function close(): void {
  menu?.remove();
  menu = null;
  ed = null;
}

/** Called on every input in a block editor. */
export function onInput(editor: Ed, b: Block): void {
  if (!menu) {
    const before = editor.plainBefore();
    const caret = before.length;
    if (before.endsWith('/') && (caret === 1 || /\s/.test(before[caret - 2] ?? ' ')) && b.type !== 'code' && b.type !== 'raw') {
      open(editor, b.id, caret - 1);
    }
    return;
  }
  update();
}

/** Opens the menu for the "/" at `pos` (a position in the shown text). */
export function open(editor: Ed, id: string, pos: number): void {
  close();
  ed = editor;
  blockId = id;
  slashPos = pos;
  misses = 0;
  menu = h('div', 'slash-menu');
  menu.addEventListener('mousedown', (e) => e.preventDefault());
  document.body.appendChild(menu);
  update();
}

function update(): void {
  if (!menu || !ed) return;
  const before = ed.plainBefore();
  if (before.length <= slashPos || before[slashPos] !== '/') return close();
  const query = fold(before.slice(slashPos + 1));
  if (query.includes('\n') || query.length > 24) return close();
  const words = query.split(/\s+/).filter(Boolean);
  shown = ITEMS.filter((it) => {
    const hay = fold(`${it.label} ${it.keys}`);
    return words.every((w) => hay.includes(w));
  });
  if (!shown.length) {
    misses++;
    if (misses > 3 || query.endsWith(' ')) return close();
  } else misses = 0;
  index = Math.min(index, Math.max(0, shown.length - 1));
  draw();
}

function draw(): void {
  if (!menu || !ed) return;
  menu.replaceChildren();
  menu.appendChild(h('div', 'slash-title')).textContent = shown.length ? 'Basic blocks' : 'No results';
  shown.forEach((it, i) => {
    const row = h('div', `slash-item${i === index ? ' active' : ''}`);
    row.appendChild(h('span', 'slash-icon')).textContent = it.icon;
    const t = row.appendChild(h('span', 'slash-text'));
    t.appendChild(h('span', 'slash-label')).textContent = it.label;
    t.appendChild(h('span', 'slash-hint')).textContent = it.hint;
    row.addEventListener('mousemove', () => {
      if (index !== i) {
        index = i;
        draw();
      }
    });
    row.addEventListener('click', () => choose(it));
    menu!.appendChild(row);
  });
  const c = ed.rectAt(slashPos);
  const mh = menu.offsetHeight;
  const below = c.top + c.height + 4;
  menu.style.left = `${Math.max(8, Math.min(c.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${below + mh > window.innerHeight - 8 && c.top - mh - 4 > 8 ? c.top - mh - 4 : below}px`;
  menu.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
}

function choose(it: Item): void {
  if (!ed) return;
  // The block's text without the "/query".
  ed.removePlain(slashPos, ed.plainBefore().length);
  const text = ed.text();
  const id = blockId;
  close();
  applySlash(id, it.type, text, it.diagram ? { diagram: it.diagram } : {});
}

/** Keys while the menu is open; true = handled. */
export function handleKey(e: KeyboardEvent): boolean {
  if (!menu) return false;
  switch (e.key) {
    case 'ArrowDown':
    case 'ArrowUp':
      e.preventDefault();
      if (shown.length) index = (index + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      draw();
      return true;
    case 'Enter':
    case 'Tab': {
      const it = shown[index];
      if (!it) {
        close();
        return false;
      }
      e.preventDefault();
      choose(it);
      return true;
    }
    case 'Escape':
      e.preventDefault();
      close();
      return true;
  }
  return false;
}
