import type { Token, Tokens } from 'marked';
import type { PDFDict, PDFFont, PDFImage, PDFPage } from 'pdf-lib';
import { assertNotAborted } from '../image/shared.ts';
import {
  createEmptyPdfDocument,
  savePdfLibDocumentToBlob,
} from '../pdf/pdf-lib-client.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import {
  lexMarkdownTokens,
  parseMarkdownToSanitizedFragment,
} from './markdown-engine.ts';
import type {
  MarkdownToPdfInput,
  MarkdownToPdfOptions,
  MarkdownToPdfResult,
  PdfBlock,
  PdfInlineSpan,
  PdfListItemBlock,
} from './markdown-types.ts';
import {
  buildMarkdownOutputFilename,
  computeTextStats,
  createHeadingSlugger,
  extractDocumentTitle,
  isDarkHexColor,
  isSafeLinkUrl,
  isSafePreviewImageUrl,
  normalizeHexColor,
  parseHexColorToRgb,
  resolveLocalImageDataUrl,
  sanitizeTextForWinAnsi,
  slugifyHeading,
} from './markdown-utils.ts';

interface InlineStyle {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  link?: boolean;
  href?: string;
}

const PAGE_DIMENSIONS: Readonly<
  Record<MarkdownToPdfOptions['pageSize'], { width: number; height: number }>
> = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
};

const MARGIN_POINTS: Readonly<Record<MarkdownToPdfOptions['margins'], number>> = {
  narrow: 36,
  normal: 54,
  wide: 72,
};

const FONT_SCALE_BASE: Readonly<Record<MarkdownToPdfOptions['fontScale'], number>> = {
  compact: 9.5,
  standard: 11,
  large: 12.5,
};

function mergeSpans(spans: PdfInlineSpan[]): PdfInlineSpan[] {
  const out: PdfInlineSpan[] = [];
  for (const span of spans) {
    if (!span.text) continue;
    const prev = out[out.length - 1];
    if (
      prev &&
      Boolean(prev.bold) === Boolean(span.bold) &&
      Boolean(prev.italic) === Boolean(span.italic) &&
      Boolean(prev.code) === Boolean(span.code) &&
      Boolean(prev.strike) === Boolean(span.strike) &&
      Boolean(prev.link) === Boolean(span.link) &&
      prev.href === span.href
    ) {
      prev.text += span.text;
    } else {
      out.push({ ...span });
    }
  }
  return out;
}

function collectDomInlineSpans(
  node: Node,
  style: InlineStyle,
  out: PdfInlineSpan[]
): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = (node.textContent ?? '').replace(/\s+/g, ' ');
    if (raw) {
      out.push({ text: raw, ...style });
    }
    return;
  }

  if (!(node instanceof Element)) return;
  const tag = node.tagName.toLowerCase();

  if (tag === 'br') {
    out.push({ text: '\n', ...style });
    return;
  }

  if (tag === 'input' && (node.getAttribute('type') ?? '').toLowerCase() === 'checkbox') {
    out.push({
      text: node.hasAttribute('checked') ? '[x] ' : '[ ] ',
      ...style,
    });
    return;
  }

  if (tag === 'img') {
    const alt = (node.getAttribute('alt') ?? '').trim();
    out.push({
      text: alt ? `[Image: ${alt}]` : '[Image]',
      italic: true,
      ...style,
    });
    return;
  }

  const nextStyle: InlineStyle = { ...style };
  if (tag === 'strong' || tag === 'b') nextStyle.bold = true;
  if (tag === 'em' || tag === 'i') nextStyle.italic = true;
  if (tag === 'code') nextStyle.code = true;
  if (tag === 'del' || tag === 's') nextStyle.strike = true;
  if (tag === 'a') {
    const rawHref = (node.getAttribute('href') ?? '').trim();
    if (rawHref && isSafeLinkUrl(rawHref)) {
      nextStyle.link = true;
      nextStyle.href = rawHref;
    }
  }

  for (const child of Array.from(node.childNodes)) {
    collectDomInlineSpans(child, nextStyle, out);
  }
}

function extractListItemsFromDom(
  listEl: Element,
  ordered: boolean
): PdfListItemBlock[] {
  const startRaw = Number.parseInt(listEl.getAttribute('start') ?? '1', 10);
  let counter = Number.isFinite(startRaw) ? startRaw : 1;
  const items: PdfListItemBlock[] = [];

  for (const child of Array.from(listEl.children)) {
    if (child.tagName.toLowerCase() !== 'li') continue;
    const marker = ordered ? `${counter}.` : '•';
    counter += 1;

    const inlineSpans: PdfInlineSpan[] = [];
    const nestedLists: PdfListItemBlock[] = [];

    for (const liChild of Array.from(child.childNodes)) {
      if (liChild instanceof Element) {
        const childTag = liChild.tagName.toLowerCase();
        if (childTag === 'ul' || childTag === 'ol') {
          nestedLists.push(...extractListItemsFromDom(liChild, childTag === 'ol'));
          continue;
        }
      }
      collectDomInlineSpans(liChild, {}, inlineSpans);
    }

    const merged = mergeSpans(inlineSpans);
    if (merged.length > 0 && merged[0]) {
      merged[0].text = merged[0].text.replace(/^\s+/, '');
    }
    items.push({
      marker,
      spans: merged,
      children: nestedLists,
    });
  }

  return items;
}

function extractTableFromDom(tableEl: Element): PdfBlock {
  const headers: PdfInlineSpan[][] = [];
  const rows: PdfInlineSpan[][][] = [];

  const allRows = Array.from(tableEl.querySelectorAll('tr'));
  let usedHeaderRow = false;

  for (const tr of allRows) {
    const cellEls = Array.from(tr.children).filter((child) => {
      const tag = child.tagName.toLowerCase();
      return tag === 'th' || tag === 'td';
    });
    if (cellEls.length === 0) continue;

    const rowSpans = cellEls.map((cell) => {
      const spans: PdfInlineSpan[] = [];
      collectDomInlineSpans(cell, {}, spans);
      const merged = mergeSpans(spans);
      if (merged[0]) merged[0].text = merged[0].text.trimStart();
      return merged;
    });

    const isHeader =
      !usedHeaderRow &&
      (tr.parentElement?.tagName.toLowerCase() === 'thead' ||
        cellEls.every((c) => c.tagName.toLowerCase() === 'th'));

    if (isHeader) {
      headers.push(...rowSpans);
      usedHeaderRow = true;
    } else {
      rows.push(rowSpans);
    }
  }

  if (headers.length === 0 && rows.length > 0) {
    const first = rows.shift();
    if (first) headers.push(...first);
  }

  return { kind: 'table', headers, rows };
}

function isEmbeddableLocalImageSrc(
  src: string,
  localImages?: Readonly<Record<string, string>>
): boolean {
  return isSafePreviewImageUrl(src) || resolveLocalImageDataUrl(src, localImages) !== null;
}

function extractStandaloneDomImage(
  el: Element
): { alt: string; src: string; href?: string } | null {
  const tag = el.tagName.toLowerCase();
  if (tag === 'img') {
    return {
      alt: (el.getAttribute('alt') ?? '').trim(),
      src: (el.getAttribute('src') ?? '').trim(),
    };
  }
  if (tag === 'a') {
    const meaningfulChildren = Array.from(el.childNodes).filter((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        return Boolean((node.textContent ?? '').trim());
      }
      return node instanceof Element;
    });
    if (
      meaningfulChildren.length === 1 &&
      meaningfulChildren[0] instanceof Element &&
      meaningfulChildren[0].tagName.toLowerCase() === 'img'
    ) {
      const img = meaningfulChildren[0];
      const rawHref = (el.getAttribute('href') ?? '').trim();
      return {
        alt: (img.getAttribute('alt') ?? '').trim(),
        src: (img.getAttribute('src') ?? '').trim(),
        ...(rawHref && isSafeLinkUrl(rawHref) ? { href: rawHref } : {}),
      };
    }
  }
  return null;
}

export function sanitizedFragmentToPdfBlocks(
  fragment: DocumentFragment,
  localImages?: Readonly<Record<string, string>>
): PdfBlock[] {
  const blocks: PdfBlock[] = [];

  const walkBlockChildren = (parent: Node): void => {
    let trailingInlineSpans: PdfInlineSpan[] = [];

    const flushInline = (): void => {
      const merged = mergeSpans(trailingInlineSpans);
      if (merged.some((s) => s.text.trim().length > 0)) {
        if (merged[0]) merged[0].text = merged[0].text.trimStart();
        blocks.push({ kind: 'paragraph', spans: merged });
      }
      trailingInlineSpans = [];
    };

    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = (child.textContent ?? '').replace(/\s+/g, ' ');
        if (text.trim()) {
          trailingInlineSpans.push({ text });
        }
        continue;
      }
      if (!(child instanceof Element)) continue;

      const tag = child.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        flushInline();
        const level = Number(tag[1]) as 1 | 2 | 3 | 4 | 5 | 6;
        const spans: PdfInlineSpan[] = [];
        collectDomInlineSpans(child, {}, spans);
        const merged = mergeSpans(spans);
        if (merged[0]) merged[0].text = merged[0].text.trimStart();
        if (merged.length > 0) {
          blocks.push({ kind: 'heading', level, spans: merged });
        }
        continue;
      }

      if (tag === 'p') {
        flushInline();
        const meaningful = Array.from(child.childNodes).filter((node) => {
          if (node.nodeType === Node.TEXT_NODE) {
            return Boolean((node.textContent ?? '').trim());
          }
          return node instanceof Element;
        });
        if (meaningful.length === 1 && meaningful[0] instanceof Element) {
          const singleImg = extractStandaloneDomImage(meaningful[0]);
          if (singleImg) {
            blocks.push({ kind: 'image', ...singleImg });
            continue;
          }
        }
        const pendingSpans: PdfInlineSpan[] = [];
        const flushParagraphSpans = (): void => {
          const merged = mergeSpans(pendingSpans);
          if (merged.some((s) => s.text.trim().length > 0)) {
            if (merged[0]) merged[0].text = merged[0].text.trimStart();
            blocks.push({ kind: 'paragraph', spans: merged });
          }
          pendingSpans.length = 0;
        };
        for (const pChild of Array.from(child.childNodes)) {
          if (pChild instanceof Element) {
            const candidate = extractStandaloneDomImage(pChild);
            if (candidate && isEmbeddableLocalImageSrc(candidate.src, localImages)) {
              flushParagraphSpans();
              blocks.push({ kind: 'image', ...candidate });
              continue;
            }
          }
          collectDomInlineSpans(pChild, {}, pendingSpans);
        }
        flushParagraphSpans();
        continue;
      }

      if (tag === 'pre') {
        flushInline();
        const codeEl = child.querySelector('code');
        const className = codeEl?.getAttribute('class') ?? '';
        const langMatch = className.match(/\blanguage-([a-z0-9_-]+)/i);
        const rawText = (codeEl?.textContent ?? child.textContent ?? '').replace(
          /\r\n/g,
          '\n'
        );
        blocks.push({
          kind: 'code',
          language: langMatch?.[1] ?? '',
          text: rawText.replace(/\n+$/g, ''),
        });
        continue;
      }

      if (tag === 'blockquote') {
        flushInline();
        const spans: PdfInlineSpan[] = [];
        collectDomInlineSpans(child, {}, spans);
        const merged = mergeSpans(spans);
        if (merged[0]) merged[0].text = merged[0].text.trimStart();
        if (merged.length > 0) {
          blocks.push({ kind: 'blockquote', spans: merged });
        }
        continue;
      }

      if (tag === 'ul' || tag === 'ol') {
        flushInline();
        const ordered = tag === 'ol';
        const items = extractListItemsFromDom(child, ordered);
        if (items.length > 0) {
          blocks.push({ kind: 'list', ordered, items });
        }
        continue;
      }

      if (tag === 'table') {
        flushInline();
        blocks.push(extractTableFromDom(child));
        continue;
      }

      if (tag === 'img') {
        flushInline();
        blocks.push({
          kind: 'image',
          alt: (child.getAttribute('alt') ?? '').trim(),
          src: (child.getAttribute('src') ?? '').trim(),
        });
        continue;
      }

      if (tag === 'hr') {
        flushInline();
        blocks.push({ kind: 'hr' });
        continue;
      }

      if (tag === 'div' || tag === 'dl' || tag === 'dt' || tag === 'dd') {
        flushInline();
        walkBlockChildren(child);
        continue;
      }

      collectDomInlineSpans(child, {}, trailingInlineSpans);
    }

    flushInline();
  };

  walkBlockChildren(fragment);
  return blocks;
}

function collectTokenInlineSpans(
  tokens: readonly Token[] | undefined,
  style: InlineStyle,
  out: PdfInlineSpan[]
): void {
  if (!tokens) return;
  for (const token of tokens) {
    switch (token.type) {
      case 'text': {
        const textTok = token as Tokens.Text;
        if (textTok.tokens && textTok.tokens.length > 0) {
          collectTokenInlineSpans(textTok.tokens, style, out);
        } else if (textTok.text) {
          out.push({ text: textTok.text.replace(/\s+/g, ' '), ...style });
        }
        break;
      }
      case 'escape':
        out.push({ text: (token as Tokens.Escape).text, ...style });
        break;
      case 'codespan':
        out.push({ text: (token as Tokens.Codespan).text, ...style, code: true });
        break;
      case 'br':
        out.push({ text: '\n', ...style });
        break;
      case 'strong':
        collectTokenInlineSpans(
          (token as Tokens.Strong).tokens,
          { ...style, bold: true },
          out
        );
        break;
      case 'em':
        collectTokenInlineSpans(
          (token as Tokens.Em).tokens,
          { ...style, italic: true },
          out
        );
        break;
      case 'del':
        collectTokenInlineSpans(
          (token as Tokens.Del).tokens,
          { ...style, strike: true },
          out
        );
        break;
      case 'link': {
        const linkTok = token as Tokens.Link;
        const rawHref = (linkTok.href ?? '').trim();
        const linkStyle: InlineStyle =
          rawHref && isSafeLinkUrl(rawHref)
            ? { ...style, link: true, href: rawHref }
            : style;
        collectTokenInlineSpans(linkTok.tokens, linkStyle, out);
        break;
      }
      case 'image': {
        const imgTok = token as Tokens.Image;
        out.push({
          text: imgTok.text ? `[Image: ${imgTok.text}]` : '[Image]',
          ...style,
          italic: true,
        });
        break;
      }
      case 'checkbox': {
        const cbTok = token as Tokens.Checkbox;
        out.push({ text: cbTok.checked ? '[x] ' : '[ ] ', ...style });
        break;
      }
      case 'html':
        // Skip raw HTML inline fragments in token-only path for security.
        break;
      default: {
        const generic = token as Tokens.Generic;
        if (generic.tokens) {
          collectTokenInlineSpans(generic.tokens, style, out);
        }
      }
    }
  }
}

function tokenListToItems(listTok: Tokens.List): PdfListItemBlock[] {
  const startNum = typeof listTok.start === 'number' ? listTok.start : 1;
  return listTok.items.map((item, idx) => {
    const marker = listTok.ordered ? `${startNum + idx}.` : '•';
    const spans: PdfInlineSpan[] = [];
    if (item.task) {
      spans.push({ text: item.checked ? '[x] ' : '[ ] ' });
    }
    const children: PdfListItemBlock[] = [];
    for (const sub of item.tokens) {
      if (sub.type === 'list') {
        children.push(...tokenListToItems(sub as Tokens.List));
      } else if (sub.type === 'text' || sub.type === 'paragraph') {
        collectTokenInlineSpans((sub as Tokens.Paragraph).tokens, {}, spans);
      } else {
        collectTokenInlineSpans([sub], {}, spans);
      }
    }
    return {
      marker,
      spans: mergeSpans(spans),
      children,
    };
  });
}

function extractStandaloneTokenImage(
  token: Token
): { alt: string; src: string; href?: string } | null {
  if (token.type === 'image') {
    const img = token as Tokens.Image;
    return { alt: img.text, src: img.href };
  }
  if (token.type === 'link') {
    const linkTok = token as Tokens.Link;
    const meaningful = linkTok.tokens.filter(
      (t) => !(t.type === 'text' && !(t as Tokens.Text).text.trim())
    );
    if (meaningful.length === 1 && meaningful[0]?.type === 'image') {
      const img = meaningful[0] as Tokens.Image;
      const rawHref = (linkTok.href ?? '').trim();
      return {
        alt: img.text,
        src: img.href,
        ...(rawHref && isSafeLinkUrl(rawHref) ? { href: rawHref } : {}),
      };
    }
  }
  return null;
}

export function markdownTokensToPdfBlocks(
  tokens: readonly Token[],
  localImages?: Readonly<Record<string, string>>
): PdfBlock[] {
  const blocks: PdfBlock[] = [];

  for (const token of tokens) {
    switch (token.type) {
      case 'heading': {
        const h = token as Tokens.Heading;
        const depth = Math.min(6, Math.max(1, h.depth)) as 1 | 2 | 3 | 4 | 5 | 6;
        const spans: PdfInlineSpan[] = [];
        collectTokenInlineSpans(h.tokens, {}, spans);
        blocks.push({ kind: 'heading', level: depth, spans: mergeSpans(spans) });
        break;
      }
      case 'paragraph': {
        const p = token as Tokens.Paragraph;
        const meaningful = p.tokens.filter(
          (t) => !(t.type === 'text' && !(t as Tokens.Text).text.trim())
        );
        if (meaningful.length === 1 && meaningful[0]) {
          const singleImg = extractStandaloneTokenImage(meaningful[0]);
          if (singleImg) {
            blocks.push({ kind: 'image', ...singleImg });
            break;
          }
        }
        const pendingSpans: PdfInlineSpan[] = [];
        const flushParagraphSpans = (): void => {
          const merged = mergeSpans(pendingSpans);
          if (merged.some((s) => s.text.trim().length > 0)) {
            if (merged[0]) merged[0].text = merged[0].text.trimStart();
            blocks.push({ kind: 'paragraph', spans: merged });
          }
          pendingSpans.length = 0;
        };
        for (const pTok of p.tokens) {
          const candidate = extractStandaloneTokenImage(pTok);
          if (candidate && isEmbeddableLocalImageSrc(candidate.src, localImages)) {
            flushParagraphSpans();
            blocks.push({ kind: 'image', ...candidate });
            continue;
          }
          collectTokenInlineSpans([pTok], {}, pendingSpans);
        }
        flushParagraphSpans();
        break;
      }
      case 'code': {
        const c = token as Tokens.Code;
        blocks.push({
          kind: 'code',
          language: c.lang ?? '',
          text: c.text.replace(/\r\n/g, '\n'),
        });
        break;
      }
      case 'blockquote': {
        const b = token as Tokens.Blockquote;
        const spans: PdfInlineSpan[] = [];
        for (const inner of b.tokens) {
          if (inner.type === 'paragraph' || inner.type === 'text') {
            collectTokenInlineSpans((inner as Tokens.Paragraph).tokens, {}, spans);
            spans.push({ text: ' ' });
          } else {
            collectTokenInlineSpans([inner], {}, spans);
          }
        }
        const merged = mergeSpans(spans);
        if (merged.length > 0) {
          blocks.push({ kind: 'blockquote', spans: merged });
        }
        break;
      }
      case 'list':
        blocks.push({
          kind: 'list',
          ordered: (token as Tokens.List).ordered,
          items: tokenListToItems(token as Tokens.List),
        });
        break;
      case 'table': {
        const tbl = token as Tokens.Table;
        const headers = tbl.header.map((cell) => {
          const s: PdfInlineSpan[] = [];
          collectTokenInlineSpans(cell.tokens, {}, s);
          return mergeSpans(s);
        });
        const rows = tbl.rows.map((row) =>
          row.map((cell) => {
            const s: PdfInlineSpan[] = [];
            collectTokenInlineSpans(cell.tokens, {}, s);
            return mergeSpans(s);
          })
        );
        blocks.push({ kind: 'table', headers, rows });
        break;
      }
      case 'hr':
        blocks.push({ kind: 'hr' });
        break;
      case 'space':
      case 'html':
      case 'def':
        break;
      default:
        break;
    }
  }

  return blocks;
}

interface FontSet {
  sans: PDFFont;
  sansBold: PDFFont;
  sansItalic: PDFFont;
  sansBoldItalic: PDFFont;
  mono: PDFFont;
  monoBold: PDFFont;
}

interface PositionedPiece {
  text: string;
  font: PDFFont;
  size: number;
  width: number;
  code: boolean;
  link: boolean;
  href?: string;
  strike: boolean;
}

interface WrappedLine {
  pieces: PositionedPiece[];
  width: number;
}

function selectFont(fonts: FontSet, span: PdfInlineSpan): PDFFont {
  if (span.code) {
    return span.bold ? fonts.monoBold : fonts.mono;
  }
  if (span.bold && span.italic) return fonts.sansBoldItalic;
  if (span.bold) return fonts.sansBold;
  if (span.italic) return fonts.sansItalic;
  return fonts.sans;
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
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
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    out.push((triple >> 16) & 0xff);
    if (cChar !== '=') out.push((triple >> 8) & 0xff);
    if (dChar !== '=') out.push(triple & 0xff);
  }
  return Uint8Array.from(out);
}

async function convertImageDataUrlToPngBytes(
  dataUrl: string
): Promise<Uint8Array | null> {
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined'
  ) {
    return null;
  }

  return new Promise<Uint8Array | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      try {
        const rawW = Math.max(1, img.naturalWidth || img.width || 1);
        const rawH = Math.max(1, img.naturalHeight || img.height || 1);
        const maxArea = 16_000_000;
        const areaScale = rawW * rawH > maxArea ? Math.sqrt(maxArea / (rawW * rawH)) : 1;
        canvas.width = Math.max(1, Math.round(rawW * areaScale));
        canvas.height = Math.max(1, Math.round(rawH * areaScale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngDataUrl = canvas.toDataURL('image/png');
        const prefix = 'data:image/png;base64,';
        if (!pngDataUrl.startsWith(prefix)) {
          resolve(null);
          return;
        }
        resolve(decodeBase64Bytes(pngDataUrl.slice(prefix.length)));
      } catch {
        resolve(null);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export async function renderPdfBlocksToPdf(
  blocks: readonly PdfBlock[],
  options: MarkdownToPdfOptions,
  ctx: OperationContext,
  resolvedTitle: string,
  sourceName?: string,
  inputBytes = 0,
  localImages?: Readonly<Record<string, string>>
): Promise<MarkdownToPdfResult> {
  assertNotAborted(ctx.signal);

  const { PDFArray, PDFName, PDFString, StandardFonts, rgb } = await import('pdf-lib');
  const bgHex = normalizeHexColor(options.backgroundColor);
  const bgCoords = parseHexColorToRgb(bgHex);
  const isDarkBg = isDarkHexColor(bgHex);
  const blend = (base: number, target: number, amount: number): number =>
    Math.min(1, Math.max(0, base + (target - base) * amount));

  const BG_PAPER = rgb(bgCoords.r, bgCoords.g, bgCoords.b);
  const INK_PRIMARY = isDarkBg
    ? rgb(244 / 255, 241 / 255, 234 / 255)
    : rgb(21 / 255, 24 / 255, 33 / 255);
  const INK_MUTED = isDarkBg
    ? rgb(181 / 255, 174 / 255, 162 / 255)
    : rgb(82 / 255, 88 / 255, 102 / 255);
  const INK_BRAND = isDarkBg
    ? rgb(102 / 255, 154 / 255, 255 / 255)
    : rgb(34 / 255, 72 / 255, 230 / 255);
  const FILL_RECESSED = isDarkBg
    ? rgb(blend(bgCoords.r, 1, 0.08), blend(bgCoords.g, 1, 0.08), blend(bgCoords.b, 1, 0.08))
    : rgb(blend(bgCoords.r, 0, 0.045), blend(bgCoords.g, 0, 0.045), blend(bgCoords.b, 0, 0.045));
  const FILL_CODE_INLINE = isDarkBg
    ? rgb(blend(bgCoords.r, 1, 0.14), blend(bgCoords.g, 1, 0.14), blend(bgCoords.b, 1, 0.14))
    : rgb(blend(bgCoords.r, 0, 0.075), blend(bgCoords.g, 0, 0.075), blend(bgCoords.b, 0, 0.075));
  const BORDER_SUBTLE = isDarkBg
    ? rgb(blend(bgCoords.r, 1, 0.22), blend(bgCoords.g, 1, 0.22), blend(bgCoords.b, 1, 0.22))
    : rgb(blend(bgCoords.r, 0, 0.16), blend(bgCoords.g, 0, 0.16), blend(bgCoords.b, 0, 0.16));

  const customName = options.outputFilename?.trim();
  const filename = buildMarkdownOutputFilename(
    customName || sourceName,
    'document',
    'pdf'
  );
  const metadataTitle =
    options.title?.trim() ||
    (customName ? filename.replace(/\.pdf$/i, '') : resolvedTitle);

  const doc = await createEmptyPdfDocument();
  doc.setTitle(sanitizeTextForWinAnsi(metadataTitle).text);
  doc.setCreator('Vite-File');
  doc.setProducer('Vite-File (vite-file.omarbadr.tech)');

  const fonts: FontSet = {
    sans: await doc.embedFont(StandardFonts.Helvetica),
    sansBold: await doc.embedFont(StandardFonts.HelveticaBold),
    sansItalic: await doc.embedFont(StandardFonts.HelveticaOblique),
    sansBoldItalic: await doc.embedFont(StandardFonts.HelveticaBoldOblique),
    mono: await doc.embedFont(StandardFonts.Courier),
    monoBold: await doc.embedFont(StandardFonts.CourierBold),
  };

  const pageDims = PAGE_DIMENSIONS[options.pageSize];
  const margin = MARGIN_POINTS[options.margins];
  const baseFontSize = FONT_SCALE_BASE[options.fontScale];
  const contentWidth = pageDims.width - margin * 2;
  const bottomLimit = margin + (options.includePageNumbers ? 16 : 0);

  let substitutedGlyphCount = 0;
  let skippedExternalImageCount = 0;
  let mermaidFallbackCount = 0;

  const headingDestinations = new Map<string, { page: PDFPage; y: number }>();
  const nextHeadingSlug = createHeadingSlugger();
  const recordedLinks: Array<{
    page: PDFPage;
    rect: [number, number, number, number];
    href: string;
  }> = [];

  const recordLinkBox = (
    page: PDFPage,
    rect: [number, number, number, number],
    href: string
  ): void => {
    const [x1, y1, x2, y2] = rect;
    if (!(x2 > x1) || !(y2 > y1)) return;
    const prev = recordedLinks[recordedLinks.length - 1];
    if (
      prev &&
      prev.page === page &&
      prev.href === href &&
      Math.abs(prev.rect[1] - y1) < 2 &&
      Math.abs(prev.rect[2] - x1) < 1.5
    ) {
      prev.rect = [prev.rect[0], Math.min(prev.rect[1], y1), Math.max(prev.rect[2], x2), Math.max(prev.rect[3], y2)];
      return;
    }
    recordedLinks.push({ page, rect: [x1, y1, x2, y2], href });
  };

  const cleanWinAnsi = (raw: string): string => {
    const res = sanitizeTextForWinAnsi(raw);
    substitutedGlyphCount += res.substitutedCount;
    return res.text;
  };

  const paintPageBackground = (page: PDFPage): void => {
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageDims.width,
      height: pageDims.height,
      color: BG_PAPER,
    });
  };

  const pages: PDFPage[] = [];
  let currentPage = doc.addPage([pageDims.width, pageDims.height]);
  paintPageBackground(currentPage);
  pages.push(currentPage);
  let cursorY = pageDims.height - margin;

  const newPage = (): void => {
    currentPage = doc.addPage([pageDims.width, pageDims.height]);
    paintPageBackground(currentPage);
    pages.push(currentPage);
    cursorY = pageDims.height - margin;
  };

  const ensureHeight = (neededHeight: number): void => {
    if (cursorY - neededHeight < bottomLimit) {
      newPage();
    }
  };

  const wrapSpans = (
    spans: readonly PdfInlineSpan[],
    size: number,
    maxWidth: number
  ): WrappedLine[] => {
    const lines: WrappedLine[] = [];
    let currentPieces: PositionedPiece[] = [];
    let currentWidth = 0;

    const pushLine = (): void => {
      while (currentPieces.length > 0 && currentPieces[currentPieces.length - 1]?.text === ' ') {
        const removed = currentPieces.pop();
        if (removed) currentWidth -= removed.width;
      }
      lines.push({ pieces: currentPieces, width: currentWidth });
      currentPieces = [];
      currentWidth = 0;
    };

    const appendPiece = (piece: PositionedPiece): void => {
      if (currentPieces.length === 0 && piece.text === ' ') {
        return;
      }
      if (currentPieces.length > 0 && currentWidth + piece.width > maxWidth) {
        pushLine();
        if (piece.text === ' ') return;
      }
      const last = currentPieces[currentPieces.length - 1];
      if (
        last &&
        last.font === piece.font &&
        last.size === piece.size &&
        last.code === piece.code &&
        last.link === piece.link &&
        last.href === piece.href &&
        last.strike === piece.strike
      ) {
        last.text += piece.text;
        last.width += piece.width;
        currentWidth += piece.width;
      } else {
        currentPieces.push(piece);
        currentWidth += piece.width;
      }
    };

    for (const span of spans) {
      const cleaned = cleanWinAnsi(span.text);
      const font = selectFont(fonts, span);
      const fontSize = span.code ? size * 0.92 : size;
      const segments = cleaned.split('\n');

      for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
        if (segIdx > 0) {
          pushLine();
        }
        const seg = segments[segIdx] ?? '';
        const tokens = seg.match(/\S+|\s+/g) ?? [];
        for (const tok of tokens) {
          const isSpace = /^\s+$/.test(tok);
          const normalizedTok = isSpace ? ' ' : tok;
          const tokWidth = font.widthOfTextAtSize(normalizedTok, fontSize);

          if (!isSpace && tokWidth > maxWidth) {
            for (const ch of normalizedTok) {
              const chW = font.widthOfTextAtSize(ch, fontSize);
              appendPiece({
                text: ch,
                font,
                size: fontSize,
                width: chW,
                code: Boolean(span.code),
                link: Boolean(span.link),
                href: span.href,
                strike: Boolean(span.strike),
              });
            }
          } else {
            appendPiece({
              text: normalizedTok,
              font,
              size: fontSize,
              width: tokWidth,
              code: Boolean(span.code),
              link: Boolean(span.link),
              href: span.href,
              strike: Boolean(span.strike),
            });
          }
        }
      }
    }

    if (currentPieces.length > 0 || lines.length === 0) {
      pushLine();
    }
    return lines;
  };

  const drawWrappedLine = (
    line: WrappedLine,
    startX: number,
    baselineY: number,
    defaultColor = INK_PRIMARY
  ): void => {
    let x = startX;
    for (const piece of line.pieces) {
      if (piece.code && piece.text.trim()) {
        currentPage.drawRectangle({
          x: x - 1,
          y: baselineY - piece.size * 0.22,
          width: piece.width + 2,
          height: piece.size * 1.15,
          color: FILL_CODE_INLINE,
        });
      }
      const color = piece.link ? INK_BRAND : defaultColor;
      currentPage.drawText(piece.text, {
        x,
        y: baselineY,
        size: piece.size,
        font: piece.font,
        color,
      });
      if (piece.link && piece.text.trim()) {
        currentPage.drawLine({
          start: { x, y: baselineY - 1.2 },
          end: { x: x + piece.width, y: baselineY - 1.2 },
          thickness: 0.6,
          color: INK_BRAND,
        });
      }
      if (piece.href && piece.text.trim()) {
        recordLinkBox(
          currentPage,
          [
            x,
            baselineY - piece.size * 0.25,
            x + piece.width,
            baselineY + piece.size * 0.95,
          ],
          piece.href
        );
      }
      if (piece.strike && piece.text.trim()) {
        currentPage.drawLine({
          start: { x, y: baselineY + piece.size * 0.32 },
          end: { x: x + piece.width, y: baselineY + piece.size * 0.32 },
          thickness: 0.7,
          color,
        });
      }
      x += piece.width;
    }
  };

  const drawListItems = (
    items: readonly PdfListItemBlock[],
    depth: number
  ): void => {
    const lineHeight = baseFontSize * 1.48;
    const indent = depth * 18;
    const markerWidth = 18;
    const textWidth = Math.max(80, contentWidth - indent - markerWidth);

    for (const item of items) {
      const wrapped = wrapSpans(item.spans, baseFontSize, textWidth);
      const markerClean = cleanWinAnsi(item.marker);

      for (let i = 0; i < wrapped.length; i += 1) {
        const line = wrapped[i];
        if (!line) continue;
        ensureHeight(lineHeight);
        const baselineY = cursorY - baseFontSize;
        if (i === 0) {
          currentPage.drawText(markerClean, {
            x: margin + indent,
            y: baselineY,
            size: baseFontSize,
            font: fonts.sansBold,
            color: INK_PRIMARY,
          });
        }
        drawWrappedLine(line, margin + indent + markerWidth, baselineY);
        cursorY -= lineHeight;
      }
      cursorY -= 2;

      if (item.children.length > 0) {
        drawListItems(item.children, depth + 1);
      }
    }
  };

  const totalBlocks = blocks.length;
  for (let bIdx = 0; bIdx < totalBlocks; bIdx += 1) {
    assertNotAborted(ctx.signal);
    const block = blocks[bIdx];
    if (!block) continue;

    if (totalBlocks > 0 && bIdx % 8 === 0) {
      ctx.reportProgress({
        ratio: 0.15 + (bIdx / totalBlocks) * 0.75,
        label: 'Building PDF…',
      });
    }

    switch (block.kind) {
      case 'heading': {
        const scales = [1.85, 1.5, 1.28, 1.12, 1.0, 0.92] as const;
        const size = baseFontSize * (scales[block.level - 1] ?? 1.0);
        const lineHeight = size * 1.3;
        const boldSpans = block.spans.map((s) => ({ ...s, bold: true }));
        const lines = wrapSpans(boldSpans, size, contentWidth);
        const topSpace = bIdx === 0 ? 0 : size * 0.55;
        // Keep heading together with at least 24pt of following content
        ensureHeight(topSpace + lines.length * lineHeight + 24);
        cursorY -= topSpace;

        const headingText = block.spans.map((s) => s.text).join('');
        const slug = nextHeadingSlug(headingText);
        const destY = Math.min(pageDims.height, cursorY + 8);
        headingDestinations.set(slug, { page: currentPage, y: destY });
        const collapsedSlug = slug.replace(/-+/g, '-');
        if (!headingDestinations.has(collapsedSlug)) {
          headingDestinations.set(collapsedSlug, { page: currentPage, y: destY });
        }

        for (const line of lines) {
          const baselineY = cursorY - size;
          drawWrappedLine(line, margin, baselineY);
          cursorY -= lineHeight;
        }
        if (block.level <= 2) {
          cursorY -= 2;
          currentPage.drawLine({
            start: { x: margin, y: cursorY },
            end: { x: margin + contentWidth, y: cursorY },
            thickness: 0.75,
            color: BORDER_SUBTLE,
          });
        }
        cursorY -= size * 0.45;
        break;
      }

      case 'paragraph': {
        const lineHeight = baseFontSize * 1.5;
        const lines = wrapSpans(block.spans, baseFontSize, contentWidth);
        for (const line of lines) {
          ensureHeight(lineHeight);
          drawWrappedLine(line, margin, cursorY - baseFontSize);
          cursorY -= lineHeight;
        }
        cursorY -= baseFontSize * 0.6;
        break;
      }

      case 'blockquote': {
        const lineHeight = baseFontSize * 1.48;
        const quoteX = margin + 12;
        const lines = wrapSpans(block.spans, baseFontSize, contentWidth - 14);
        for (const line of lines) {
          ensureHeight(lineHeight);
          const topY = cursorY;
          const baselineY = cursorY - baseFontSize;
          currentPage.drawLine({
            start: { x: margin + 2, y: topY - 1 },
            end: { x: margin + 2, y: topY - lineHeight + 2 },
            thickness: 2.5,
            color: INK_BRAND,
          });
          drawWrappedLine(line, quoteX, baselineY, INK_MUTED);
          cursorY -= lineHeight;
        }
        cursorY -= baseFontSize * 0.6;
        break;
      }

      case 'code': {
        if (block.language.trim().toLowerCase() === 'mermaid') {
          const { renderMermaidToPng } = await import('./mermaid-renderer.ts');
          const rendered = await renderMermaidToPng(block.text, isDarkBg);
          if (rendered) {
            const prefix = 'data:image/png;base64,';
            if (rendered.dataUrl.startsWith(prefix)) {
              try {
                const embedded = await doc.embedPng(
                  decodeBase64Bytes(rendered.dataUrl.slice(prefix.length))
                );
                const maxImgH = pageDims.height - margin * 2 - 40;
                const scale = Math.min(
                  1,
                  contentWidth / Math.max(1, rendered.width),
                  maxImgH / Math.max(1, rendered.height)
                );
                const drawW = rendered.width * scale;
                const drawH = rendered.height * scale;
                ensureHeight(drawH + 8);
                currentPage.drawImage(embedded, {
                  x: margin + Math.max(0, (contentWidth - drawW) / 2),
                  y: cursorY - drawH,
                  width: drawW,
                  height: drawH,
                });
                cursorY -= drawH + baseFontSize * 0.7;
                break;
              } catch {
                // Fall through to code block rendering if PNG embedding fails
              }
            }
          }
          mermaidFallbackCount += 1;
        }

        const codeSize = Math.max(8, baseFontSize * 0.86);
        const lineHeight = codeSize * 1.42;
        const padding = 8;
        const innerWidth = contentWidth - padding * 2;
        const rawLines = block.text.split('\n');
        const wrappedCodeLines: string[] = [];

        for (const rawLine of rawLines) {
          const cleaned = cleanWinAnsi(rawLine.replace(/\t/g, '  '));
          if (!cleaned) {
            wrappedCodeLines.push('');
            continue;
          }
          let chunk = '';
          for (const ch of cleaned) {
            if (fonts.mono.widthOfTextAtSize(chunk + ch, codeSize) > innerWidth && chunk) {
              wrappedCodeLines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          if (chunk) wrappedCodeLines.push(chunk);
        }

        // Split long code blocks cleanly across pages if needed
        let idx = 0;
        while (idx < wrappedCodeLines.length) {
          const availableH = cursorY - bottomLimit;
          if (availableH < lineHeight + padding * 2) {
            newPage();
          }
          const maxRowsHere = Math.max(
            1,
            Math.floor((cursorY - bottomLimit - padding * 2) / lineHeight)
          );
          const slice = wrappedCodeLines.slice(idx, idx + maxRowsHere);
          idx += slice.length;
          const boxHeight = slice.length * lineHeight + padding * 2;

          currentPage.drawRectangle({
            x: margin,
            y: cursorY - boxHeight,
            width: contentWidth,
            height: boxHeight,
            color: FILL_RECESSED,
            borderColor: BORDER_SUBTLE,
            borderWidth: 0.75,
          });

          let lineY = cursorY - padding - codeSize;
          for (const textLine of slice) {
            if (textLine) {
              currentPage.drawText(textLine, {
                x: margin + padding,
                y: lineY,
                size: codeSize,
                font: fonts.mono,
                color: INK_PRIMARY,
              });
            }
            lineY -= lineHeight;
          }
          cursorY -= boxHeight + baseFontSize * 0.4;
        }
        cursorY -= baseFontSize * 0.25;
        break;
      }

      case 'list':
        drawListItems(block.items, 0);
        cursorY -= baseFontSize * 0.45;
        break;

      case 'table': {
        const cellFontSize = Math.max(8, baseFontSize * 0.9);
        const lineHeight = cellFontSize * 1.38;
        const cellPad = 6;
        const colCount = Math.max(
          block.headers.length,
          ...block.rows.map((r) => r.length),
          1
        );
        const colWidth = contentWidth / colCount;
        const allTableRows: Array<{ cells: PdfInlineSpan[][]; isHeader: boolean }> = [
          ...(block.headers.length > 0 ? [{ cells: block.headers, isHeader: true }] : []),
          ...block.rows.map((cells) => ({ cells, isHeader: false })),
        ];

        for (const row of allTableRows) {
          const wrappedCells = Array.from({ length: colCount }, (_, colIdx) => {
            const cellSpans = row.cells[colIdx] ?? [];
            const styled = row.isHeader
              ? cellSpans.map((s) => ({ ...s, bold: true }))
              : cellSpans;
            return wrapSpans(
              styled,
              cellFontSize,
              Math.max(24, colWidth - cellPad * 2)
            );
          });
          const maxLines = Math.max(...wrappedCells.map((c) => c.length), 1);
          const rowHeight = maxLines * lineHeight + cellPad * 2;
          ensureHeight(rowHeight);

          const rowTopY = cursorY;
          if (row.isHeader) {
            currentPage.drawRectangle({
              x: margin,
              y: rowTopY - rowHeight,
              width: contentWidth,
              height: rowHeight,
              color: FILL_RECESSED,
            });
          }

          for (let colIdx = 0; colIdx < colCount; colIdx += 1) {
            const cellX = margin + colIdx * colWidth;
            currentPage.drawRectangle({
              x: cellX,
              y: rowTopY - rowHeight,
              width: colWidth,
              height: rowHeight,
              borderColor: BORDER_SUBTLE,
              borderWidth: 0.75,
            });
            const lines = wrappedCells[colIdx] ?? [];
            let cellY = rowTopY - cellPad - cellFontSize;
            for (const line of lines) {
              drawWrappedLine(line, cellX + cellPad, cellY);
              cellY -= lineHeight;
            }
          }
          cursorY -= rowHeight;
        }
        cursorY -= baseFontSize * 0.7;
        break;
      }

      case 'image': {
        const resolvedSrc = isSafePreviewImageUrl(block.src)
          ? block.src.trim()
          : (resolveLocalImageDataUrl(block.src, localImages) ?? '');
        const pngMatch = resolvedSrc.match(/^data:image\/png;base64,([a-z0-9+/=\s]+)$/i);
        const jpgMatch = resolvedSrc.match(/^data:image\/(?:jpeg|jpg);base64,([a-z0-9+/=\s]+)$/i);
        const webpOrGifMatch = resolvedSrc.match(/^data:image\/(?:webp|gif);base64,([a-z0-9+/=\s]+)$/i);
        let embedded: PDFImage | null = null;

        try {
          if (pngMatch?.[1]) {
            embedded = await doc.embedPng(decodeBase64Bytes(pngMatch[1]));
          } else if (jpgMatch?.[1]) {
            embedded = await doc.embedJpg(decodeBase64Bytes(jpgMatch[1]));
          } else if (webpOrGifMatch) {
            const pngBytes = await convertImageDataUrlToPngBytes(resolvedSrc);
            if (pngBytes) {
              embedded = await doc.embedPng(pngBytes);
            }
          }
        } catch {
          embedded = null;
        }

        if (embedded) {
          const maxImgH = pageDims.height - margin * 2 - 40;
          const scale = Math.min(
            1,
            contentWidth / Math.max(1, embedded.width),
            maxImgH / Math.max(1, embedded.height)
          );
          const drawW = embedded.width * scale;
          const drawH = embedded.height * scale;
          ensureHeight(drawH + 8);
          const imgX = margin;
          const imgY = cursorY - drawH;
          currentPage.drawImage(embedded, {
            x: imgX,
            y: imgY,
            width: drawW,
            height: drawH,
          });
          if (block.href && isSafeLinkUrl(block.href)) {
            recordLinkBox(currentPage, [imgX, imgY, imgX + drawW, imgY + drawH], block.href);
          }
          cursorY -= drawH + baseFontSize * 0.7;
        } else {
          skippedExternalImageCount += 1;
          const placeholder = cleanWinAnsi(
            block.alt ? `[External image skipped in offline PDF export: ${block.alt}]` : '[External image skipped in offline PDF export]'
          );
          const lineHeight = baseFontSize * 1.4;
          const placeholderSpan: PdfInlineSpan =
            block.href && isSafeLinkUrl(block.href)
              ? { text: placeholder, italic: true, link: true, href: block.href }
              : { text: placeholder, italic: true };
          const lines = wrapSpans([placeholderSpan], baseFontSize * 0.92, contentWidth - 16);
          const boxHeight = lines.length * lineHeight + 12;
          ensureHeight(boxHeight);
          currentPage.drawRectangle({
            x: margin,
            y: cursorY - boxHeight,
            width: contentWidth,
            height: boxHeight,
            color: FILL_RECESSED,
            borderColor: BORDER_SUBTLE,
            borderWidth: 0.75,
          });
          let ly = cursorY - 6 - baseFontSize * 0.92;
          for (const line of lines) {
            drawWrappedLine(line, margin + 8, ly, INK_MUTED);
            ly -= lineHeight;
          }
          cursorY -= boxHeight + baseFontSize * 0.6;
        }
        break;
      }

      case 'hr': {
        ensureHeight(18);
        cursorY -= 6;
        currentPage.drawLine({
          start: { x: margin, y: cursorY },
          end: { x: margin + contentWidth, y: cursorY },
          thickness: 0.9,
          color: BORDER_SUBTLE,
        });
        cursorY -= 12;
        break;
      }
    }
  }

  const attachAnnot = (page: PDFPage, annotDict: PDFDict): void => {
    const annotRef = doc.context.register(annotDict);
    const annotsKey = PDFName.of('Annots');
    const existing = page.node.lookupMaybe(annotsKey, PDFArray);
    if (existing) {
      existing.push(annotRef);
    } else {
      page.node.set(annotsKey, doc.context.obj([annotRef]));
    }
  };

  for (const link of recordedLinks) {
    const rectRounded = link.rect.map((v) => Math.round(v * 100) / 100);
    if (/^(?:https?:|mailto:|tel:)/i.test(link.href)) {
      const actionDict = doc.context.obj({
        Type: PDFName.of('Action'),
        S: PDFName.of('URI'),
        URI: PDFString.of(link.href),
      });
      const annotDict = doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: rectRounded,
        Border: [0, 0, 0],
        A: actionDict,
      });
      attachAnnot(link.page, annotDict);
      continue;
    }

    if (link.href.startsWith('#')) {
      const rawFragment = link.href.slice(1).trim();
      let decoded = rawFragment;
      try {
        decoded = decodeURIComponent(rawFragment);
      } catch {
        decoded = rawFragment;
      }
      const candidates = [
        decoded.toLowerCase(),
        rawFragment.toLowerCase(),
        slugifyHeading(decoded),
        slugifyHeading(decoded).replace(/-+/g, '-'),
      ];
      let target: { page: PDFPage; y: number } | undefined;
      for (const key of candidates) {
        if (!key) continue;
        target = headingDestinations.get(key);
        if (target) break;
      }
      if (!target) continue;

      const destArray = doc.context.obj([
        target.page.ref,
        PDFName.of('XYZ'),
        null,
        Math.round(target.y * 100) / 100,
        null,
      ]);
      const annotDict = doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: rectRounded,
        Border: [0, 0, 0],
        Dest: destArray,
      });
      attachAnnot(link.page, annotDict);
    }
  }

  if (options.includePageNumbers) {
    const totalPages = pages.length;
    for (let i = 0; i < totalPages; i += 1) {
      const page = pages[i];
      if (!page) continue;
      const label = `${i + 1} / ${totalPages}`;
      const labelWidth = fonts.sans.widthOfTextAtSize(label, 9);
      page.drawText(label, {
        x: pageDims.width - margin - labelWidth,
        y: Math.max(18, margin - 24),
        size: 9,
        font: fonts.sans,
        color: INK_MUTED,
      });
    }
  }

  assertNotAborted(ctx.signal);
  ctx.reportProgress({
    ratio: 0.95,
    label: 'Saving PDF…',
  });

  const blob = await savePdfLibDocumentToBlob(doc);

  return {
    blob,
    filename,
    pageCount: pages.length,
    inputBytes,
    outputBytes: blob.size,
    substitutedGlyphCount,
    skippedExternalImageCount,
    mermaidFallbackCount,
  };
}

export async function convertMarkdownToPdf(
  input: MarkdownToPdfInput,
  ctx: OperationContext
): Promise<MarkdownToPdfResult> {
  assertNotAborted(ctx.signal);

  const stats = computeTextStats(input.markdown);
  const resolvedTitle =
    input.options.title?.trim() ||
    extractDocumentTitle(input.markdown, input.sourceName);

  ctx.reportProgress({
    ratio: 0.1,
    label: 'Parsing and sanitizing Markdown…',
  });

  let blocks: PdfBlock[];
  if (typeof document !== 'undefined') {
    const fragment = await parseMarkdownToSanitizedFragment(
      input.markdown,
      'export'
    );
    blocks = sanitizedFragmentToPdfBlocks(fragment, input.localImages);
  } else {
    const tokens = await lexMarkdownTokens(input.markdown);
    blocks = markdownTokensToPdfBlocks(tokens, input.localImages);
  }

  return renderPdfBlocksToPdf(
    blocks,
    input.options,
    ctx,
    resolvedTitle,
    input.sourceName,
    stats.bytes,
    input.localImages
  );
}
