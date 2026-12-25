import { createZipBlob, type ZipEntry } from '../../utils/zip.ts';
import { assertNotAborted, canvasToVerifiedBlob } from '../image/shared.ts';
import {
  detectDeviceCanvasTier,
  probeCanvasCapability,
  validateFileType,
  type DeviceCanvasTier,
} from '../shared/file-validation.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import { PdfRenderError, isAbortError } from './pdf-errors.ts';
import {
  ALLOWED_PDF_EXTS,
  ALLOWED_PDF_MIMES,
  PDF_BASE_DPI,
  buildPdfOutputFilename,
  computePdfPagePixelDimensions,
  formatPdfOutputDimensionsSummary,
  getLowerPdfImagePresetId,
  getPdfImagePreset,
  parsePageRanges,
  preflightPdfToImages,
  type PdfImagePresetId,
} from './pdf-math.ts';
import {
  destroyPdfJsDocument,
  inspectPdfPageSizes,
  openPdfJsDocument,
  renderPdfPageToCanvas,
} from './pdfjs-client.ts';

export type PdfImageExportFormat = 'image/png' | 'image/jpeg';

export class PdfToImagesError extends PdfRenderError {
  readonly pageNumber?: number;
  readonly presetId: PdfImagePresetId;
  readonly lowerPresetId: PdfImagePresetId | null;
  readonly canSplitBatch: boolean;

  constructor(
    message: string,
    details: {
      pageNumber?: number;
      presetId: PdfImagePresetId;
      lowerPresetId: PdfImagePresetId | null;
      canSplitBatch: boolean;
    }
  ) {
    super(message);
    this.name = 'PdfToImagesError';
    this.pageNumber = details.pageNumber;
    this.presetId = details.presetId;
    this.lowerPresetId = details.lowerPresetId;
    this.canSplitBatch = details.canSplitBatch;
  }
}

export interface PdfToImagesInput {
  file: File;
  format: PdfImageExportFormat;
  quality: number;
  presetId: PdfImagePresetId;
  rangeExpression?: string;
  tier?: DeviceCanvasTier;
}

export interface PdfToImagesResult {
  blob: Blob;
  filename: string;
  isZip: boolean;
  pageCount: number;
  format: PdfImageExportFormat;
  presetId: PdfImagePresetId;
  outputDimensionsText: string;
  originalBytes: number;
  outputBytes: number;
}

export async function renderPdfToImages(
  input: PdfToImagesInput,
  ctx: OperationContext
): Promise<PdfToImagesResult> {
  assertNotAborted(ctx.signal);

  const typeCheck = validateFileType(input.file, ALLOWED_PDF_MIMES, ALLOWED_PDF_EXTS);
  if (!typeCheck.ok) {
    throw new Error(typeCheck.message);
  }

  ctx.reportProgress({
    ratio: null,
    label: 'Rendering pages…',
  });

  const srcBytes = new Uint8Array(await input.file.arrayBuffer());
  assertNotAborted(ctx.signal);

  const pdfDoc = await openPdfJsDocument(srcBytes);

  try {
    const totalPages = pdfDoc.numPages;
    let targetPages: number[];

    const rawRange = input.rangeExpression?.trim() ?? '';
    if (rawRange) {
      const parsed = parsePageRanges(rawRange, totalPages);
      if (!parsed.ok) {
        throw new Error(parsed.message);
      }
      targetPages = Array.from(new Set(parsed.flatPages));
    } else {
      targetPages = Array.from({ length: totalPages }, (_, index) => index + 1);
    }

    const tier = input.tier ?? detectDeviceCanvasTier();
    const preset = getPdfImagePreset(input.presetId);
    const scale = preset.dpi / PDF_BASE_DPI;
    const pageSizes = await inspectPdfPageSizes(pdfDoc);
    assertNotAborted(ctx.signal);

    const preflight = preflightPdfToImages(pageSizes, targetPages, input.presetId, { tier });
    if (!preflight.selected.available) {
      throw new PdfToImagesError(
        preflight.selected.disabledReason ??
          `This PDF is too large for ${preset.label} on this device.`,
        {
          pageNumber: preflight.selected.exceedingPages[0],
          presetId: input.presetId,
          lowerPresetId: preflight.highestWorkingPresetId,
          canSplitBatch: targetPages.length > 1,
        }
      );
    }

    // Probe extremal target page dimensions before rendering any page.
    const pageMap = new Map(pageSizes.map((entry) => [entry.pageNumber, entry]));
    let maxArea = { pageNumber: 1, width: 0, height: 0, area: -1 };
    let maxW = { pageNumber: 1, width: 0, height: 0 };
    let maxH = { pageNumber: 1, width: 0, height: 0 };

    for (const pageNum of targetPages) {
      const info = pageMap.get(pageNum);
      if (!info) continue;
      const dims = computePdfPagePixelDimensions(info.widthPt, info.heightPt, preset.dpi);
      if (dims.pixels > maxArea.area) {
        maxArea = { pageNumber: pageNum, width: dims.width, height: dims.height, area: dims.pixels };
      }
      if (dims.width > maxW.width) {
        maxW = { pageNumber: pageNum, width: dims.width, height: dims.height };
      }
      if (dims.height > maxH.height) {
        maxH = { pageNumber: pageNum, width: dims.width, height: dims.height };
      }
    }

    const seenDims = new Set<string>();
    const lowerPresetId = getLowerPdfImagePresetId(input.presetId);
    for (const candidate of [maxArea, maxW, maxH]) {
      if (candidate.width <= 0 || candidate.height <= 0) continue;
      const key = `${candidate.width}x${candidate.height}`;
      if (seenDims.has(key)) continue;
      seenDims.add(key);
      const probe = probeCanvasCapability(candidate.width, candidate.height);
      if (!probe.ok) {
        throw new PdfToImagesError(probe.message, {
          pageNumber: candidate.pageNumber,
          presetId: input.presetId,
          lowerPresetId,
          canSplitBatch: targetPages.length > 1,
        });
      }
    }

    const ext = input.format === 'image/jpeg' ? 'jpg' : 'png';
    const baseName = input.file.name.replace(/\.[^.]+$/, '') || 'document';
    const digits = String(totalPages).length;
    const outputDimensionsText = formatPdfOutputDimensionsSummary(preflight.selected);

    if (targetPages.length === 1) {
      const pageNum = targetPages[0] ?? 1;
      ctx.reportProgress({
        ratio: 0.25,
        label: `Rendering page ${pageNum} of ${totalPages}…`,
      });

      let rendered: Awaited<ReturnType<typeof renderPdfPageToCanvas>> | null = null;
      try {
        rendered = await renderPdfPageToCanvas(pdfDoc, pageNum, {
          scale,
          backgroundColor: '#FFFFFF',
          tier,
        });
        assertNotAborted(ctx.signal);
        const blob = await canvasToVerifiedBlob(rendered.canvas, input.format, input.quality);
        return {
          blob,
          filename: `${baseName}-page-${String(pageNum).padStart(digits, '0')}.${ext}`,
          isZip: false,
          pageCount: 1,
          format: input.format,
          presetId: input.presetId,
          outputDimensionsText,
          originalBytes: input.file.size,
          outputBytes: blob.size,
        };
      } catch (error: unknown) {
        if (isAbortError(error) || error instanceof PdfToImagesError) {
          throw error;
        }
        throw new PdfToImagesError(
          `Could not render page ${pageNum} at ${preset.label} on this device. Try a lower preset or export fewer pages at a time.`,
          {
            pageNumber: pageNum,
            presetId: input.presetId,
            lowerPresetId,
            canSplitBatch: false,
          }
        );
      } finally {
        if (rendered) {
          rendered.canvas.width = 0;
          rendered.canvas.height = 0;
        }
      }
    }

    const entries: ZipEntry[] = [];

    for (let i = 0; i < targetPages.length; i += 1) {
      assertNotAborted(ctx.signal);
      const pageNum = targetPages[i];
      if (pageNum === undefined) continue;

      ctx.reportProgress({
        ratio: i / targetPages.length,
        label: `Rendering page ${i + 1} of ${targetPages.length}…`,
      });

      let rendered: Awaited<ReturnType<typeof renderPdfPageToCanvas>> | null = null;
      try {
        rendered = await renderPdfPageToCanvas(pdfDoc, pageNum, {
          scale,
          backgroundColor: '#FFFFFF',
          tier,
        });
        assertNotAborted(ctx.signal);
        const blob = await canvasToVerifiedBlob(rendered.canvas, input.format, input.quality);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        entries.push({
          name: `${baseName}-page-${String(pageNum).padStart(digits, '0')}.${ext}`,
          data: bytes,
        });
      } catch (error: unknown) {
        entries.length = 0;
        if (isAbortError(error) || error instanceof PdfToImagesError) {
          throw error;
        }
        throw new PdfToImagesError(
          `Could not render page ${pageNum} at ${preset.label} on this device. Try a lower preset or export fewer pages at a time.`,
          {
            pageNumber: pageNum,
            presetId: input.presetId,
            lowerPresetId,
            canSplitBatch: targetPages.length > 1,
          }
        );
      } finally {
        if (rendered) {
          rendered.canvas.width = 0;
          rendered.canvas.height = 0;
        }
      }
    }

    assertNotAborted(ctx.signal);
    ctx.reportProgress({
      ratio: 0.95,
      label: 'Creating ZIP…',
    });

    const zipBlob = await createZipBlob(entries, { level: 0 });

    return {
      blob: zipBlob,
      filename: buildPdfOutputFilename(input.file.name, 'images', 'zip'),
      isZip: true,
      pageCount: entries.length,
      format: input.format,
      presetId: input.presetId,
      outputDimensionsText,
      originalBytes: input.file.size,
      outputBytes: zipBlob.size,
    };
  } finally {
    await destroyPdfJsDocument(pdfDoc);
  }
}
