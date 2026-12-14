/** Keyboard shortcuts written as settings ("ctrl+shift+r"): parsed, matched, shown. */

export interface Shortcut {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  /** Lower case: a letter, a digit, "f2", "enter"… */
  key: string;
}

export const DEFAULT_RAW_SHORTCUT = 'ctrl+shift+r';

const MODS: Record<string, keyof Omit<Shortcut, 'key'>> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  shift: 'shift',
  alt: 'alt',
  option: 'alt',
  meta: 'meta',
  cmd: 'meta',
  win: 'meta',
};

/** null = not a shortcut (no key, an unknown word, or no modifier). */
export function parseShortcut(text: string): Shortcut | null {
  const parts = text.toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  const s: Shortcut = { ctrl: false, shift: false, alt: false, meta: false, key: '' };
  for (const p of parts) {
    const mod = MODS[p];
    if (mod) s[mod] = true;
    else if (s.key) return null;
    else if (/^([a-z0-9]|f\d{1,2}|enter|space|tab|escape|backspace|delete|[[\]\\;',./`=-])$/.test(p)) s.key = p;
    else return null;
  }
  if (!s.key || !(s.ctrl || s.alt || s.meta)) return null;
  return s;
}

interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export function matchesShortcut(s: Shortcut, e: KeyLike): boolean {
  if (e.ctrlKey !== s.ctrl || e.shiftKey !== s.shift || e.altKey !== s.alt || e.metaKey !== s.meta) return false;
  const key = e.key.toLowerCase();
  if (key === s.key || (s.key === 'space' && key === ' ')) return true;
  // With Shift or Alt the key may be another character; the physical key still matches.
  if (/^[a-z]$/.test(s.key)) return e.code === `Key${s.key.toUpperCase()}`;
  if (/^[0-9]$/.test(s.key)) return e.code === `Digit${s.key}`;
  return false;
}

export function formatShortcut(s: Shortcut): string {
  const parts: string[] = [];
  if (s.ctrl) parts.push('Ctrl');
  if (s.meta) parts.push('Cmd');
  if (s.alt) parts.push('Alt');
  if (s.shift) parts.push('Shift');
  parts.push(s.key.length === 1 ? s.key.toUpperCase() : s.key[0]!.toUpperCase() + s.key.slice(1));
  return parts.join('+');
}
