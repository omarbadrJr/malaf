import {
  checkCanvasPixelLimit,
  probeCanvasCapability,
  validateFileType,
} from '../shared/file-validation.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import { buildImageOutputFilename, calculateSavingsPercent } from './image-math.ts';
import {
  ALLOWED_IMAGE_EXTS,
  ALLOWED_IMAGE_MIMES,
  assertNotAborted,
  canvasToVerifiedBlob,
  decodeImageBitmap,
} from './shared.ts';

export type CompressImageFormat = 'image/jpeg' | 'image/webp';

export interface CompressImageInput {
  file: File;
  format: CompressImageFormat;
  quality: number;
  backgroundColor?: string;
}

export interface CompressImageResult {
  blob: Blob;
  mimeType: CompressImageFormat;
  filename: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  savingsPercent: number;
}

export async function compressImage(
  input: CompressImageInput,
  ctx: OperationContext
): Promise<CompressImageResult> {
  assertNotAborted(ctx.signal);

  const typeCheck = validateFileType(input.file, ALLOWED_IMAGE_MIMES, ALLOWED_IMAGE_EXTS);
  if (!typeCheck.ok) {
    throw new Error(typeCheck.message);
  }

  ctx.reportProgress({
    ratio: null,
    label: 'Compressing…',
  });

  const bgColor = input.backgroundColor?.trim() || '#FFFFFF';

  let bitmap: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');

  try {
    bitmap = await decodeImageBitmap(input.file);
    assertNotAborted(ctx.signal);

    const { width, height } = bitmap;
    const pixelCheck = checkCanvasPixelLimit(width, height);
    if (!pixelCheck.ok) {
      throw new Error(pixelCheck.message);
    }

    const probe = probeCanvasCapability(width, height);
    if (!probe.ok) {
      throw new Error(probe.message);
    }

    canvas.width = width;
    canvas.height = height;

    const context2d = canvas.getContext('2d');
    if (!context2d) {
      throw new Error('Could not initialize image canvas in this browser.');
    }

    if (input.format === 'image/jpeg') {
      context2d.fillStyle = bgColor;
      context2d.fillRect(0, 0, width, height);
    }

    context2d.drawImage(bitmap, 0, 0, width, height);
    assertNotAborted(ctx.signal);

    const blob = await canvasToVerifiedBlob(canvas, input.format, input.quality);
    assertNotAborted(ctx.signal);

    const originalBytes = input.file.size;
    const compressedBytes = blob.size;

    return {
      blob,
      mimeType: input.format,
      filename: buildImageOutputFilename(input.file.name, 'compressed', input.format),
      originalBytes,
      compressedBytes,
      width,
      height,
      savingsPercent: calculateSavingsPercent(originalBytes, compressedBytes),
    };
  } finally {
    if (bitmap) {
      bitmap.close();
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}
