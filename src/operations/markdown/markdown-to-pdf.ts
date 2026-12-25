import type { Token, Tokens } from 'marked';
import type { PDFDict, PDFFont, PDFImage, PDFPage } from 'pdf-lib';
import { assertNotAborted } from '../image/shared.ts';
import {
  createEmptyPdfDocument,
  savePdfLibDocumentToBlob,
} from '../pdf/pdf-lib-client.ts';
import { computeOrientedPdfImageDrawOptions } from '../pdf/pdf-math.ts';
import type {
  DeviceCanvasTier,
  FileValidationResult,
} from '../shared/file-validation.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import {
  lexMarkdownTokens,
  parseMarkdownToSanitizedFragment,
} from './markdown-engine.ts';
import {
  MarkdownImageLimitError,
  checkMarkdownTranscodeImageLimit,
  prepareMarkdownJpegForPdf,
  resolvePdfImageSource,
  transcodeImageBytesToPng,
} from './markdown-images.ts';
import { renderMathInPdfBlocks } from './markdown-math.ts';
import { renderMermaidBlocksToImages } from './markdown-mermaid.ts';
import type {
  MarkdownLocalImage,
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
  normalizeHexColor,
  parseHexColorToRgb,
  sanitizeTextForWinAnsi,
  segmentTextForPdfFonts,
  type PdfFontRun,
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
      (prev.href ?? '') === (span.href ?? '') &&
      Boolean(prev.math) === Boolean(span.math) &&
      !prev.math &&
      !span.math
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

  if (tag === 'code') {
    const className = node.getAttribute('class') ?? '';
    if (className.split(/\s+/).includes('language-math')) {
      const tex = (node.textContent ?? '').trim();
      if (tex) {
        out.push({ text: tex, ...style, math: true });
      }
      return;
    }
  }

  const nextStyle: InlineStyle = { ...style };
  if (tag === 'strong' || tag === 'b') nextStyle.bold = true;
  if (tag === 'em' || tag === 'i') nextStyle.italic = true;
  if (tag === 'code') nextStyle.code = true;
  if (tag === 'del' || tag === 's') nextStyle.strike = true;
  if (tag === 'a') {
    const href = node.getAttribute('href');
    if (href && isSafeLinkUrl(href)) {
      nextStyle.link = true;
      nextStyle.href = href.trim();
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

export function sanitizedFragmentToPdfBlocks(
  fragment: DocumentFragment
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
        const childEls = Array.from(child.children);
        if (childEls.length === 1 && childEls[0]?.tagName.toLowerCase() === 'img') {
          const img = childEls[0];
          blocks.push({
            kind: 'image',
            alt: (img.getAttribute('alt') ?? '').trim(),
            src: (img.getAttribute('src') ?? '').trim(),
          });
          continue;
        }
        const spans: PdfInlineSpan[] = [];
        collectDomInlineSpans(child, {}, spans);
        const merged = mergeSpans(spans);
        if (merged[0]) merged[0].text = merged[0].text.trimStart();
        if (merged.length > 0) {
          blocks.push({ kind: 'paragraph', spans: merged });
        }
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
        const lang = langMatch?.[1] ?? '';
        if (lang.toLowerCase() === 'math') {
          const tex = rawText.trim();
          if (tex) {
            blocks.push({ kind: 'math', tex });
          }
          continue;
        }
        blocks.push({
          kind: 'code',
          language: lang,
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
      case 'mathInline': {
        const tex = (token as Tokens.Generic & { text?: string }).text ?? '';
        if (tex) {
          out.push({ text: tex, ...style, math: true });
        }
        break;
      }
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
        const href = (token as Tokens.Link).href;
        if (href && isSafeLinkUrl(href)) {
          collectTokenInlineSpans(
            (token as Tokens.Link).tokens,
            { ...style, link: true, href: href.trim() },
            out
          );
        } else {
          collectTokenInlineSpans((token as Tokens.Link).tokens, style, out);
        }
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

export function markdownTokensToPdfBlocks(tokens: readonly Token[]): PdfBlock[] {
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
        if (p.tokens.length === 1 && p.tokens[0]?.type === 'image') {
          const img = p.tokens[0] as Tokens.Image;
          blocks.push({ kind: 'image', alt: img.text, src: img.href });
          break;
        }
        const spans: PdfInlineSpan[] = [];
        collectTokenInlineSpans(p.tokens, {}, spans);
        const merged = mergeSpans(spans);
        if (merged.length > 0) {
          blocks.push({ kind: 'paragraph', spans: merged });
        }
        break;
      }
      case 'code': {
        const c = token as Tokens.Code;
        const lang = c.lang ?? '';
        if (lang.trim().toLowerCase() === 'math') {
          const tex = c.text.trim();
          if (tex) {
            blocks.push({ kind: 'math', tex });
          }
          break;
        }
        blocks.push({
          kind: 'code',
          language: lang,
          text: c.text.replace(/\r\n/g, '\n'),
        });
        break;
      }
      case 'mathBlock': {
        const tex = (token as Tokens.Generic & { text?: string }).text ?? '';
        if (tex.trim()) {
          blocks.push({ kind: 'math', tex: tex.trim() });
        }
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
  symbol: PDFFont;
}

interface PositionedPiece {
  text: string;
  font: PDFFont;
  size: number;
  width: number;
  code: boolean;
  link: boolean;
  href: string | null;
  strike: boolean;
  imageBytes?: Uint8Array;
  imageHeight?: number;
  imageValign?: number;
}

interface WrappedLine {
  pieces: PositionedPiece[];
  width: number;
  ascent: number;
  descent: number;
}

function getPdfInkHexPalette(isDarkBg: boolean): {
  primary: string;
  muted: string;
  brand: string;
} {
  return isDarkBg
    ? { primary: '#F4F1EA', muted: '#B5AEA2', brand: '#669AFF' }
    : { primary: '#151821', muted: '#525866', brand: '#2248E6' };
}

type LinkRect = [number, number, number, number];

interface PendingInternalLink {
  page: PDFPage;
  rect: LinkRect;
  anchor: string;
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

function normalizeAnchorFragment(href: string): string | null {
  const raw = href.trim();
  if (!raw.startsWith('#')) return null;
  let fragment = raw.slice(1);
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    // Keep the raw fragment if it has invalid percent escapes.
  }
  const normalized = fragment.trim().toLowerCase();
  return normalized ? normalized : null;
}

export function preflightMarkdownPdfImages(
  blocks: readonly PdfBlock[],
  localImages?: ReadonlyMap<string, MarkdownLocalImage>,
  tier?: DeviceCanvasTier
): FileValidationResult {
  for (const block of blocks) {
    if (block.kind !== 'image') continue;
    const resolution = resolvePdfImageSource(block.src, localImages);
    if (resolution.kind !== 'transcode') continue;
    const name = block.alt.trim() || block.src.split('/').pop() || 'This image';
    const check = checkMarkdownTranscodeImageLimit(
      resolution.bytes,
      resolution.mime,
      name,
      tier
    );
    if (!check.ok) {
      return check;
    }
  }
  return { ok: true };
}

export async function renderPdfBlocksToPdf(
  blocks: readonly PdfBlock[],
  options: MarkdownToPdfOptions,
  ctx: OperationContext,
  resolvedTitle: string,
  sourceName?: string,
  inputBytes = 0,
  localImages?: ReadonlyMap<string, MarkdownLocalImage>
): Promise<MarkdownToPdfResult> {
  assertNotAborted(ctx.signal);

  const imagePreflight = preflightMarkdownPdfImages(blocks, localImages);
  if (!imagePreflight.ok) {
    throw new MarkdownImageLimitError(imagePreflight.message);
  }

  const {
    StandardFonts,
    degrees,
    rgb,
    PDFArray,
    PDFName,
    PDFNull,
    PDFNumber,
    PDFString,
  } = await import('pdf-lib');
  const bgHex = normalizeHexColor(options.backgroundColor);
  const bgCoords = parseHexColorToRgb(bgHex);
  const isDarkBg = isDarkHexColor(bgHex);
  const blend = (base: number, target: number, amount: number): number =>
    Math.min(1, Math.max(0, base + (target - base) * amount));

  const BG_PAPER = rgb(bgCoords.r, bgCoords.g, bgCoords.b);
  const inkHex = getPdfInkHexPalette(isDarkBg);
  const primaryRgb = parseHexColorToRgb(inkHex.primary);
  const mutedRgb = parseHexColorToRgb(inkHex.muted);
  const brandRgb = parseHexColorToRgb(inkHex.brand);
  const INK_PRIMARY = rgb(primaryRgb.r, primaryRgb.g, primaryRgb.b);
  const INK_MUTED = rgb(mutedRgb.r, mutedRgb.g, mutedRgb.b);
  const INK_BRAND = rgb(brandRgb.r, brandRgb.g, brandRgb.b);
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
  doc.setCreator('Malaf');
  doc.setProducer('Malaf (malaf.omarbadr.tech)');

  const fonts: FontSet = {
    sans: await doc.embedFont(StandardFonts.Helvetica),
    sansBold: await doc.embedFont(StandardFonts.HelveticaBold),
    sansItalic: await doc.embedFont(StandardFonts.HelveticaOblique),
    sansBoldItalic: await doc.embedFont(StandardFonts.HelveticaBoldOblique),
    mono: await doc.embedFont(StandardFonts.Courier),
    monoBold: await doc.embedFont(StandardFonts.CourierBold),
    symbol: await doc.embedFont(StandardFonts.Symbol),
  };

  const pageDims = PAGE_DIMENSIONS[options.pageSize];
  const margin = MARGIN_POINTS[options.margins];
  const baseFontSize = FONT_SCALE_BASE[options.fontScale];
  const contentWidth = pageDims.width - margin * 2;
  const bottomLimit = margin + (options.includePageNumbers ? 16 : 0);

  let substitutedGlyphCount = 0;
  let skippedExternalImageCount = 0;
  let skippedLocalImageCount = 0;
  const pendingInternalLinks: PendingInternalLink[] = [];
  const headingDestinations = new Map<string, { page: PDFPage; y: number }>();

  const cleanWinAnsi = (raw: string): string => {
    const res = sanitizeTextForWinAnsi(raw);
    substitutedGlyphCount += res.substitutedCount;
    return res.text;
  };

  const segmentPdfText = (raw: string): PdfFontRun[] => {
    const res = segmentTextForPdfFonts(raw);
    substitutedGlyphCount += res.substitutedCount;
    return res.runs;
  };

  // Pre-embed unique math PNGs once so repeated equations share one PDF XObject
  // and wrapSpans/drawWrappedLine stay synchronous.
  const embeddedMathImages = new Map<Uint8Array, PDFImage>();
  const registerMathBytes = async (bytes: Uint8Array): Promise<void> => {
    if (embeddedMathImages.has(bytes)) return;
    try {
      const img = await doc.embedPng(bytes);
      embeddedMathImages.set(bytes, img);
    } catch {
      // Leave unembedded so layout falls back to readable text.
    }
  };
  const registerSpanMath = async (spans: readonly PdfInlineSpan[]): Promise<void> => {
    for (const span of spans) {
      if (span.mathImage) {
        await registerMathBytes(span.mathImage.bytes);
      }
    }
  };
  const registerListMath = async (items: readonly PdfListItemBlock[]): Promise<void> => {
    for (const item of items) {
      await registerSpanMath(item.spans);
      if (item.children.length > 0) await registerListMath(item.children);
    }
  };
  for (const block of blocks) {
    switch (block.kind) {
      case 'math':
        if (block.image) await registerMathBytes(block.image.bytes);
        break;
      case 'heading':
      case 'paragraph':
      case 'blockquote':
        await registerSpanMath(block.spans);
        break;
      case 'list':
        await registerListMath(block.items);
        break;
      case 'table':
        for (const cell of block.headers) await registerSpanMath(cell);
        for (const row of block.rows) {
          for (const cell of row) await registerSpanMath(cell);
        }
        break;
      case 'code':
      case 'image':
      case 'hr':
        break;
    }
  }

  const appendLinkAnnotation = (
    page: PDFPage,
    rect: LinkRect,
    annotationFields: PDFDict
  ): void => {
    const annotationDict = doc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Link'),
      Rect: rect,
      Border: [0, 0, 0],
    });
    for (const [key, value] of annotationFields.entries()) {
      annotationDict.set(key, value);
    }
    const annotation = doc.context.register(annotationDict);
    const existing = page.node.lookup(PDFName.of('Annots'));
    if (existing instanceof PDFArray) {
      existing.push(annotation);
    } else {
      page.node.set(PDFName.of('Annots'), doc.context.obj([annotation]));
    }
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
    let currentAscent = size * 0.9;
    let currentDescent = size * 0.25;

    const pushLine = (): void => {
      while (currentPieces.length > 0 && currentPieces[currentPieces.length - 1]?.text === ' ') {
        const removed = currentPieces.pop();
        if (removed) currentWidth -= removed.width;
      }
      lines.push({
        pieces: currentPieces,
        width: currentWidth,
        ascent: currentAscent,
        descent: currentDescent,
      });
      currentPieces = [];
      currentWidth = 0;
      currentAscent = size * 0.9;
      currentDescent = size * 0.25;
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
        !last.imageBytes &&
        !piece.imageBytes &&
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
        if (piece.imageBytes) {
          const valign = piece.imageValign ?? 0;
          const imgH = piece.imageHeight ?? piece.size;
          currentAscent = Math.max(currentAscent, imgH + valign);
          currentDescent = Math.max(currentDescent, Math.max(0, -valign));
        }
      }
    };

    for (const span of spans) {
      if (span.mathImage && embeddedMathImages.has(span.mathImage.bytes)) {
        const scale =
          span.mathImage.widthPt > maxWidth
            ? maxWidth / Math.max(1, span.mathImage.widthPt)
            : 1;
        const drawW = span.mathImage.widthPt * scale;
        const drawH = span.mathImage.heightPt * scale;
        const valign = span.mathImage.valignPt * scale;
        appendPiece({
          text: span.text,
          font: fonts.sans,
          size,
          width: drawW,
          code: false,
          link: Boolean(span.link),
          href: span.href ?? null,
          strike: Boolean(span.strike),
          imageBytes: span.mathImage.bytes,
          imageHeight: drawH,
          imageValign: valign,
        });
        continue;
      }

      const baseFont = selectFont(fonts, span);
      const fontSize = span.code ? size * 0.92 : size;
      const segments = span.text.split('\n');

      for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
        if (segIdx > 0) {
          pushLine();
        }
        const seg = segments[segIdx] ?? '';
        const tokens = seg.match(/\S+|\s+/g) ?? [];
        for (const tok of tokens) {
          const isSpace = /^\s+$/.test(tok);
          const normalizedTok = isSpace ? ' ' : tok;
          const runs = isSpace
            ? [{ fontKind: 'winansi' as const, text: ' ' }]
            : segmentPdfText(normalizedTok);
          const measured = runs.map((run) => {
            const runFont = run.fontKind === 'symbol' ? fonts.symbol : baseFont;
            return {
              text: run.text,
              font: runFont,
              width: runFont.widthOfTextAtSize(run.text, fontSize),
            };
          });
          const tokWidth = measured.reduce((sum, entry) => sum + entry.width, 0);

          if (!isSpace && tokWidth > maxWidth) {
            for (const entry of measured) {
              for (const ch of entry.text) {
                const chW = entry.font.widthOfTextAtSize(ch, fontSize);
                appendPiece({
                  text: ch,
                  font: entry.font,
                  size: fontSize,
                  width: chW,
                  code: Boolean(span.code),
                  link: Boolean(span.link),
                  href: span.href ?? null,
                  strike: Boolean(span.strike),
                });
              }
            }
          } else {
            if (!isSpace && currentPieces.length > 0 && currentWidth + tokWidth > maxWidth) {
              pushLine();
            }
            for (const entry of measured) {
              appendPiece({
                text: entry.text,
                font: entry.font,
                size: fontSize,
                width: entry.width,
                code: Boolean(span.code),
                link: Boolean(span.link),
                href: span.href ?? null,
                strike: Boolean(span.strike),
              });
            }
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
    let activeHref: string | null = null;
    let runStartX = startX;
    let runEndX = startX;
    let runBottom = baselineY;
    let runTop = baselineY;

    const flushLinkRun = (): void => {
      if (!activeHref) return;
      const rect: LinkRect = [runStartX, runBottom, runEndX, runTop];
      const anchor = normalizeAnchorFragment(activeHref);
      if (anchor) {
        pendingInternalLinks.push({ page: currentPage, rect, anchor });
      } else if (/^(?:https?|mailto|tel):/i.test(activeHref)) {
        appendLinkAnnotation(
          currentPage,
          rect,
          doc.context.obj({
            A: doc.context.obj({
              Type: PDFName.of('Action'),
              S: PDFName.of('URI'),
              URI: PDFString.of(activeHref),
            }),
          })
        );
      }
      activeHref = null;
    };

    for (const piece of line.pieces) {
      const embeddedImg = piece.imageBytes
        ? embeddedMathImages.get(piece.imageBytes)
        : undefined;
      if (embeddedImg) {
        currentPage.drawImage(embeddedImg, {
          x,
          y: baselineY + (piece.imageValign ?? 0),
          width: piece.width,
          height: piece.imageHeight ?? piece.size,
        });
      } else {
        if (piece.code && piece.text.trim()) {
          currentPage.drawRectangle({
            x: x - 1,
            y: baselineY - piece.size * 0.22,
            width: piece.width + 2,
            height: piece.size * 1.15,
            color: FILL_CODE_INLINE,
          });
        }
        const textColor = piece.link ? INK_BRAND : defaultColor;
        currentPage.drawText(piece.text, {
          x,
          y: baselineY,
          size: piece.size,
          font: piece.font,
          color: textColor,
        });
      }
      const color = piece.link ? INK_BRAND : defaultColor;
      const pieceValign = embeddedImg ? (piece.imageValign ?? 0) : 0;
      const pieceImgHeight = embeddedImg ? (piece.imageHeight ?? piece.size) : 0;
      if (piece.link && piece.text.trim()) {
        const underlineY = embeddedImg
          ? baselineY + Math.min(0, pieceValign) - 1.2
          : baselineY - 1.2;
        currentPage.drawLine({
          start: { x, y: underlineY },
          end: { x: x + piece.width, y: underlineY },
          thickness: 0.6,
          color: INK_BRAND,
        });
      }
      if (piece.strike && piece.text.trim()) {
        const strikeY = embeddedImg
          ? baselineY + pieceValign + pieceImgHeight * 0.5
          : baselineY + piece.size * 0.32;
        currentPage.drawLine({
          start: { x, y: strikeY },
          end: { x: x + piece.width, y: strikeY },
          thickness: 0.7,
          color,
        });
      }

      const pieceHref = piece.link ? piece.href ?? null : null;
      const pieceBottom = embeddedImg
        ? baselineY + pieceValign - 1.5
        : baselineY - piece.size * 0.2;
      const pieceTop = embeddedImg
        ? baselineY + pieceValign + pieceImgHeight + 1.5
        : baselineY + piece.size * 0.85;
      if (activeHref && pieceHref === activeHref) {
        runEndX = x + piece.width;
        runBottom = Math.min(runBottom, pieceBottom);
        runTop = Math.max(runTop, pieceTop);
      } else {
        flushLinkRun();
        if (pieceHref && piece.text.trim()) {
          activeHref = pieceHref;
          runStartX = x;
          runEndX = x + piece.width;
          runBottom = pieceBottom;
          runTop = pieceTop;
        }
      }

      x += piece.width;
    }
    flushLinkRun();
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
        const effectiveH = Math.max(lineHeight, line.ascent + line.descent + baseFontSize * 0.22);
        ensureHeight(effectiveH);
        const baselineY = cursorY - Math.max(baseFontSize, line.ascent);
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
        cursorY -= effectiveH;
      }
      cursorY -= 2;

      if (item.children.length > 0) {
        drawListItems(item.children, depth + 1);
      }
    }
  };

  const headingSlugs = new Map<number, string>();
  const headingSlugger = createHeadingSlugger();
  for (let idx = 0; idx < blocks.length; idx += 1) {
    const candidate = blocks[idx];
    if (candidate?.kind === 'heading') {
      const headingText = candidate.spans.map((span) => span.text).join('');
      headingSlugs.set(idx, headingSlugger(headingText));
    }
  }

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
        const headingHeights = lines.map((line) =>
          Math.max(lineHeight, line.ascent + line.descent + size * 0.22)
        );
        const totalHeadingH = headingHeights.reduce((sum, h) => sum + h, 0);
        // Keep heading together with at least 24pt of following content
        ensureHeight(topSpace + totalHeadingH + 24);
        cursorY -= topSpace;

        const headingSlug = headingSlugs.get(bIdx);
        if (headingSlug) {
          headingDestinations.set(headingSlug, { page: currentPage, y: cursorY });
        }

        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i];
          if (!line) continue;
          const effectiveH = headingHeights[i] ?? lineHeight;
          const baselineY = cursorY - Math.max(size, line.ascent);
          drawWrappedLine(line, margin, baselineY);
          cursorY -= effectiveH;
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
          const effectiveH = Math.max(lineHeight, line.ascent + line.descent + baseFontSize * 0.22);
          ensureHeight(effectiveH);
          drawWrappedLine(line, margin, cursorY - Math.max(baseFontSize, line.ascent));
          cursorY -= effectiveH;
        }
        cursorY -= baseFontSize * 0.6;
        break;
      }

      case 'blockquote': {
        const lineHeight = baseFontSize * 1.48;
        const quoteX = margin + 12;
        const lines = wrapSpans(block.spans, baseFontSize, contentWidth - 14);
        for (const line of lines) {
          const effectiveH = Math.max(lineHeight, line.ascent + line.descent + baseFontSize * 0.22);
          ensureHeight(effectiveH);
          const topY = cursorY;
          const baselineY = cursorY - Math.max(baseFontSize, line.ascent);
          currentPage.drawLine({
            start: { x: margin + 2, y: topY - 1 },
            end: { x: margin + 2, y: topY - effectiveH + 2 },
            thickness: 2.5,
            color: INK_BRAND,
          });
          drawWrappedLine(line, quoteX, baselineY, INK_MUTED);
          cursorY -= effectiveH;
        }
        cursorY -= baseFontSize * 0.6;
        break;
      }

      case 'math': {
        const embeddedMath = block.image ? embeddedMathImages.get(block.image.bytes) : undefined;
        if (block.image && embeddedMath) {
          const maxMathH = pageDims.height - margin * 2 - 40;
          const scale = Math.min(
            1,
            contentWidth / Math.max(1, block.image.widthPt),
            maxMathH / Math.max(1, block.image.heightPt)
          );
          const drawW = block.image.widthPt * scale;
          const drawH = block.image.heightPt * scale;
          ensureHeight(drawH + 8);
          currentPage.drawImage(embeddedMath, {
            x: margin + (contentWidth - drawW) / 2,
            y: cursorY - drawH,
            width: drawW,
            height: drawH,
          });
          cursorY -= drawH + baseFontSize * 0.7;
          break;
        }

        // Fallback when MathJax/Canvas cannot rasterize display math.
        const pad = 8;
        const fallbackLineH = baseFontSize * 1.45;
        const fallbackLines = wrapSpans(
          [{ text: block.tex }],
          baseFontSize,
          Math.max(24, contentWidth - pad * 2)
        );
        const boxHeight = fallbackLines.length * fallbackLineH + pad * 2;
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
        let lineY = cursorY - pad - baseFontSize;
        for (const line of fallbackLines) {
          drawWrappedLine(line, margin + pad, lineY);
          lineY -= fallbackLineH;
        }
        cursorY -= boxHeight + baseFontSize * 0.6;
        break;
      }

      case 'code': {
        const codeSize = Math.max(8, baseFontSize * 0.86);
        const lineHeight = codeSize * 1.42;
        const padding = 8;
        const innerWidth = contentWidth - padding * 2;
        const rawLines = block.text.split('\n');
        const wrappedCodeLines: PdfFontRun[][] = [];

        const pushCodeChar = (line: PdfFontRun[], kind: PdfFontRun['fontKind'], ch: string): void => {
          const prev = line[line.length - 1];
          if (prev && prev.fontKind === kind) {
            prev.text += ch;
          } else {
            line.push({ fontKind: kind, text: ch });
          }
        };

        for (const rawLine of rawLines) {
          const runs = segmentPdfText(rawLine.replace(/\t/g, '  '));
          if (runs.length === 0) {
            wrappedCodeLines.push([]);
            continue;
          }
          let curLine: PdfFontRun[] = [];
          let curWidth = 0;
          for (const run of runs) {
            const runFont = run.fontKind === 'symbol' ? fonts.symbol : fonts.mono;
            for (const ch of run.text) {
              const chW = runFont.widthOfTextAtSize(ch, codeSize);
              if (curWidth + chW > innerWidth && curLine.length > 0) {
                wrappedCodeLines.push(curLine);
                curLine = [];
                curWidth = 0;
              }
              pushCodeChar(curLine, run.fontKind, ch);
              curWidth += chW;
            }
          }
          if (curLine.length > 0) wrappedCodeLines.push(curLine);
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
          for (const codeRuns of slice) {
            let lineX = margin + padding;
            for (const run of codeRuns) {
              const runFont = run.fontKind === 'symbol' ? fonts.symbol : fonts.mono;
              currentPage.drawText(run.text, {
                x: lineX,
                y: lineY,
                size: codeSize,
                font: runFont,
                color: INK_PRIMARY,
              });
              lineX += runFont.widthOfTextAtSize(run.text, codeSize);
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
          const cellHeights = wrappedCells.map((cellLines) =>
            cellLines.reduce(
              (sum, line) =>
                sum + Math.max(lineHeight, line.ascent + line.descent + cellFontSize * 0.22),
              0
            )
          );
          const rowHeight = Math.max(...cellHeights, lineHeight) + cellPad * 2;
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
            let cellCursorY = rowTopY - cellPad;
            for (const line of lines) {
              const effectiveH = Math.max(
                lineHeight,
                line.ascent + line.descent + cellFontSize * 0.22
              );
              const baselineY = cellCursorY - Math.max(cellFontSize, line.ascent);
              drawWrappedLine(line, cellX + cellPad, baselineY);
              cellCursorY -= effectiveH;
            }
          }
          cursorY -= rowHeight;
        }
        cursorY -= baseFontSize * 0.7;
        break;
      }

      case 'image': {
        const resolution = resolvePdfImageSource(block.src, localImages);
        let embedded: PDFImage | null = null;
        let displayWidth = 0;
        let displayHeight = 0;
        let jpegOrientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 = 1;
        let placeholderKind: 'external' | 'local-missing' | 'unsupported' =
          'unsupported';

        try {
          if (resolution.kind === 'direct') {
            if (resolution.format === 'png') {
              embedded = await doc.embedPng(resolution.bytes);
              displayWidth = embedded.width;
              displayHeight = embedded.height;
            } else {
              const stripped = prepareMarkdownJpegForPdf(resolution.bytes);
              if (stripped) {
                embedded = await doc.embedJpg(stripped.bytes);
                jpegOrientation = stripped.orientation;
                displayWidth = stripped.uprightWidth;
                displayHeight = stripped.uprightHeight;
              }
            }
          } else if (resolution.kind === 'transcode') {
            const pngBytes = await transcodeImageBytesToPng(
              resolution.bytes,
              resolution.mime,
              bgHex,
              { name: block.alt.trim() || block.src.split('/').pop() || 'This image' }
            );
            if (pngBytes) {
              embedded = await doc.embedPng(pngBytes);
              displayWidth = embedded.width;
              displayHeight = embedded.height;
            }
          } else if (
            resolution.kind === 'external' ||
            resolution.kind === 'local-missing'
          ) {
            placeholderKind = resolution.kind;
          }
        } catch (error: unknown) {
          if (error instanceof MarkdownImageLimitError) {
            throw error;
          }
          embedded = null;
        }

        if (embedded) {
          const maxImgH = pageDims.height - margin * 2 - 40;
          const scale = Math.min(
            1,
            contentWidth / Math.max(1, displayWidth),
            maxImgH / Math.max(1, displayHeight)
          );
          const drawW = displayWidth * scale;
          const drawH = displayHeight * scale;
          ensureHeight(drawH + 8);
          const drawOptions = computeOrientedPdfImageDrawOptions(
            {
              drawX: margin,
              drawY: cursorY - drawH,
              drawWidth: drawW,
              drawHeight: drawH,
            },
            jpegOrientation
          );
          currentPage.drawImage(embedded, {
            x: drawOptions.x,
            y: drawOptions.y,
            width: drawOptions.width,
            height: drawOptions.height,
            rotate: degrees(drawOptions.rotateDegrees),
          });
          cursorY -= drawH + baseFontSize * 0.7;
        } else {
          let placeholderText: string;
          if (placeholderKind === 'external') {
            skippedExternalImageCount += 1;
            placeholderText = block.alt
              ? `[External image skipped in offline PDF export: ${block.alt}]`
              : '[External image skipped in offline PDF export]';
          } else {
            skippedLocalImageCount += 1;
            if (placeholderKind === 'local-missing') {
              placeholderText = block.alt
                ? `[Local image not found: ${block.alt}]`
                : '[Local image not found]';
            } else {
              placeholderText = block.alt
                ? `[Image could not be embedded: ${block.alt}]`
                : '[Image could not be embedded]';
            }
          }
          const placeholder = cleanWinAnsi(placeholderText);
          const lineHeight = baseFontSize * 1.4;
          const lines = wrapSpans([{ text: placeholder, italic: true }], baseFontSize * 0.92, contentWidth - 16);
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

  for (const link of pendingInternalLinks) {
    const destination = headingDestinations.get(link.anchor);
    if (!destination) continue;
    appendLinkAnnotation(
      link.page,
      link.rect,
      doc.context.obj({
        Dest: [
          destination.page.ref,
          PDFName.of('XYZ'),
          PDFNumber.of(0),
          PDFNumber.of(destination.y),
          PDFNull,
        ],
      })
    );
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
    skippedLocalImageCount,
    mermaidRenderedCount: 0,
    mermaidFailedCount: 0,
    mathRenderedCount: 0,
    mathFailedCount: 0,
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
      'export',
      { math: true }
    );
    blocks = sanitizedFragmentToPdfBlocks(fragment);
  } else {
    const tokens = await lexMarkdownTokens(input.markdown, { math: true });
    blocks = markdownTokensToPdfBlocks(tokens);
  }

  const bgHex = normalizeHexColor(input.options.backgroundColor);
  const isDarkBg = isDarkHexColor(bgHex);
  const mermaidOutcome = await renderMermaidBlocksToImages(blocks, {
    backgroundColor: bgHex,
    isDark: isDarkBg,
    signal: ctx.signal,
  });
  blocks = mermaidOutcome.blocks;

  const inkHex = getPdfInkHexPalette(isDarkBg);
  const mathOutcome = await renderMathInPdfBlocks(blocks, {
    baseFontSize: FONT_SCALE_BASE[input.options.fontScale],
    primaryColorHex: inkHex.primary,
    mutedColorHex: inkHex.muted,
    linkColorHex: inkHex.brand,
    signal: ctx.signal,
  });
  blocks = mathOutcome.blocks;

  const result = await renderPdfBlocksToPdf(
    blocks,
    input.options,
    ctx,
    resolvedTitle,
    input.sourceName,
    stats.bytes,
    input.localImages
  );
  result.mermaidRenderedCount = mermaidOutcome.renderedCount;
  result.mermaidFailedCount = mermaidOutcome.failedCount;
  result.mathRenderedCount = mathOutcome.renderedCount;
  result.mathFailedCount = mathOutcome.failedCount;
  return result;
}
