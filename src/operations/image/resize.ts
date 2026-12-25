import {
  IMAGE_QUALITY_POLICY,
  checkCanvasPixelLimit,
  checkSourceDecodePixelLimit,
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

export interface ResizeImageInput {
  file: File;
  targetWidth: number;
  targetHeight: number;
  outputFormat: ImageFormat;
  quality: number;
  backgroundColor?: string;
}

export interface ResizeImageResult {
  blob: Blob;
  mimeType: ImageFormat;
  filename: string;
  originalBytes: number;
  outputBytes: number;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  savingsPercent: number;
}

export async function resizeImage(
  input: ResizeImageInput,
  ctx: OperationContext
): Promise<ResizeImageResult> {
  assertNotAborted(ctx.signal);

  const typeCheck = validateFileType(input.file, ALLOWED_IMAGE_MIMES, ALLOWED_IMAGE_EXTS);
  if (!typeCheck.ok) {
    throw new Error(typeCheck.message);
  }

  const targetWidth = Math.round(input.targetWidth);
  const targetHeight = Math.round(input.targetHeight);
  const targetPixelCheck = checkCanvasPixelLimit(targetWidth, targetHeight);
  if (!targetPixelCheck.ok) {
    throw new Error(targetPixelCheck.message);
  }

  ctx.reportProgress({
    ratio: null,
    label: 'Resizing…',
  });

  const bgColor = input.backgroundColor?.trim() || '#FFFFFF';

  let bitmap: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');

  try {
    bitmap = await decodeImageBitmap(input.file);
    assertNotAborted(ctx.signal);

    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;
    const srcPixelCheck = checkSourceDecodePixelLimit(originalWidth, originalHeight);
    if (!srcPixelCheck.ok) {
      throw new Error(srcPixelCheck.message);
    }

    if (
      targetWidth === originalWidth &&
      targetHeight === originalHeight &&
      input.outputFormat === 'image/jpeg' &&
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
            filename: buildImageOutputFilename(
              input.file.name,
              `${targetWidth}x${targetHeight}`,
              'image/jpeg'
            ),
            originalBytes,
            outputBytes,
            originalWidth,
            originalHeight,
            width: targetWidth,
            height: targetHeight,
            savingsPercent: calculateSavingsPercent(originalBytes, outputBytes),
          };
        }
      }
    }

    const probe = probeCanvasCapability(targetWidth, targetHeight);
    if (!probe.ok) {
      throw new Error(probe.message);
    }

    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const context2d = canvas.getContext('2d');
    if (!context2d) {
      throw new Error('Could not initialize image canvas in this browser.');
    }

    context2d.imageSmoothingEnabled = true;
    context2d.imageSmoothingQuality = 'high';

    if (input.outputFormat === 'image/jpeg') {
      context2d.fillStyle = bgColor;
      context2d.fillRect(0, 0, targetWidth, targetHeight);
    }

    context2d.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    assertNotAborted(ctx.signal);

    const blob = await canvasToVerifiedBlob(canvas, input.outputFormat, input.quality);
    assertNotAborted(ctx.signal);

    const originalBytes = input.file.size;
    const outputBytes = blob.size;

    return {
      blob,
      mimeType: input.outputFormat,
      filename: buildImageOutputFilename(
        input.file.name,
        `${targetWidth}x${targetHeight}`,
        input.outputFormat
      ),
      originalBytes,
      outputBytes,
      originalWidth,
      originalHeight,
      width: targetWidth,
      height: targetHeight,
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
