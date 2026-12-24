import { sanitizeDownloadFilename } from '../shared/download.ts';
import { validateFileSize, validateFileType, type FileValidationResult } from '../shared/file-validation.ts';
import type { TextStats } from './markdown-types.ts';

export const ALLOWED_MARKDOWN_MIMES = ['text/markdown', 'text/x-markdown'] as const;
export const ALLOWED_MARKDOWN_EXTS = ['.md', '.markdown'] as const;

export const ALLOWED_HTML_MIMES = ['text/html'] as const;
export const ALLOWED_HTML_EXTS = ['.html', '.htm'] as const;

export const MAX_MARKDOWN_BYTES = 5 * 1024 * 1024; // 5 MB text limit

const WINDOWS_1252_EXTRA_CODES = new Set<number>([
  0x0152, 0x0153, 0x0160, 0x0161, 0x0178, 0x017d, 0x017e, 0x0192,
  0x02c6, 0x02dc, 0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c,
  0x201d, 0x201e, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039,
  0x203a, 0x20ac, 0x2122,
]);

const UNICODE_ASCII_FALLBACKS: Readonly<Record<string, string>> = {
  '\u00A0': ' ',
  '\u2002': ' ',
  '\u2003': ' ',
  '\u2009': ' ',
  '\u200B': '',
  '\uFEFF': '',
  '\u2190': '<-',
  '\u2192': '->',
  '\u2194': '<->',
  '\u21D2': '=>',
  '\u2713': '[x]',
  '\u2714': '[x]',
  '\u2611': '[x]',
  '\u2610': '[ ]',
  '\u2248': '~=',
  '\u2260': '!=',
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2212': '-',
  // Box-drawing glyphs (1:1 single-width ASCII fallbacks for Courier alignment)
  '\u2500': '-',
  '\u2501': '-',
  '\u2550': '-',
  '\u2502': '|',
  '\u2503': '|',
  '\u2551': '|',
  '\u251C': '|',
  '\u2523': '|',
  '\u2560': '|',
  '\u253C': '|',
  '\u254B': '|',
  '\u256C': '|',
  '\u2514': '+',
  '\u2517': '+',
  '\u255A': '+',
  '\u250C': '+',
  '\u250F': '+',
  '\u2554': '+',
  '\u2510': '+',
  '\u2513': '+',
  '\u2557': '+',
  '\u2518': '+',
  '\u251B': '+',
  '\u255D': '+',
  '\u252C': '+',
  '\u2533': '+',
  '\u2566': '+',
  '\u2534': '+',
  '\u253B': '+',
  '\u2569': '+',
  '\u2524': '+',
  '\u252B': '+',
  '\u2563': '+',
};

export function validateMarkdownFile(file: File): FileValidationResult {
  const typeCheck = validateFileType(file, ALLOWED_MARKDOWN_MIMES, ALLOWED_MARKDOWN_EXTS);
  if (!typeCheck.ok) {
    return {
      ok: false,
      message: `Vite-File expected a Markdown file (.md, .markdown). ${typeCheck.message}`,
    };
  }
  return validateFileSize(file, MAX_MARKDOWN_BYTES);
}

export function validateHtmlFile(file: File): FileValidationResult {
  const typeCheck = validateFileType(file, ALLOWED_HTML_MIMES, ALLOWED_HTML_EXTS);
  if (!typeCheck.ok) {
    return {
      ok: false,
      message: `Vite-File expected an HTML file (.html, .htm). ${typeCheck.message}`,
    };
  }
  return validateFileSize(file, MAX_MARKDOWN_BYTES);
}

export async function readTextFileSafely(
  file: File,
  kindLabel: 'Markdown' | 'HTML'
): Promise<string> {
  const validation =
    kindLabel === 'Markdown' ? validateMarkdownFile(file) : validateHtmlFile(file);
  if (!validation.ok) {
    throw new Error(validation.message);
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Reject binary payloads containing NUL bytes masquerading with a .md/.html extension
  const probeLength = Math.min(bytes.length, 8192);
  for (let i = 0; i < probeLength; i += 1) {
    if (bytes[i] === 0) {
      throw new Error(
        `This file couldn't be read. It may be damaged or not really a ${kindLabel} file. Try exporting it again.`
      );
    }
  }

  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return decoded.replace(/^\uFEFF/, '');
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripUrlControlAndWhitespace(url: string): string {
  return url.replace(/[\u0000-\u0020\u007f]+/g, '').trim();
}

function extractScheme(normalized: string): string | null {
  // Per WHATWG/RFC 3986, any ':' before '/', '?', or '#' starts a URI scheme.
  const match = normalized.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (!match) return null;
  const colonIdx = normalized.indexOf(':');
  const slashIdx = normalized.indexOf('/');
  const queryIdx = normalized.indexOf('?');
  const hashIdx = normalized.indexOf('#');
  const delimiters = [slashIdx, queryIdx, hashIdx].filter((idx) => idx >= 0);
  const firstDelimiter = delimiters.length > 0 ? Math.min(...delimiters) : Infinity;
  if (colonIdx < firstDelimiter && match[1]) {
    return match[1].toLowerCase();
  }
  return null;
}

export function isSafeLinkUrl(rawUrl: string): boolean {
  const normalized = stripUrlControlAndWhitespace(rawUrl);
  if (!normalized || normalized.startsWith('//')) {
    return false;
  }

  const scheme = extractScheme(normalized);
  if (scheme !== null) {
    return scheme === 'https' || scheme === 'http' || scheme === 'mailto' || scheme === 'tel';
  }

  // Reject bare obfuscated dangerous schemes without valid delimiter ordering
  if (/^(javascript|vbscript|data):/i.test(normalized)) {
    return false;
  }

  return true;
}

export function isSafePreviewImageUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\r\n]+$/i.test(trimmed);
}

export function isSafeExportImageUrl(rawUrl: string): boolean {
  if (isSafePreviewImageUrl(rawUrl)) {
    return true;
  }
  const normalized = stripUrlControlAndWhitespace(rawUrl);
  if (!normalized || normalized.startsWith('//')) {
    return false;
  }
  const scheme = extractScheme(normalized);
  if (scheme !== null) {
    return scheme === 'https' || scheme === 'http';
  }
  if (/^(javascript|vbscript|data):/i.test(normalized)) {
    return false;
  }
  return true;
}

export function normalizeHexColor(
  raw: string | undefined,
  fallback = '#FFFFFF'
): string {
  const safeFallback = /^#[0-9a-fA-F]{6}$/.test(fallback.trim())
    ? fallback.trim().toUpperCase()
    : '#FFFFFF';
  if (!raw) return safeFallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toUpperCase()}`;
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.toUpperCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return safeFallback;
}

export function parseHexColorToRgb(hex: string): {
  r: number;
  g: number;
  b: number;
} {
  const normalized = normalizeHexColor(hex);
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  return { r, g, b };
}

export function isDarkHexColor(hex: string): boolean {
  const { r, g, b } = parseHexColorToRgb(hex);
  const toLinear = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const luminance =
    0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance < 0.35;
}

export function buildMarkdownOutputFilename(
  sourceName: string | undefined,
  fallbackBase: string,
  ext: 'pdf' | 'html' | 'md'
): string {
  const raw = (sourceName ?? '').trim();
  const stripped = raw
    ? raw.replace(/\.(md|markdown|html|htm|pdf)$/i, '').trim()
    : '';
  const cleanBase = sanitizeDownloadFilename(stripped || fallbackBase, fallbackBase);
  return `${cleanBase}.${ext}`;
}

export function extractDocumentTitle(
  markdownOrSource: string,
  sourceName?: string
): string {
  const headingMatch = markdownOrSource.match(/^\s{0,3}#\s+(.+?)(?:\s+#+)?\s*$/m);
  if (headingMatch?.[1]) {
    return headingMatch[1].trim();
  }
  if (sourceName) {
    const clean = sourceName.replace(/\.(md|markdown|html|htm)$/i, '').trim();
    if (clean) return clean;
  }
  return 'Document';
}

export function computeTextStats(text: string): TextStats {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const characters = text.length;
  const lines = text.length === 0 ? 0 : text.split(/\r\n|\r|\n/).length;
  const bytes = new TextEncoder().encode(text).length;
  return { words, characters, lines, bytes };
}

export function buildStandaloneHtmlDocument(
  sanitizedBodyHtml: string,
  title: string,
  includeStyles: boolean
): string {
  const safeTitle = escapeHtml(title.trim() || 'Document');
  const styleBlock = includeStyles
    ? `\n    <style>
      :root { color-scheme: light dark; }
      body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; max-width: 72ch; margin: 2.5rem auto; padding: 0 1.25rem; }
      img { max-width: 100%; height: auto; }
      pre { overflow-x: auto; padding: 0.9rem 1rem; border-radius: 8px; border: 1px solid rgba(128, 128, 128, 0.35); }
      code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
      blockquote { margin: 1rem 0; padding: 0.25rem 1rem; border-left: 3px solid currentColor; }
      table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
      th, td { border: 1px solid rgba(128, 128, 128, 0.35); padding: 0.5rem 0.75rem; text-align: left; }
    </style>`
    : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>${styleBlock}
  </head>
  <body>
    <main>
${sanitizedBodyHtml}
    </main>
  </body>
</html>
`;
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function createHeadingSlugger(): (text: string) => string {
  const counts = new Map<string, number>();
  return (text: string): string => {
    const base = slugifyHeading(text) || 'section';
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${seen}`;
  };
}

function normalizeRelativeImagePath(rawPath: string): string {
  const withoutHashOrQuery = rawPath.split('#')[0]?.split('?')[0] ?? '';
  let decoded = withoutHashOrQuery;
  try {
    decoded = decodeURIComponent(withoutHashOrQuery);
  } catch {
    decoded = withoutHashOrQuery;
  }
  return decoded
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '')
    .trim();
}

export function resolveLocalImageDataUrl(
  src: string,
  localImages?: Readonly<Record<string, string>>
): string | null {
  if (!localImages) return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  const compact = stripUrlControlAndWhitespace(trimmed);
  if (!compact || compact.startsWith('//')) return null;
  if (extractScheme(compact) !== null) return null;

  const targetPath = normalizeRelativeImagePath(trimmed);
  if (!targetPath) return null;
  const targetLower = targetPath.toLowerCase();
  const targetBase = targetPath.split('/').pop() ?? targetPath;
  const targetBaseLower = targetBase.toLowerCase();

  const entries: Array<{ path: string; lower: string; base: string; baseLower: string; dataUrl: string }> = [];
  for (const [key, val] of Object.entries(localImages)) {
    if (!isSafePreviewImageUrl(val)) continue;
    const normKey = normalizeRelativeImagePath(key);
    if (!normKey) continue;
    const base = normKey.split('/').pop() ?? normKey;
    entries.push({
      path: normKey,
      lower: normKey.toLowerCase(),
      base,
      baseLower: base.toLowerCase(),
      dataUrl: val,
    });
  }

  for (const entry of entries) {
    if (entry.path === targetPath) return entry.dataUrl;
  }
  for (const entry of entries) {
    if (entry.lower === targetLower) return entry.dataUrl;
  }
  for (const entry of entries) {
    if (entry.base === targetBase) return entry.dataUrl;
  }
  for (const entry of entries) {
    if (entry.baseLower === targetBaseLower) return entry.dataUrl;
  }
  return null;
}

export function isWinAnsiCodePoint(code: number): boolean {
  if (code === 0x09 || code === 0x0a || code === 0x0d) return true;
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0xa0 && code <= 0xff) return true;
  return WINDOWS_1252_EXTRA_CODES.has(code);
}

export function sanitizeTextForWinAnsi(input: string): {
  text: string;
  substitutedCount: number;
} {
  let out = '';
  let substitutedCount = 0;

  for (const ch of input) {
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (isWinAnsiCodePoint(code)) {
      out += ch;
      continue;
    }

    const mapped = UNICODE_ASCII_FALLBACKS[ch];
    if (mapped !== undefined) {
      out += mapped;
      if (mapped !== '' && mapped !== ' ') {
        substitutedCount += 1;
      }
      continue;
    }

    out += '?';
    substitutedCount += 1;
  }

  return { text: out, substitutedCount };
}
