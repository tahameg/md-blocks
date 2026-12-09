/**
 * Image blocks: a paragraph whose whole source is one inline image, `![alt](url "title")`.
 * The source is kept verbatim; only the part that changed (url or alt) is rewritten.
 */

export interface ImageParts {
  /** Alt text as written (Markdown escapes kept). */
  alt: string;
  /** Destination as written (`<…>` form kept). */
  dest: string;
  /** Title as written, with its quotes ('' = none). */
  title: string;
}

const ALT = String.raw`((?:[^\[\]\\\n]|\\.)*)`;
const DEST = String.raw`(<(?:[^<>\n\\]|\\.)*>|(?:[^\s()\\<]|\\.|\((?:[^\s()\\]|\\.)*\))*)`;
const TITLE = String.raw`("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\))`;
const IMAGE = new RegExp(String.raw`^ {0,3}!\[${ALT}\]\([ \t]*${DEST}(?:[ \t]+${TITLE})?[ \t]*\)[ \t]*$`);

/** The parts of an image block's source, or null if it isn't exactly one inline image. */
export function parseImage(src: string): ImageParts | null {
  const m = IMAGE.exec(src);
  if (!m) return null;
  return { alt: m[1] ?? '', dest: m[2] ?? '', title: m[3] ?? '' };
}

export function imageSrc(p: ImageParts): string {
  return `![${p.alt}](${p.dest}${p.title ? ' ' + p.title : ''})`;
}

/** A URL as a Markdown link destination (angle brackets when it has spaces or parentheses). */
export function toDest(url: string): string {
  const u = url.trim();
  if (/^[^\s()<>\\]*$/.test(u)) return u;
  return `<${u.replace(/[<>\\\n]/g, (c) => ({ '<': '%3C', '>': '%3E', '\\': '%5C', '\n': '' })[c]!)}>`;
}

/** A relative file path (with '/') as a URL: characters that break Markdown links are encoded. */
export function pathToUrl(p: string): string {
  return p.replace(/[%\s()<>#?[\]\\]/g, (c) => (c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c)));
}

/** The plain caption for an alt text as written. */
export function altText(alt: string): string {
  return alt.replace(/\\(.)/g, '$1');
}

/** Alt text as written for a plain caption. */
function escapeAlt(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').replace(/[\\[\]]/g, (c) => '\\' + c);
}

/** New source with another image URL (alt text and title kept). */
export function setImageUrl(src: string, url: string): string {
  const p = parseImage(src) ?? { alt: '', dest: '', title: '' };
  return imageSrc({ ...p, dest: toDest(url) });
}

/** New source with another caption (alt text). */
export function setImageAlt(src: string, text: string): string {
  const p = parseImage(src);
  if (!p || altText(p.alt) === text) return src;
  return imageSrc({ ...p, alt: escapeAlt(text) });
}

/** A safe file name for a copied image (no folders, no characters that file systems refuse). */
export function cleanName(name: string): string {
  let n = (name.replace(/\\/g, '/').split('/').pop() ?? '').replace(/[\x00-\x1f<>:"|?*]/g, '-').replace(/^[.\s]+|[.\s]+$/g, '');
  if (!n) n = 'image';
  if (!/\.[a-z0-9]{2,5}$/i.test(n)) n += '.png';
  return n;
}

/**
 * An assets folder as written in the setting / typed by the user, as a clean path inside the
 * workspace folder ('assets', 'docs/images', '.' = the workspace folder itself). Null for a path
 * that leaves the workspace folder (absolute, '..').
 */
export function assetsPath(input: string): string | null {
  const p = input.trim().replace(/\\/g, '/');
  if (/^([a-z]:)?\//i.test(p) || p.startsWith('~')) return null;
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..' || /[\x00-\x1f<>:"|?*]/.test(seg)) return null;
    parts.push(seg);
  }
  return parts.join('/') || '.';
}
