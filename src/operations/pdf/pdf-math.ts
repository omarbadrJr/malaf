import { formatCount } from '../../utils/pluralize.ts';
import { deduplicateZipNames } from '../../utils/zip.ts';
import type { ExifOrientation } from '../image/jpeg-metadata.ts';
import {
  IMAGE_QUALITY_POLICY,
  getDeviceCanvasPixelLimit,
  type DeviceCanvasTier,
} from '../shared/file-validation.ts';

export const ALLOWED_PDF_MIMES = ['application/pdf'] as const;
export const ALLOWED_PDF_EXTS = ['.pdf'] as const;

export const PDF_BASE_DPI = 72;
export type PdfImagePresetId = 'fast' | 'balanced' | 'high' | 'ultra';

export interface PdfImagePreset {
  readonly id: PdfImagePresetId;
  readonly label: string;
  readonly dpi: number;
  readonly isDefault?: boolean;
}

const BALANCED_PDF_IMAGE_PRESET: PdfImagePreset = {
  id: 'balanced',
  label: 'Balanced',
  dpi: 300,
  isDefault: true,
};

export const PDF_IMAGE_PRESETS: readonly PdfImagePreset[] = [
  { id: 'fast', label: 'Fast & small', dpi: 200 },
  BALANCED_PDF_IMAGE_PRESET,
  { id: 'high', label: 'High', dpi: 400 },
  { id: 'ultra', label: 'Ultra', dpi: 600 },
] as const;

export const DEFAULT_PDF_IMAGE_PRESET_ID: PdfImagePresetId = 'balanced';

export interface PdfPageSizePt {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
}

export interface PdfPixelDims {
  readonly width: number;
  readonly height: number;
  readonly pixels: number;
}

export interface PdfPresetEvaluation {
  readonly preset: PdfImagePreset;
  readonly available: boolean;
  readonly exceedingPages: readonly number[];
  readonly totalPixels: number;
  readonly minDims: PdfPixelDims;
  readonly maxDims: PdfPixelDims;
  readonly allSameSize: boolean;
  readonly pageCount: number;
  readonly disabledReason: string | null;
}

export interface PdfToImagesPreflightResult {
  readonly tier: DeviceCanvasTier;
  readonly maxPagePixels: number;
  readonly totalWarningPixels: number;
  readonly presets: readonly PdfPresetEvaluation[];
  readonly selected: PdfPresetEvaluation;
  readonly highestWorkingPresetId: PdfImagePresetId | null;
  readonly exceedsTotalWarning: boolean;
  readonly totalMegapixels: number;
  readonly recommendedSplitBatchEndPage: number | null;
}

export function getPdfImagePreset(id: PdfImagePresetId): PdfImagePreset {
  return PDF_IMAGE_PRESETS.find((preset) => preset.id === id) ?? BALANCED_PDF_IMAGE_PRESET;
}

export function getLowerPdfImagePresetId(id: PdfImagePresetId): PdfImagePresetId | null {
  const idx = PDF_IMAGE_PRESETS.findIndex((preset) => preset.id === id);
  if (idx <= 0) return null;
  return PDF_IMAGE_PRESETS[idx - 1]?.id ?? null;
}

export function computePdfPagePixelDimensions(
  widthPt: number,
  heightPt: number,
  dpi: number
): PdfPixelDims {
  const scale = dpi / PDF_BASE_DPI;
  const width = Math.max(1, Math.round(widthPt * scale));
  const height = Math.max(1, Math.round(heightPt * scale));
  return { width, height, pixels: width * height };
}

export function formatPdfOutputDimensionsSummary(evalResult: PdfPresetEvaluation): string {
  if (evalResult.allSameSize) {
    return `${evalResult.minDims.width} × ${evalResult.minDims.height} px`;
  }
  return `${evalResult.minDims.width} × ${evalResult.minDims.height} px to ${evalResult.maxDims.width} × ${evalResult.maxDims.height} px (${formatCount(evalResult.pageCount, 'page')})`;
}

export function preflightPdfToImages(
  allPages: readonly PdfPageSizePt[],
  targetPageNumbers: readonly number[],
  selectedPresetId: PdfImagePresetId,
  options?: {
    tier?: DeviceCanvasTier;
    maxPagePixels?: number;
    totalWarningPixels?: number;
  }
): PdfToImagesPreflightResult {
  const tier = options?.tier ?? 'desktop';
  const maxPagePixels = options?.maxPagePixels ?? getDeviceCanvasPixelLimit(tier);
  const totalWarningPixels =
    options?.totalWarningPixels ?? IMAGE_QUALITY_POLICY.pdfTotalWarningPixels;

  const pageMap = new Map<number, PdfPageSizePt>();
  for (const page of allPages) {
    pageMap.set(page.pageNumber, page);
  }
  const targetPages: PdfPageSizePt[] = [];
  for (const pageNum of targetPageNumbers) {
    const info = pageMap.get(pageNum);
    if (info) targetPages.push(info);
  }

  const rawEvaluations = PDF_IMAGE_PRESETS.map((preset) => {
    const exceedingPages: number[] = [];
    let totalPixels = 0;
    let minDims: PdfPixelDims = { width: 0, height: 0, pixels: Infinity };
    let maxDims: PdfPixelDims = { width: 0, height: 0, pixels: -1 };
    let firstWidth = -1;
    let firstHeight = -1;
    let allSameSize = true;

    for (const page of targetPages) {
      const dims = computePdfPagePixelDimensions(page.widthPt, page.heightPt, preset.dpi);
      totalPixels += dims.pixels;
      if (dims.pixels > maxPagePixels) {
        exceedingPages.push(page.pageNumber);
      }
      if (firstWidth === -1) {
        firstWidth = dims.width;
        firstHeight = dims.height;
      } else if (dims.width !== firstWidth || dims.height !== firstHeight) {
        allSameSize = false;
      }
      if (
        dims.pixels < minDims.pixels ||
        (dims.pixels === minDims.pixels && dims.width < minDims.width)
      ) {
        minDims = dims;
      }
      if (
        dims.pixels > maxDims.pixels ||
        (dims.pixels === maxDims.pixels && dims.width > maxDims.width)
      ) {
        maxDims = dims;
      }
    }

    if (targetPages.length === 0) {
      minDims = { width: 0, height: 0, pixels: 0 };
      maxDims = { width: 0, height: 0, pixels: 0 };
    }

    return {
      preset,
      available: exceedingPages.length === 0,
      exceedingPages,
      totalPixels,
      minDims,
      maxDims,
      allSameSize,
      pageCount: targetPages.length,
    };
  });

  let highestWorkingPresetId: PdfImagePresetId | null = null;
  for (let i = rawEvaluations.length - 1; i >= 0; i -= 1) {
    const entry = rawEvaluations[i];
    if (entry?.available) {
      highestWorkingPresetId = entry.preset.id;
      break;
    }
  }
  const fallbackPreset = highestWorkingPresetId
    ? getPdfImagePreset(highestWorkingPresetId)
    : null;

  const presets: PdfPresetEvaluation[] = rawEvaluations.map((entry) => {
    if (entry.available) {
      return { ...entry, disabledReason: null };
    }
    const pagePhrase =
      entry.exceedingPages.length === 1
        ? `Page ${entry.exceedingPages[0]} is`
        : `Pages ${formatPageRanges(entry.exceedingPages)} are`;
    const disabledReason = fallbackPreset
      ? `${pagePhrase} too large for ${entry.preset.label} on this device. Use ${fallbackPreset.label}.`
      : `${pagePhrase} too large for ${entry.preset.label} on this device.`;
    return { ...entry, disabledReason };
  });

  const selected =
    presets.find((entry) => entry.preset.id === selectedPresetId) ??
    presets[1] ??
    presets[0] ?? {
      preset: BALANCED_PDF_IMAGE_PRESET,
      available: false,
      exceedingPages: [],
      totalPixels: 0,
      minDims: { width: 0, height: 0, pixels: 0 },
      maxDims: { width: 0, height: 0, pixels: 0 },
      allSameSize: true,
      pageCount: 0,
      disabledReason: null,
    };
  const exceedsTotalWarning =
    selected.available && selected.totalPixels > totalWarningPixels;

  let recommendedSplitBatchEndPage: number | null = null;
  if (exceedsTotalWarning && targetPages.length > 1) {
    let runningPixels = 0;
    let countWithinBudget = 0;
    for (const page of targetPages) {
      const dims = computePdfPagePixelDimensions(
        page.widthPt,
        page.heightPt,
        selected.preset.dpi
      );
      if (countWithinBudget > 0 && runningPixels + dims.pixels > totalWarningPixels) {
        break;
      }
      runningPixels += dims.pixels;
      countWithinBudget += 1;
    }
    const safeCount = Math.max(1, Math.min(targetPages.length - 1, countWithinBudget));
    recommendedSplitBatchEndPage = targetPages[safeCount - 1]?.pageNumber ?? safeCount;
  }

  return {
    tier,
    maxPagePixels,
    totalWarningPixels,
    presets,
    selected,
    highestWorkingPresetId,
    exceedsTotalWarning,
    totalMegapixels: selected.totalPixels / 1_000_000,
    recommendedSplitBatchEndPage,
  };
}

export interface OrientedPdfImageDrawOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  rotateDegrees: number;
}

export function computeOrientedPdfImageDrawOptions(
  placement: Pick<ImagePagePlacement, 'drawX' | 'drawY' | 'drawWidth' | 'drawHeight'>,
  orientation: ExifOrientation
): OrientedPdfImageDrawOptions {
  const { drawX: dx, drawY: dy, drawWidth: dw, drawHeight: dh } = placement;
  switch (orientation) {
    case 1:
      return { x: dx, y: dy, width: dw, height: dh, rotateDegrees: 0 };
    case 2:
      return { x: dx + dw, y: dy, width: -dw, height: dh, rotateDegrees: 0 };
    case 3:
      return { x: dx + dw, y: dy + dh, width: dw, height: dh, rotateDegrees: 180 };
    case 4:
      return { x: dx, y: dy + dh, width: dw, height: -dh, rotateDegrees: 0 };
    case 5:
      return { x: dx + dw, y: dy + dh, width: dh, height: -dw, rotateDegrees: -90 };
    case 6:
      return { x: dx, y: dy + dh, width: dh, height: dw, rotateDegrees: -90 };
    case 7:
      return { x: dx, y: dy, width: dh, height: -dw, rotateDegrees: 90 };
    case 8:
      return { x: dx + dw, y: dy, width: dh, height: dw, rotateDegrees: 90 };
  }
}

export type PdfPageRotation = 0 | 90 | 180 | 270;
export type ImageToPdfPagePreset = 'fit' | 'a4' | 'letter';

export type PageRangeParseResult =
  | {
      ok: true;
      groups: number[][];
      flatPages: number[];
    }
  | {
      ok: false;
      message: string;
    };

export { deduplicateZipNames };

export function parsePageRanges(expression: string, totalPages: number): PageRangeParseResult {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { ok: false, message: 'This PDF has no pages to process.' };
  }

  const trimmed = expression.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Enter at least one page or range (for example, 1-3, 5).',
    };
  }

  const parts = trimmed.split(',');
  const groups: number[][] = [];
  const flatPages: number[] = [];

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) {
      return {
        ok: false,
        message: 'Enter valid page numbers separated by commas (for example, 1-3, 5).',
      };
    }

    const match = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) {
      return {
        ok: false,
        message: `Invalid page range "${part}". Use numbers like 1-3, 5.`,
      };
    }

    const start = Number(match[1]);
    const end = match[2] !== undefined ? Number(match[2]) : start;

    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1) {
      return {
        ok: false,
        message: `Page numbers must start at 1 ("${part}").`,
      };
    }

    if (start > totalPages || end > totalPages) {
      return {
        ok: false,
        message: `Page ${Math.max(start, end)} is outside this ${totalPages}-page PDF.`,
      };
    }

    if (start > end) {
      return {
        ok: false,
        message: `Invalid range "${part}": start page must be less than or equal to end page.`,
      };
    }

    const group: number[] = [];
    for (let page = start; page <= end; page += 1) {
      group.push(page);
      flatPages.push(page);
    }
    groups.push(group);
  }

  return { ok: true, groups, flatPages };
}

export function formatPageRanges(pages: readonly number[]): string {
  const uniqueSorted = Array.from(
    new Set(pages.filter((page) => Number.isInteger(page) && page >= 1))
  ).sort((a, b) => a - b);

  if (uniqueSorted.length === 0) return '';

  const segments: string[] = [];
  let rangeStart = uniqueSorted[0] ?? 1;
  let rangeEnd = rangeStart;

  for (let i = 1; i < uniqueSorted.length; i += 1) {
    const current = uniqueSorted[i];
    if (current === undefined) continue;
    if (current === rangeEnd + 1) {
      rangeEnd = current;
    } else {
      segments.push(rangeStart === rangeEnd ? `${rangeStart}` : `${rangeStart}-${rangeEnd}`);
      rangeStart = current;
      rangeEnd = current;
    }
  }

  segments.push(rangeStart === rangeEnd ? `${rangeStart}` : `${rangeStart}-${rangeEnd}`);
  return segments.join(', ');
}

export function reorderItems<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (items.length <= 1) return [...items];
  const safeFrom = Math.max(0, Math.min(items.length - 1, Math.trunc(fromIndex)));
  const safeTo = Math.max(0, Math.min(items.length - 1, Math.trunc(toIndex)));
  if (safeFrom === safeTo) return [...items];

  const next = [...items];
  const [moved] = next.splice(safeFrom, 1);
  if (moved !== undefined) {
    next.splice(safeTo, 0, moved);
  }
  return next;
}

export function normalizeRotation(currentDegrees: number, deltaDegrees: number): PdfPageRotation {
  const raw = Math.round((currentDegrees + deltaDegrees) / 90) * 90;
  const wrapped = ((raw % 360) + 360) % 360;
  if (wrapped === 90) return 90;
  if (wrapped === 180) return 180;
  if (wrapped === 270) return 270;
  return 0;
}

export function buildPdfOutputFilename(
  inputName: string,
  suffix: string,
  ext: 'pdf' | 'zip' = 'pdf'
): string {
  const base = inputName.replace(/\.[^.]+$/, '') || 'document';
  return suffix ? `${base}-${suffix}.${ext}` : `${base}.${ext}`;
}

export interface ImagePagePlacement {
  pageWidth: number;
  pageHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

export function computeImagePlacementOnPage(
  imgW: number,
  imgH: number,
  pagePreset: ImageToPdfPagePreset,
  marginPt: number
): ImagePagePlacement {
  const safeW = Math.max(1, imgW);
  const safeH = Math.max(1, imgH);
  const safeMargin = Math.max(0, marginPt);

  if (pagePreset === 'fit') {
    return {
      pageWidth: safeW,
      pageHeight: safeH,
      drawX: 0,
      drawY: 0,
      drawWidth: safeW,
      drawHeight: safeH,
    };
  }

  const shortEdge = pagePreset === 'a4' ? 595.28 : 612;
  const longEdge = pagePreset === 'a4' ? 841.89 : 792;
  const isLandscape = safeW > safeH;

  const pageWidth = isLandscape ? longEdge : shortEdge;
  const pageHeight = isLandscape ? shortEdge : longEdge;
  const usableW = Math.max(10, pageWidth - 2 * safeMargin);
  const usableH = Math.max(10, pageHeight - 2 * safeMargin);

  const scale = Math.min(usableW / safeW, usableH / safeH);
  const drawWidth = safeW * scale;
  const drawHeight = safeH * scale;
  const drawX = (pageWidth - drawWidth) / 2;
  const drawY = (pageHeight - drawHeight) / 2;

  return {
    pageWidth,
    pageHeight,
    drawX,
    drawY,
    drawWidth,
    drawHeight,
  };
}
