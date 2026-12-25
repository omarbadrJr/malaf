import {
  stripJpegMetadata,
  type StrippedJpegResult,
} from '../image/jpeg-metadata.ts';
import {
  checkCanvasPixelLimit,
  formatMegapixels,
  getDeviceCanvasPixelLimit,
  probeCanvasCapability,
  type DeviceCanvasTier,
  type FileValidationResult,
} from '../shared/file-validation.ts';
import {
  isSafeExportImageUrl,
  parseDataImageUrl,
} from './markdown-utils.ts';
import type { MarkdownLocalImage } from './markdown-types.ts';

export type SupportedTranscodeMime = 'image/webp' | 'image/gif';

export type PdfImageResolution =
  | { kind: 'direct'; format: 'png' | 'jpg'; bytes: Uint8Array }
  | { kind: 'transcode'; mime: SupportedTranscodeMime; bytes: Uint8Array }
  | { kind: 'external' }
  | { kind: 'local-missing' }
  | { kind: 'unsupported' };

export class MarkdownImageLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarkdownImageLimitError';
  }
}

export function detectImageMime(
  bytes: Uint8Array
): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6) {
    const header = String.fromCharCode(
      bytes[0] ?? 0,
      bytes[1] ?? 0,
      bytes[2] ?? 0,
      bytes[3] ?? 0,
      bytes[4] ?? 0,
      bytes[5] ?? 0
    );
    if (header === 'GIF87a' || header === 'GIF89a') {
      return 'image/gif';
    }
  }
  if (bytes.length >= 12) {
    const riff = String.fromCharCode(
      bytes[0] ?? 0,
      bytes[1] ?? 0,
      bytes[2] ?? 0,
      bytes[3] ?? 0
    );
    const webp = String.fromCharCode(
      bytes[8] ?? 0,
      bytes[9] ?? 0,
      bytes[10] ?? 0,
      bytes[11] ?? 0
    );
    if (riff === 'RIFF' && webp === 'WEBP') {
      return 'image/webp';
    }
  }
  return null;
}

export function readWebpOrGifDimensions(
  bytes: Uint8Array,
  mime: SupportedTranscodeMime
): { width: number; height: number } | null {
  if (mime === 'image/gif') {
    if (bytes.length < 10) return null;
    const width = (bytes[6] ?? 0) | ((bytes[7] ?? 0) << 8);
    const height = (bytes[8] ?? 0) | ((bytes[9] ?? 0) << 8);
    if (width <= 0 || height <= 0) return null;
    return { width, height };
  }

  // WebP container: RIFF (4) + fileSize (4) + WEBP (4) + chunk FourCC (4) + chunkSize (4)
  if (bytes.length < 30) return null;
  const chunkType = String.fromCharCode(
    bytes[12] ?? 0,
    bytes[13] ?? 0,
    bytes[14] ?? 0,
    bytes[15] ?? 0
  );

  if (chunkType === 'VP8X') {
    const widthMinus1 =
      (bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16);
    const heightMinus1 =
      (bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16);
    const width = widthMinus1 + 1;
    const height = heightMinus1 + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (chunkType === 'VP8L') {
    if (bytes[20] !== 0x2f) return null;
    const bits =
      (bytes[21] ?? 0) |
      ((bytes[22] ?? 0) << 8) |
      ((bytes[23] ?? 0) << 16) |
      ((bytes[24] ?? 0) << 24);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (chunkType === 'VP8 ') {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    const width = ((bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8)) & 0x3fff;
    const height = ((bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8)) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  return null;
}

export function checkMarkdownTranscodeImageLimit(
  bytes: Uint8Array,
  mime: SupportedTranscodeMime,
  name: string,
  tier?: DeviceCanvasTier
): FileValidationResult {
  const dims = readWebpOrGifDimensions(bytes, mime);
  if (!dims) return { ok: true };

  const limit = getDeviceCanvasPixelLimit(tier);
  const check = checkCanvasPixelLimit(dims.width, dims.height, { maxPixels: limit });
  if (check.ok) return { ok: true };

  const mp = ((dims.width * dims.height) / 1_000_000).toFixed(1);
  const limitMp = formatMegapixels(limit);
  return {
    ok: false,
    message: `${name} is ${dims.width} × ${dims.height} (about ${mp} MP), which exceeds the ${limitMp} MP limit on this device. Resize it below ${limitMp} MP or use JPEG or PNG.`,
  };
}

export function prepareMarkdownJpegForPdf(bytes: Uint8Array): StrippedJpegResult | null {
  return stripJpegMetadata(bytes, { keepOrientationExif: false });
}

export function normalizeImageLookupKey(raw: string): string {
  let value = raw.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the original string when percent escapes are malformed.
  }
  const cut = value.search(/[?#]/);
  if (cut >= 0) value = value.slice(0, cut);
  value = value.replace(/\\/g, '/').replace(/\/+/g, '/');
  while (value.startsWith('./')) value = value.slice(2);
  return value.toLowerCase();
}

export function findLocalImage(
  src: string,
  localImages: ReadonlyMap<string, MarkdownLocalImage> | undefined
): MarkdownLocalImage | null {
  if (!localImages || localImages.size === 0) return null;
  const normalized = normalizeImageLookupKey(src);
  const base = normalized.split('/').pop() ?? normalized;
  for (const candidate of [src.trim(), normalized, base]) {
    const hit = localImages.get(candidate);
    if (hit) return hit;
  }
  for (const [key, value] of localImages) {
    const keyNormalized = normalizeImageLookupKey(key);
    if (keyNormalized === normalized) return value;
    const keyBase = keyNormalized.split('/').pop() ?? keyNormalized;
    if (base && keyBase === base) return value;
  }
  return null;
}

function routeMime(mime: string, bytes: Uint8Array): PdfImageResolution | null {
  if (mime === 'image/png') return { kind: 'direct', format: 'png', bytes };
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return { kind: 'direct', format: 'jpg', bytes };
  }
  if (mime === 'image/webp' || mime === 'image/gif') {
    return { kind: 'transcode', mime, bytes };
  }
  return null;
}

export function resolvePdfImageSource(
  src: string,
  localImages: ReadonlyMap<string, MarkdownLocalImage> | undefined
): PdfImageResolution {
  const raw = src.trim();
  if (!raw) return { kind: 'unsupported' };

  if (/^data:/i.test(raw)) {
    const parsed = parseDataImageUrl(raw);
    if (!parsed) return { kind: 'unsupported' };
    return routeMime(parsed.mime, parsed.bytes) ?? { kind: 'unsupported' };
  }

  if (raw.startsWith('//')) return { kind: 'external' };

  const scheme = raw.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme === 'http' || scheme === 'https') return { kind: 'external' };
  if (!isSafeExportImageUrl(raw)) return { kind: 'unsupported' };

  const local = findLocalImage(raw, localImages);
  if (!local) return { kind: 'local-missing' };

  const mime = detectImageMime(local.bytes);
  if (!mime) return { kind: 'unsupported' };
  return routeMime(mime, local.bytes) ?? { kind: 'unsupported' };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function readBlobAsBytes(blob: Blob): Promise<Uint8Array> {
  return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });
}

export async function transcodeImageBytesToPng(
  bytes: Uint8Array,
  mime: SupportedTranscodeMime,
  backgroundColor: string,
  options?: { name?: string; tier?: DeviceCanvasTier }
): Promise<Uint8Array | null> {
  const imageName = options?.name ?? 'This image';
  const preCheck = checkMarkdownTranscodeImageLimit(bytes, mime, imageName, options?.tier);
  if (!preCheck.ok) {
    throw new MarkdownImageLimitError(preCheck.message);
  }

  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }

  const blob = new Blob([new Uint8Array(bytes)], { type: mime });
  const url = URL.createObjectURL(blob);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const img = await loadImageElement(url);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (naturalW <= 0 || naturalH <= 0) return null;

    const limit = getDeviceCanvasPixelLimit(options?.tier);
    const pixelCheck = checkCanvasPixelLimit(naturalW, naturalH, { maxPixels: limit });
    if (!pixelCheck.ok) {
      const mp = ((naturalW * naturalH) / 1_000_000).toFixed(1);
      const limitMp = formatMegapixels(limit);
      throw new MarkdownImageLimitError(
        `${imageName} is ${naturalW} × ${naturalH} (about ${mp} MP), which exceeds the ${limitMp} MP limit on this device. Resize it below ${limitMp} MP or use JPEG or PNG.`
      );
    }

    const probe = probeCanvasCapability(naturalW, naturalH);
    if (!probe.ok) {
      throw new MarkdownImageLimitError(probe.message);
    }

    canvas = document.createElement('canvas');
    canvas.width = naturalW;
    canvas.height = naturalH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, naturalW, naturalH);
    ctx.drawImage(img, 0, 0, naturalW, naturalH);

    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas?.toBlob((result) => resolve(result), 'image/png');
    });
    if (!pngBlob) return null;
    return await readBlobAsBytes(pngBlob);
  } catch (error: unknown) {
    if (error instanceof MarkdownImageLimitError) {
      throw error;
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

export function bytesToPngDataUrl(bytes: Uint8Array): string {
  return `data:image/png;base64,${bytesToBase64(bytes)}`;
}
