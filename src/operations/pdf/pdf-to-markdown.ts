import { assertNotAborted } from '../image/shared.ts';
import { validateFileType } from '../shared/file-validation.ts';
import { sanitizeDownloadFilename } from '../shared/download.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import { ALLOWED_PDF_EXTS, ALLOWED_PDF_MIMES } from './pdf-math.ts';
import { destroyPdfJsDocument, openPdfJsDocument } from './pdfjs-client.ts';

export interface PdfToMarkdownInput {
  file: File;
}

export interface PdfToMarkdownResult {
  blob: Blob;
  filename: string;
  markdown: string;
  pageCount: number;
  lineCount: number;
  originalBytes: number;
  outputBytes: number;
}

interface PdfTextItem {
  str: string;
  hasEOL: boolean;
}

function isPdfTextItem(value: unknown): value is PdfTextItem {
  if (typeof value !== 'object' || value === null) return false;
  if (!('str' in value) || !('hasEOL' in value)) return false;

  const item = value as { str?: unknown; hasEOL?: unknown };
  return typeof item.str === 'string' && typeof item.hasEOL === 'boolean';
}

export function extractPdfPageText(items: readonly unknown[]): string {
  const lines: string[] = [];
  let currentLine = '';

  for (const item of items) {
    if (!isPdfTextItem(item)) continue;

    currentLine += item.str.replace(/\u00a0/g, ' ');
    if (item.hasEOL) {
      lines.push(currentLine.trimEnd());
      currentLine = '';
    }
  }

  if (currentLine.length > 0) {
    lines.push(currentLine.trimEnd());
  }

  return lines.join('\n').trim();
}

export function buildPdfMarkdown(pageTexts: readonly string[]): string {
  const sections = pageTexts.flatMap((pageText, index) => {
    const text = pageText.trim();
    return text ? [`## Page ${index + 1}\n\n${text}`] : [];
  });

  return sections.length > 0 ? `${sections.join('\n\n')}\n` : '';
}

export function buildPdfMarkdownFilename(sourceName: string): string {
  const baseName = sourceName.replace(/\.pdf$/i, '').trim() || 'document';
  return `${sanitizeDownloadFilename(baseName, 'document')}.md`;
}

export async function convertPdfToMarkdown(
  input: PdfToMarkdownInput,
  ctx: OperationContext
): Promise<PdfToMarkdownResult> {
  assertNotAborted(ctx.signal);

  const typeCheck = validateFileType(input.file, ALLOWED_PDF_MIMES, ALLOWED_PDF_EXTS);
  if (!typeCheck.ok) {
    throw new Error(typeCheck.message);
  }

  ctx.reportProgress({ ratio: null, label: 'Extracting PDF text…' });
  const bytes = new Uint8Array(await input.file.arrayBuffer());
  assertNotAborted(ctx.signal);

  const pdfDoc = await openPdfJsDocument(bytes);
  try {
    if (!Number.isInteger(pdfDoc.numPages) || pdfDoc.numPages < 1) {
      throw new Error('This PDF has no pages to convert.');
    }

    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
      assertNotAborted(ctx.signal);
      const page = await pdfDoc.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        assertNotAborted(ctx.signal);
        pageTexts.push(extractPdfPageText(content.items));
      } finally {
        page.cleanup();
      }

      ctx.reportProgress({
        ratio: pageNumber / pdfDoc.numPages,
        label: `Extracting page ${pageNumber} of ${pdfDoc.numPages}…`,
      });
    }

    const markdown = buildPdfMarkdown(pageTexts);
    if (!markdown) {
      throw new Error(
        'This PDF has no selectable text. Scanned pages are images and need text recognition (OCR) in a PDF app before conversion.'
      );
    }

    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const lineCount = markdown.trimEnd().split(/\r?\n/).length;

    ctx.reportProgress({ ratio: 1, label: 'Ready' });
    return {
      blob,
      filename: buildPdfMarkdownFilename(input.file.name),
      markdown,
      pageCount: pdfDoc.numPages,
      lineCount,
      originalBytes: input.file.size,
      outputBytes: blob.size,
    };
  } finally {
    await destroyPdfJsDocument(pdfDoc);
  }
}
