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
  '\u26A0': '[!]',
  '\u211D': 'R',
  '\u2115': 'N',
  '\u2124': 'Z',
  '\u2102': 'C',
  '\u211A': 'Q',
  '\u0259': 'e',
  '\u2500': '-',
  '\u2501': '-',
  '\u2504': '-',
  '\u2505': '-',
  '\u2508': '-',
  '\u2509': '-',
  '\u254C': '-',
  '\u254D': '-',
  '\u2550': '=',
  '\u2502': '|',
  '\u2503': '|',
  '\u2506': '|',
  '\u2507': '|',
  '\u250A': '|',
  '\u250B': '|',
  '\u254E': '|',
  '\u254F': '|',
  '\u2551': '|',
  '\u250C': '+',
  '\u250D': '+',
  '\u250E': '+',
  '\u250F': '+',
  '\u2510': '+',
  '\u2511': '+',
  '\u2512': '+',
  '\u2513': '+',
  '\u2514': '`',
  '\u2515': '+',
  '\u2516': '+',
  '\u2517': '+',
  '\u2518': '+',
  '\u2519': '+',
  '\u251A': '+',
  '\u251B': '+',
  '\u251C': '|',
  '\u251D': '+',
  '\u251E': '+',
  '\u251F': '+',
  '\u2520': '+',
  '\u2521': '+',
  '\u2522': '+',
  '\u2523': '+',
  '\u2524': '+',
  '\u2525': '+',
  '\u2526': '+',
  '\u2527': '+',
  '\u2528': '+',
  '\u2529': '+',
  '\u252A': '+',
  '\u252B': '+',
  '\u252C': '+',
  '\u252D': '+',
  '\u252E': '+',
  '\u252F': '+',
  '\u2530': '+',
  '\u2531': '+',
  '\u2532': '+',
  '\u2533': '+',
  '\u2534': '+',
  '\u2535': '+',
  '\u2536': '+',
  '\u2537': '+',
  '\u2538': '+',
  '\u2539': '+',
  '\u253A': '+',
  '\u253B': '+',
  '\u253C': '+',
  '\u253D': '+',
  '\u253E': '+',
  '\u253F': '+',
  '\u2540': '+',
  '\u2541': '+',
  '\u2542': '+',
  '\u2543': '+',
  '\u2544': '+',
  '\u2545': '+',
  '\u2546': '+',
  '\u2547': '+',
  '\u2548': '+',
  '\u2549': '+',
  '\u254A': '+',
  '\u254B': '+',
  '\u2554': '+',
  '\u2557': '+',
  '\u255A': '+',
  '\u255D': '+',
  '\u2560': '+',
  '\u2563': '+',
  '\u2566': '+',
  '\u2569': '+',
  '\u256C': '+',
  '\u256D': '+',
  '\u256E': '+',
  '\u256F': '+',
  '\u2570': '+',
  '\u25B8': '>',
  '\u25B9': '>',
  '\u25BE': 'v',
  '\u25BF': 'v',
  '\u25B4': '^',
  '\u25B5': '^',
};

export function validateMarkdownFile(file: File): FileValidationResult {
  const typeCheck = validateFileType(file, ALLOWED_MARKDOWN_MIMES, ALLOWED_MARKDOWN_EXTS);
  if (!typeCheck.ok) {
    return {
      ok: false,
      message: `Malaf expected a Markdown file (.md, .markdown). ${typeCheck.message}`,
    };
  }
  return validateFileSize(file, MAX_MARKDOWN_BYTES);
}

export function validateHtmlFile(file: File): FileValidationResult {
  const typeCheck = validateFileType(file, ALLOWED_HTML_MIMES, ALLOWED_HTML_EXTS);
  if (!typeCheck.ok) {
    return {
      ok: false,
      message: `Malaf expected an HTML file (.html, .htm). ${typeCheck.message}`,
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

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
const GFM_TABLE_SEPARATOR_RE = /^\s*\|?(?:\s*:?-{1,}:?\s*\|)+\s*:?-{0,}:?\s*$/;
const TREE_LINE_RE =
  /^\s*(?:(?:[│|]\s*)*(?:[├└┌┐┘┤┬┴┼])|(?:[|`+]-{2,}))/;
const INDENTED_LINE_RE = /^(?: {2,}|\t+)\S/;

const STRUCTURAL_LINE_PATTERNS: readonly RegExp[] = [
  /^\s{0,3}#{1,6}(?:\s|$)/,
  /^\s{0,3}>/,
  /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/,
  /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/,
  /^\s{0,3}(?:=+|-+)\s*$/,
  /^\s{0,3}<[A-Za-z!/]/,
];

interface MarkdownFence {
  char: string;
  length: number;
}

function matchFenceOpening(line: string): MarkdownFence | null {
  const match = FENCE_OPEN_RE.exec(line);
  const marker = match?.[1];
  const char = marker?.[0];
  if (!match || !marker || !char) return null;
  if (char === '`' && line.slice(match[0].length).includes('`')) return null;
  return { char, length: marker.length };
}

function isFenceClosing(line: string, fence: MarkdownFence): boolean {
  const trimmed = line.replace(/^ {0,3}/, '');
  if (!trimmed.startsWith(fence.char.repeat(fence.length))) return false;
  return Array.from(trimmed).every((ch) => ch === fence.char || /\s/.test(ch));
}

function isMarkdownStructuralLine(line: string): boolean {
  return STRUCTURAL_LINE_PATTERNS.some((pattern) => pattern.test(line));
}

function isTreeLine(line: string): boolean {
  if (GFM_TABLE_SEPARATOR_RE.test(line)) return false;
  return TREE_LINE_RE.test(line);
}

function isRootCandidateLine(line: string): boolean {
  if (!line.trim() || INDENTED_LINE_RE.test(line)) return false;
  if (/^\s*\|/.test(line)) return false;
  if (isMarkdownStructuralLine(line) || isTreeLine(line)) return false;
  const trimmed = line.trim();
  if (/\s/.test(trimmed)) {
    return /[\\/]$/.test(trimmed) || /\.[A-Za-z0-9]{1,10}$/.test(trimmed);
  }
  return !/[.!?;:,]$/.test(trimmed);
}

function findStructuredBlock(
  lines: readonly string[],
  start: number,
  regionEnd: number
): { start: number; end: number } | null {
  const first = lines[start] ?? '';

  if (isTreeLine(first)) {
    let end = start;
    while (end < regionEnd) {
      const line = lines[end] ?? '';
      if (isTreeLine(line) || INDENTED_LINE_RE.test(line)) {
        end += 1;
      } else {
        break;
      }
    }
    return end > start ? { start, end } : null;
  }

  if (!isRootCandidateLine(first)) return null;

  const second = start + 1 < regionEnd ? lines[start + 1] ?? '' : '';
  if (isTreeLine(second)) {
    let end = start + 1;
    while (end < regionEnd) {
      const line = lines[end] ?? '';
      if (isTreeLine(line) || INDENTED_LINE_RE.test(line)) {
        end += 1;
      } else {
        break;
      }
    }
    return { start, end };
  }

  let end = start + 1;
  while (end < regionEnd && INDENTED_LINE_RE.test(lines[end] ?? '')) {
    end += 1;
  }
  if (end - (start + 1) >= 2) {
    return { start, end };
  }
  return null;
}

function createCodeFence(lines: readonly string[]): string {
  let longestRun = 0;
  for (const line of lines) {
    for (const match of line.matchAll(/`+/g)) {
      longestRun = Math.max(longestRun, match[0].length);
    }
  }
  return '`'.repeat(Math.max(3, longestRun + 1));
}

/**
 * Wraps un-fenced directory tree and indented directory blocks in a fenced
 * code block so Markdown parsers preserve their line breaks and indentation
 * instead of collapsing them into paragraph prose. Existing fenced blocks are
 * left untouched.
 */
export function preserveMarkdownTreeBlocks(
  markdown: string,
  options?: { preserveMath?: boolean }
): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r\n|\n|\r/);
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const opening = matchFenceOpening(line);
    if (opening) {
      out.push(line);
      i += 1;
      while (i < lines.length) {
        const fencedLine = lines[i] ?? '';
        out.push(fencedLine);
        i += 1;
        if (isFenceClosing(fencedLine, opening)) break;
      }
      continue;
    }

    if (options?.preserveMath && /^[ \t]*\$\$/.test(line)) {
      if (/^[ \t]*\$\$[ \t]*(?:\\.|[^$\n])+?[ \t]*\$\$[ \t]*$/.test(line)) {
        out.push(line);
        i += 1;
        continue;
      }
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        const candidate = lines[j] ?? '';
        if (!candidate.trim()) break;
        if (/^[ \t]*\$\$[ \t]*$/.test(candidate)) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        for (let j = i; j <= closeIdx; j += 1) {
          out.push(lines[j] ?? '');
        }
        i = closeIdx + 1;
        continue;
      }
    }

    if (!line.trim() || isMarkdownStructuralLine(line)) {
      out.push(line);
      i += 1;
      continue;
    }

    let regionEnd = i;
    while (regionEnd < lines.length) {
      const regionLine = lines[regionEnd] ?? '';
      if (!regionLine.trim()) break;
      if (matchFenceOpening(regionLine)) break;
      if (regionEnd > i && isMarkdownStructuralLine(regionLine)) break;
      regionEnd += 1;
    }

    let cursor = i;
    while (cursor < regionEnd) {
      const block = findStructuredBlock(lines, cursor, regionEnd);
      if (!block) {
        out.push(lines[cursor] ?? '');
        cursor += 1;
        continue;
      }

      const blockLines = lines.slice(block.start, block.end);
      if (out.length > 0 && (out[out.length - 1] ?? '').trim() !== '') {
        out.push('');
      }
      const fence = createCodeFence(blockLines);
      out.push(fence, ...blockLines, fence);
      if (block.end < regionEnd) {
        out.push('');
      }
      cursor = block.end;
    }

    i = regionEnd;
  }

  return out.join(eol);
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

export function parseDataImageUrl(
  rawUrl: string
): { mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; bytes: Uint8Array } | null {
  const match = rawUrl
    .trim()
    .match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([a-z0-9+/=\r\n]+)$/i);
  if (!match?.[2]) return null;
  const rawMime = (match[1] ?? '').toLowerCase();
  const mime =
    rawMime === 'jpg' ? 'image/jpeg' : (`image/${rawMime}` as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif');
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64Bytes(match[2]);
  } catch {
    return null;
  }
  if (bytes.length === 0) return null;
  return { mime, bytes };
}

export function decodeBase64Bytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  if (cleaned.length % 4 === 1) {
    throw new Error('Invalid base64');
  }
  const padIndex = cleaned.indexOf('=');
  if (padIndex !== -1) {
    const rest = cleaned.slice(padIndex);
    if (rest.length > 2 || !/^=+$/.test(rest) || cleaned.length % 4 !== 0) {
      throw new Error('Invalid base64');
    }
  }

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const a = alphabet.indexOf(cleaned[i] ?? 'A');
    const b = alphabet.indexOf(cleaned[i + 1] ?? 'A');
    const cChar = cleaned[i + 2] ?? '=';
    const dChar = cleaned[i + 3] ?? '=';
    const c = cChar === '=' ? 0 : alphabet.indexOf(cChar);
    const d = dChar === '=' ? 0 : alphabet.indexOf(dChar);
    if (a < 0 || b < 0 || c < 0 || d < 0) {
      throw new Error('Invalid base64');
    }
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    out.push((triple >> 16) & 0xff);
    if (cChar !== '=') out.push((triple >> 8) & 0xff);
    if (dChar !== '=') out.push(triple & 0xff);
  }
  return Uint8Array.from(out);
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

export function slugifyMarkdownHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

export function createHeadingSlugger(): (text: string) => string {
  const counts = new Map<string, number>();
  return (text: string): string => {
    const base = slugifyMarkdownHeading(text) || 'section';
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };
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

export type PdfFontKind = 'winansi' | 'symbol';

export interface PdfFontRun {
  fontKind: PdfFontKind;
  text: string;
}

// Verified non-PUA Unicode code points supported natively by pdf-lib's StandardFonts.Symbol.
const PDF_SYMBOL_CODES = new Set<number>([
  0x0391, 0x0392, 0x0393, 0x0394, 0x0395, 0x0396, 0x0397, 0x0398,
  0x0399, 0x039a, 0x039b, 0x039c, 0x039d, 0x039e, 0x039f, 0x03a0,
  0x03a1, 0x03a3, 0x03a4, 0x03a5, 0x03a6, 0x03a7, 0x03a8, 0x03a9,
  0x03b1, 0x03b2, 0x03b3, 0x03b4, 0x03b5, 0x03b6, 0x03b7, 0x03b8,
  0x03b9, 0x03ba, 0x03bb, 0x03bc, 0x03bd, 0x03be, 0x03bf, 0x03c0,
  0x03c1, 0x03c2, 0x03c3, 0x03c4, 0x03c5, 0x03c6, 0x03c7, 0x03c8,
  0x03c9, 0x03d1, 0x03d2, 0x03d5, 0x03d6,
  0x2032, 0x2033, 0x2044,
  0x2111, 0x2118, 0x211c, 0x2126, 0x2135,
  0x2190, 0x2191, 0x2192, 0x2193, 0x2194, 0x21b5,
  0x21d0, 0x21d1, 0x21d2, 0x21d3, 0x21d4,
  0x2200, 0x2202, 0x2203, 0x2205, 0x2206, 0x2207, 0x2208, 0x2209,
  0x220b, 0x220f, 0x2211, 0x2212, 0x2215, 0x2217, 0x221a, 0x221d,
  0x221e, 0x2220, 0x2227, 0x2228, 0x2229, 0x222a, 0x222b, 0x2234,
  0x223c, 0x2245, 0x2248, 0x2260, 0x2261, 0x2264, 0x2265, 0x2282,
  0x2283, 0x2284, 0x2286, 0x2287, 0x2295, 0x2297, 0x22a5, 0x22c5,
  0x2320, 0x2321, 0x2329, 0x232a, 0x25ca,
  0x2660, 0x2663, 0x2665, 0x2666,
]);

export function isPdfSymbolCodePoint(code: number): boolean {
  return PDF_SYMBOL_CODES.has(code);
}

export function isWinAnsiCodePoint(code: number): boolean {
  if (code === 0x09 || code === 0x0a || code === 0x0d) return true;
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0xa0 && code <= 0xff) return true;
  return WINDOWS_1252_EXTRA_CODES.has(code);
}

export function segmentTextForPdfFonts(input: string): {
  runs: PdfFontRun[];
  substitutedCount: number;
} {
  const runs: PdfFontRun[] = [];
  let substitutedCount = 0;

  const pushRun = (fontKind: PdfFontKind, text: string): void => {
    if (!text) return;
    const prev = runs[runs.length - 1];
    if (prev && prev.fontKind === fontKind) {
      prev.text += text;
    } else {
      runs.push({ fontKind, text });
    }
  };

  for (const ch of input) {
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (isWinAnsiCodePoint(code)) {
      pushRun('winansi', ch);
      continue;
    }
    if (isPdfSymbolCodePoint(code)) {
      pushRun('symbol', ch);
      continue;
    }
    const mapped = UNICODE_ASCII_FALLBACKS[ch];
    if (mapped !== undefined) {
      pushRun('winansi', mapped);
      if (mapped !== '' && mapped !== ' ') {
        substitutedCount += 1;
      }
      continue;
    }
    pushRun('winansi', '?');
    substitutedCount += 1;
  }

  return { runs, substitutedCount };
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
