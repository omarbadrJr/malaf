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

const MAX_RASTER_EDGE = 2200;
const MAX_RASTER_PIXELS = 6_000_000;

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
  backgroundColor: string
): Promise<Uint8Array | null> {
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

    const scale = Math.min(
      1,
      MAX_RASTER_EDGE / Math.max(naturalW, naturalH),
      Math.sqrt(MAX_RASTER_PIXELS / (naturalW * naturalH))
    );
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas?.toBlob((result) => resolve(result), 'image/png');
    });
    if (!pngBlob) return null;
    return await readBlobAsBytes(pngBlob);
  } catch {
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
