import { formatFileSize } from '../../utils/format-size.ts';

export type FileValidationResult =
  | { ok: true }
  | { ok: false; message: string };

export type DeviceCanvasTier = 'desktop' | 'mobile';

export const IMAGE_QUALITY_POLICY = {
  minQuality: 0.1,
  maxQuality: 1.0,
  minQualityPercent: 10,
  maxQualityPercent: 100,
  defaultExportQuality: 0.95,
  defaultExportQualityPercent: 95,
  defaultCompressQuality: 0.8,
  defaultCompressQualityPercent: 80,
  desktopMaxCanvasPixels: 50_000_000,
  mobileMaxCanvasPixels: 16_700_000,
  desktopMaxDecodePixels: 120_000_000,
  mobileMaxDecodePixels: 50_000_000,
  pdfTotalWarningPixels: 200_000_000,
  // Deferred — do not enable in V1 until tested on weakest targeted iOS 18 iPhone
  // (3 A4 pages at Ultra repeatedly without reload).
  mobileMiddleZoneEnabled: false,
  mobileMiddleZoneMaxPagePixels: 36_000_000,
  mobileMiddleZoneMaxTotalPixels: 110_000_000,
} as const;

export interface CanvasPixelLimitOptions {
  tier?: DeviceCanvasTier;
  maxPixels?: number;
  subject?: string;
}

export function clampImageQuality(quality: number | undefined): number {
  if (quality === undefined || !Number.isFinite(quality)) {
    return IMAGE_QUALITY_POLICY.defaultExportQuality;
  }
  return Math.min(
    IMAGE_QUALITY_POLICY.maxQuality,
    Math.max(IMAGE_QUALITY_POLICY.minQuality, quality)
  );
}

export function detectDeviceCanvasTier(): DeviceCanvasTier {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'desktop';
  }
  if (window.matchMedia('(pointer: coarse)').matches) {
    return 'mobile';
  }
  const hasNoHover = window.matchMedia('(hover: none)').matches;
  const hasAnyCoarse = window.matchMedia('(any-pointer: coarse)').matches;
  const touchPoints = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints ?? 0) : 0;
  if (hasNoHover && (hasAnyCoarse || touchPoints > 0)) {
    return 'mobile';
  }
  return 'desktop';
}

export function getDeviceCanvasPixelLimit(
  tier: DeviceCanvasTier = detectDeviceCanvasTier()
): number {
  return tier === 'mobile'
    ? IMAGE_QUALITY_POLICY.mobileMaxCanvasPixels
    : IMAGE_QUALITY_POLICY.desktopMaxCanvasPixels;
}

export function getDeviceDecodePixelLimit(
  tier: DeviceCanvasTier = detectDeviceCanvasTier()
): number {
  return tier === 'mobile'
    ? IMAGE_QUALITY_POLICY.mobileMaxDecodePixels
    : IMAGE_QUALITY_POLICY.desktopMaxDecodePixels;
}

export function formatMegapixels(pixels: number): string {
  if (pixels % 1_000_000 === 0) {
    return String(pixels / 1_000_000);
  }
  return (pixels / 1_000_000).toFixed(1);
}

export function validateFileType(
  file: File,
  allowedMimeTypes: readonly string[],
  allowedExtensions: readonly string[]
): FileValidationResult {
  const mime = file.type.toLowerCase();
  const extMatch = file.name.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch?.[1] ? `.${extMatch[1]}` : '';

  const mimeAllowed = mime !== '' && allowedMimeTypes.includes(mime);
  const extAllowed = ext !== '' && allowedExtensions.includes(ext);

  if (mimeAllowed || extAllowed) {
    return { ok: true };
  }

  return {
    ok: false,
    message: `Unsupported file type. Choose ${allowedExtensions.join(', ')}.`,
  };
}

export function validateFileSize(file: File, maxBytes: number): FileValidationResult {
  if (file.size <= maxBytes) {
    return { ok: true };
  }

  return {
    ok: false,
    message: `File is too large (${formatFileSize(file.size)}). Maximum allowed is ${formatFileSize(maxBytes)}.`,
  };
}

export function checkCanvasPixelLimit(
  width: number,
  height: number,
  maxPixelsOrOptions?: number | CanvasPixelLimitOptions
): FileValidationResult {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {
      ok: false,
      message: 'Image dimensions are invalid.',
    };
  }

  const options: CanvasPixelLimitOptions =
    typeof maxPixelsOrOptions === 'number'
      ? { maxPixels: maxPixelsOrOptions }
      : (maxPixelsOrOptions ?? {});
  const maxPixels = options.maxPixels ?? getDeviceCanvasPixelLimit(options.tier);

  const totalPixels = width * height;
  if (Number.isFinite(totalPixels) && totalPixels <= maxPixels) {
    return { ok: true };
  }

  const mp = (totalPixels / 1_000_000).toFixed(1);
  const limitMp = formatMegapixels(maxPixels);
  const subject = options.subject ?? 'This image';

  return {
    ok: false,
    message: `${subject} is ${Math.round(width)} × ${Math.round(height)} (about ${mp} MP), which exceeds the ${limitMp} MP limit on this device. Resize or crop it below ${limitMp} MP, then try again.`,
  };
}

export function checkSourceDecodePixelLimit(
  width: number,
  height: number,
  options?: { tier?: DeviceCanvasTier; maxPixels?: number }
): FileValidationResult {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {
      ok: false,
      message: 'Image dimensions are invalid.',
    };
  }

  const maxPixels = options?.maxPixels ?? getDeviceDecodePixelLimit(options?.tier);
  const totalPixels = width * height;
  if (Number.isFinite(totalPixels) && totalPixels <= maxPixels) {
    return { ok: true };
  }

  const mp = (totalPixels / 1_000_000).toFixed(1);
  const limitMp = formatMegapixels(maxPixels);

  return {
    ok: false,
    message: `This image is ${Math.round(width)} × ${Math.round(height)} (about ${mp} MP), which is too large to decode safely on this device (limit ${limitMp} MP). Resize it in another app below ${limitMp} MP, then try again.`,
  };
}

export function probeCanvasCapability(width: number, height: number): FileValidationResult {
  const safeW = Math.round(width);
  const safeH = Math.round(height);
  if (!Number.isFinite(safeW) || !Number.isFinite(safeH) || safeW < 1 || safeH < 1) {
    return { ok: false, message: 'Image dimensions are invalid.' };
  }

  if (typeof document === 'undefined') {
    return { ok: true };
  }

  const failureMessage = `This browser could not allocate a ${safeW} × ${safeH} canvas on this device. Try a smaller size or lower preset.`;
  const canvas = document.createElement('canvas');

  try {
    canvas.width = safeW;
    canvas.height = safeH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { ok: false, message: failureMessage };
    }

    ctx.fillStyle = '#FF0000';
    ctx.fillRect(0, 0, 1, 1);
    const topLeft = ctx.getImageData(0, 0, 1, 1).data;
    if ((topLeft[0] ?? 0) <= 200 || (topLeft[3] ?? 0) !== 255) {
      return { ok: false, message: failureMessage };
    }

    if (safeW > 1 || safeH > 1) {
      ctx.fillRect(safeW - 1, safeH - 1, 1, 1);
      const bottomRight = ctx.getImageData(safeW - 1, safeH - 1, 1, 1).data;
      if ((bottomRight[0] ?? 0) <= 200 || (bottomRight[3] ?? 0) !== 255) {
        return { ok: false, message: failureMessage };
      }
    }

    return { ok: true };
  } catch {
    return { ok: false, message: failureMessage };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
