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
  '\u2500': '-',
  '\u2501': '-',
  '\u2502': '|',
  '\u2503': '|',
  '\u250C': '+',
  '\u2510': '+',
  '\u2514': '`',
  '\u2517': '`',
  '\u2518': '+',
  '\u251C': '|',
  '\u2523': '|',
  '\u2524': '|',
  '\u252C': '+',
  '\u2534': '+',
  '\u253C': '+',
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
      pre { overflow-x: auto; padding: 0.9rem 1rem; border-radius: 8px; border: 1px solid rgba(128, 128, 128, 0.35); line-height: 1.45; }
      code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
      pre code { display: block; white-space: pre; line-height: 1.45; }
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

interface FenceMarker {
  char: '`' | '~';
  length: number;
}

function matchOpeningFence(line: string): FenceMarker | null {
  const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
  const marker = match?.[1];
  const info = match?.[2] ?? '';
  if (!marker) return null;
  const char = marker[0] === '~' ? '~' : '`';
  if (char === '`' && info.includes('`')) {
    return null;
  }
  return { char, length: marker.length };
}

function isClosingFence(line: string, openFence: FenceMarker): boolean {
  const match = line.match(/^ {0,3}(`+|~+)[ \t]*$/);
  const marker = match?.[1];
  if (!marker) return false;
  return marker[0] === openFence.char && marker.length >= openFence.length;
}

function isMarkdownTableDelimiterRow(line: string): boolean {
  return (
    /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*$/.test(line) ||
    /^[ \t]*\|[ \t]*:?-{2,}:?[ \t]*\|[ \t]*$/.test(line)
  );
}

function isUnicodeTreeBranchLine(line: string): boolean {
  return /^[ \t]*(?:[│┃][ \t]*)*[├└┣┗](?:[─━]+|-+|[ \t]+\S)/.test(line);
}

function isAsciiTreeBranchLine(line: string): boolean {
  if (isMarkdownTableDelimiterRow(line)) return false;
  return /^[ \t]*(?:\|[ \t]*)*(?:\|--+|\+--+|\\--+|`--+)(?:[ \t]+\S|[^-:\s|])/.test(line);
}

function isUnicodeVerticalLine(line: string): boolean {
  return /^[ \t]*[│┃](?:[ \t]*$|[ \t]+\S)/.test(line);
}

function isAsciiVerticalSpacerLine(line: string): boolean {
  return /^[ \t]*\|(?:[ \t]*\|)*[ \t]*$/.test(line);
}

function isTreeBranchLine(line: string): boolean {
  return isUnicodeTreeBranchLine(line) || isAsciiTreeBranchLine(line);
}

function isTreeConnectorLine(line: string): boolean {
  return isTreeBranchLine(line) || isUnicodeVerticalLine(line);
}

function getIndentWidth(line: string): number {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') {
      width += 1;
    } else if (ch === '\t') {
      width += 4;
    } else {
      break;
    }
  }
  return width;
}

function isValidTreeRootLine(line: string): boolean {
  if (line.trim().length === 0) return false;
  if (/^[ \t]*#{1,6}(?:[ \t]|$)/.test(line)) return false;
  if (/^[ \t]*>/.test(line)) return false;
  if (/^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|={3,}[ \t]*)$/.test(line)) {
    return false;
  }
  if (/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/.test(line)) return false;
  if (/^ {0,3}(?:`{3,}|~{3,})/.test(line)) return false;
  if (isMarkdownTableDelimiterRow(line) || /^[ \t]*\|.*\|[ \t]*$/.test(line)) {
    return false;
  }
  return true;
}

function isIndentedTreeContinuation(line: string, lastTreeIndent: number): boolean {
  if (line.trim().length === 0) return false;
  if (getIndentWidth(line) < lastTreeIndent + 2) return false;
  if (matchOpeningFence(line)) return false;
  return isValidTreeRootLine(line);
}

function computeSafeBacktickFence(lines: readonly string[]): string {
  let maxRun = 0;
  for (const line of lines) {
    const runs = line.match(/`+/g);
    if (!runs) continue;
    for (const run of runs) {
      if (run.length > maxRun) {
        maxRun = run.length;
      }
    }
  }
  return '`'.repeat(Math.max(3, maxRun + 1));
}

export function normalizeMarkdownTreeBlocks(markdown: string): string {
  if (!markdown) return markdown;

  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r\n|\r|\n/);
  const output: string[] = [];

  let openFence: FenceMarker | null = null;
  let prevOutputIsRootCandidate = false;
  let modified = false;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (openFence) {
      output.push(line);
      if (isClosingFence(line, openFence)) {
        openFence = null;
      }
      prevOutputIsRootCandidate = false;
      i += 1;
      continue;
    }

    const fenceStart = matchOpeningFence(line);
    if (fenceStart) {
      openFence = fenceStart;
      output.push(line);
      prevOutputIsRootCandidate = false;
      i += 1;
      continue;
    }

    if (isTreeConnectorLine(line)) {
      let j = i;
      let connectorCount = 0;
      let branchCount = 0;
      let lastTreeIndent = getIndentWidth(line);

      while (j < lines.length) {
        const curr = lines[j] ?? '';
        if (curr.trim().length === 0 || matchOpeningFence(curr)) {
          break;
        }

        if (isTreeConnectorLine(curr)) {
          connectorCount += 1;
          if (isTreeBranchLine(curr)) {
            branchCount += 1;
          }
          lastTreeIndent = getIndentWidth(curr);
          j += 1;
          continue;
        }

        if (isAsciiVerticalSpacerLine(curr)) {
          let k = j + 1;
          while (k < lines.length && isAsciiVerticalSpacerLine(lines[k] ?? '')) {
            k += 1;
          }
          const nextNonSpacer = k < lines.length ? (lines[k] ?? '') : '';
          if (
            nextNonSpacer.trim().length > 0 &&
            !matchOpeningFence(nextNonSpacer) &&
            isTreeConnectorLine(nextNonSpacer)
          ) {
            j = k;
            continue;
          }
          break;
        }

        if (isIndentedTreeContinuation(curr, lastTreeIndent)) {
          j += 1;
          continue;
        }

        break;
      }

      if (connectorCount >= 2 && branchCount >= 1) {
        const blockLines: string[] = [];
        if (prevOutputIsRootCandidate && output.length > 0) {
          const prevLine = output[output.length - 1];
          if (prevLine !== undefined && isValidTreeRootLine(prevLine)) {
            output.pop();
            blockLines.push(prevLine);
          }
        }
        blockLines.push(...lines.slice(i, j));
        const fence = computeSafeBacktickFence(blockLines);
        output.push(`${fence}text`, ...blockLines, fence);
        modified = true;
      } else {
        output.push(...lines.slice(i, j));
      }

      prevOutputIsRootCandidate = false;
      i = j;
      continue;
    }

    output.push(line);
    prevOutputIsRootCandidate = isValidTreeRootLine(line);
    i += 1;
  }

  return modified ? output.join(eol) : markdown;
}
