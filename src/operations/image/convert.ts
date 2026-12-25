import {
  IMAGE_QUALITY_POLICY,
  checkCanvasPixelLimit,
  probeCanvasCapability,
  validateFileType,
} from '../shared/file-validation.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import {
  buildImageOutputFilename,
  calculateSavingsPercent,
  type ImageFormat,
} from './image-math.ts';
import { isJpegBytes, stripJpegMetadata } from './jpeg-metadata.ts';
import {
  ALLOWED_IMAGE_EXTS,
  ALLOWED_IMAGE_MIMES,
  assertNotAborted,
  canvasToVerifiedBlob,
  decodeImageBitmap,
} from './shared.ts';

export interface ConvertImageInput {
  file: File;
  format: ImageFormat;
  quality: number;
  backgroundColor?: string;
}

export interface ConvertImageResult {
  blob: Blob;
  mimeType: ImageFormat;
  filename: string;
  originalBytes: number;
  outputBytes: number;
  width: number;
  height: number;
  savingsPercent: number;
}

export async function convertImage(
  input: ConvertImageInput,
  ctx: OperationContext
): Promise<ConvertImageResult> {
  assertNotAborted(ctx.signal);

  const typeCheck = validateFileType(input.file, ALLOWED_IMAGE_MIMES, ALLOWED_IMAGE_EXTS);
  if (!typeCheck.ok) {
    throw new Error(typeCheck.message);
  }

  ctx.reportProgress({
    ratio: null,
    label: 'Converting…',
  });

  const bgColor = input.backgroundColor?.trim() || '#FFFFFF';

  // Preserve original JPEG pixels with private metadata stripped when quality is untouched.
  if (
    input.format === 'image/jpeg' &&
    input.quality >= IMAGE_QUALITY_POLICY.defaultExportQuality
  ) {
    const rawBytes = new Uint8Array(await input.file.arrayBuffer());
    assertNotAborted(ctx.signal);
    if (isJpegBytes(rawBytes)) {
      const stripped = stripJpegMetadata(rawBytes, { keepOrientationExif: true });
      if (stripped) {
        const blob = new Blob([new Uint8Array(stripped.bytes)], { type: 'image/jpeg' });
        const originalBytes = input.file.size;
        const outputBytes = blob.size;
        return {
          blob,
          mimeType: 'image/jpeg',
          filename: buildImageOutputFilename(input.file.name, 'converted', 'image/jpeg'),
          originalBytes,
          outputBytes,
          width: stripped.uprightWidth,
          height: stripped.uprightHeight,
          savingsPercent: calculateSavingsPercent(originalBytes, outputBytes),
        };
      }
    }
  }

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
    const outputBytes = blob.size;

    return {
      blob,
      mimeType: input.format,
      filename: buildImageOutputFilename(input.file.name, 'converted', input.format),
      originalBytes,
      outputBytes,
      width,
      height,
      savingsPercent: calculateSavingsPercent(originalBytes, outputBytes),
    };
  } finally {
    if (bitmap) {
      bitmap.close();
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}
