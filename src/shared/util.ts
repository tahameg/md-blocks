/** Small helpers shared by the extension and the webview (no Node or DOM APIs). */

/** cyrb53: a fast 53-bit string hash, returned in base 36. */
export function hash(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function newId(): string {
  return 'b' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** Dice coefficient on character bigrams: 0 (nothing alike) … 1 (equal). */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const n = grams.get(g) ?? 0;
    if (n > 0) {
      grams.set(g, n - 1);
      hits++;
    }
  }
  return (2 * hits) / (a.length + b.length - 2);
}

/**
 * The smallest single replacement that turns `a` into `b`: replace a[start, end) with `insert`.
 * Never splits a CRLF pair or a surrogate pair.
 */
export function minimalDiff(a: string, b: string): { start: number; end: number; insert: string } {
  let p = 0;
  const max = Math.min(a.length, b.length);
  while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
  const splits = (str: string, i: number) =>
    i > 0 && i < str.length && ((str[i - 1] === '\r' && str[i] === '\n') || isHigh(str.charCodeAt(i - 1)));
  while (p > 0 && (splits(a, p) || splits(b, p))) p--;
  while (s > 0 && (splits(a, a.length - s) || splits(b, b.length - s))) s--;
  return { start: p, end: a.length - s, insert: b.slice(p, b.length - s) };
}

function isHigh(c: number): boolean {
  return c >= 0xd800 && c <= 0xdbff;
}

/** Lower-case and fold Turkish / accented letters for search. */
export function fold(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}
