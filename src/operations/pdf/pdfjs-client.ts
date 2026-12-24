import type { PDFDocumentProxy } from 'pdfjs-dist';
import { canvasToVerifiedBlob } from '../image/shared.ts';
import { checkCanvasPixelLimit } from '../shared/file-validation.ts';
import { classifyPdfError } from './pdf-errors.ts';
import { normalizeRotation } from './pdf-math.ts';

export async function openPdfJsDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/assets/pdfjs/pdf.worker.min.mjs';

  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: '/assets/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/assets/pdfjs/standard_fonts/',
    useSystemFonts: false,
    useWasm: false,
  });

  try {
    return await task.promise;
  } catch (error: unknown) {
    await task.destroy().catch(() => {});
    throw classifyPdfError(error);
  }
}

export async function destroyPdfJsDocument(pdfDoc: PDFDocumentProxy): Promise<void> {
  try {
    await pdfDoc.cleanup();
  } catch {
    // Ignore cleanup errors during teardown
  }
  try {
    await pdfDoc.loadingTask.destroy();
  } catch {
    // Ignore loadingTask teardown errors
  }
}

export interface RenderPdfPageOptions {
  scale?: number;
  maxEdge?: number;
  rotationDelta?: number;
  backgroundColor?: string;
}

export interface RenderedPdfCanvas {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export async function renderPdfPageToCanvas(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  options: RenderPdfPageOptions = {}
): Promise<RenderedPdfCanvas> {
  const page = await pdfDoc.getPage(pageNumber);
  const canvas = document.createElement('canvas');

  try {
    const totalRotation = normalizeRotation(page.rotate, options.rotationDelta ?? 0);
    const baseViewport = page.getViewport({ scale: 1, rotation: totalRotation });
    const scale =
      options.maxEdge !== undefined
        ? Math.min(2, options.maxEdge / Math.max(baseViewport.width, baseViewport.height, 1))
        : (options.scale ?? 1.5);

    const viewport = page.getViewport({ scale, rotation: totalRotation });
    const width = Math.max(1, Math.round(viewport.width));
    const height = Math.max(1, Math.round(viewport.height));

    const pixelCheck = checkCanvasPixelLimit(width, height);
    if (!pixelCheck.ok) {
      throw new Error(pixelCheck.message);
    }

    canvas.width = width;
    canvas.height = height;

    const background = options.backgroundColor?.trim() || '#FFFFFF';
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
    }

    await page.render({
      canvas,
      viewport,
      background,
    }).promise;

    return { canvas, width, height };
  } catch (error: unknown) {
    canvas.width = 0;
    canvas.height = 0;
    throw classifyPdfError(error);
  } finally {
    page.cleanup();
  }
}

export async function renderPdfPageThumbnailUrl(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  maxEdge = 280,
  rotationDelta = 0
): Promise<{ url: string; width: number; height: number }> {
  const rendered = await renderPdfPageToCanvas(pdfDoc, pageNumber, { maxEdge, rotationDelta });
  try {
    const blob = await canvasToVerifiedBlob(rendered.canvas, 'image/png');
    return {
      url: URL.createObjectURL(blob),
      width: rendered.width,
      height: rendered.height,
    };
  } finally {
    rendered.canvas.width = 0;
    rendered.canvas.height = 0;
  }
}
