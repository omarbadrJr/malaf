import { degrees } from 'pdf-lib';
import { isJpegBytes, stripJpegMetadata } from '../image/jpeg-metadata.ts';
import {
  ALLOWED_IMAGE_EXTS,
  ALLOWED_IMAGE_MIMES,
  assertNotAborted,
  canvasToVerifiedBlob,
  decodeImageBitmap,
  detectBitmapTransparency,
} from '../image/shared.ts';
import {
  IMAGE_QUALITY_POLICY,
  checkCanvasPixelLimit,
  probeCanvasCapability,
  validateFileType,
} from '../shared/file-validation.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import { createEmptyPdfDocument, savePdfLibDocumentToBlob } from './pdf-lib-client.ts';
import {
  buildPdfOutputFilename,
  computeImagePlacementOnPage,
  computeOrientedPdfImageDrawOptions,
  type ImageToPdfPagePreset,
} from './pdf-math.ts';

export interface ImagesToPdfInput {
  files: readonly File[];
  pageSize: ImageToPdfPagePreset;
  marginPt: number;
}

export interface ImagesToPdfResult {
  blob: Blob;
  filename: string;
  pageCount: number;
  totalInputBytes: number;
  outputBytes: number;
}

export async function imagesToPdf(
  input: ImagesToPdfInput,
  ctx: OperationContext
): Promise<ImagesToPdfResult> {
  assertNotAborted(ctx.signal);

  if (input.files.length < 1) {
    throw new Error('Choose at least 1 image to create a PDF.');
  }

  for (const file of input.files) {
    const typeCheck = validateFileType(file, ALLOWED_IMAGE_MIMES, ALLOWED_IMAGE_EXTS);
    if (!typeCheck.ok) {
      throw new Error(typeCheck.message);
    }
  }

  const outDoc = await createEmptyPdfDocument();
  let totalInputBytes = 0;

  for (let i = 0; i < input.files.length; i += 1) {
    assertNotAborted(ctx.signal);
    const file = input.files[i];
    if (!file) continue;

    ctx.reportProgress({
      ratio: i / input.files.length,
      label: `Adding image ${i + 1} of ${input.files.length}…`,
    });

    totalInputBytes += file.size;

    const rawBytes = new Uint8Array(await file.arrayBuffer());
    assertNotAborted(ctx.signal);

    // Direct JPEG passthrough with metadata stripped (no canvas re-encoding).
    if (isJpegBytes(rawBytes)) {
      const stripped = stripJpegMetadata(rawBytes, { keepOrientationExif: false });
      if (stripped) {
        try {
          const embedded = await outDoc.embedJpg(stripped.bytes);
          const placement = computeImagePlacementOnPage(
            stripped.uprightWidth,
            stripped.uprightHeight,
            input.pageSize,
            input.marginPt
          );
          const page = outDoc.addPage([placement.pageWidth, placement.pageHeight]);
          const draw = computeOrientedPdfImageDrawOptions(placement, stripped.orientation);
          page.drawImage(embedded, {
            x: draw.x,
            y: draw.y,
            width: draw.width,
            height: draw.height,
            rotate: degrees(draw.rotateDegrees),
          });
          ctx.reportProgress({
            ratio: (i + 1) / input.files.length,
            label: `Adding image ${i + 1} of ${input.files.length}…`,
          });
          continue;
        } catch {
          // Fall back to canvas path only when pdf-lib cannot parse the JPEG stream.
        }
      }
    }

    let bitmap: ImageBitmap | null = null;
    const canvas = document.createElement('canvas');

    try {
      bitmap = await decodeImageBitmap(file);
      assertNotAborted(ctx.signal);

      const width = bitmap.width;
      const height = bitmap.height;
      const pixelCheck = checkCanvasPixelLimit(width, height);
      if (!pixelCheck.ok) {
        throw new Error(pixelCheck.message);
      }

      const probe = probeCanvasCapability(width, height);
      if (!probe.ok) {
        throw new Error(probe.message);
      }

      const hasAlpha = detectBitmapTransparency(file, bitmap);
      const isPngSource =
        file.type.toLowerCase() === 'image/png' || file.name.toLowerCase().endsWith('.png');
      const embedAsPng = hasAlpha || isPngSource;

      canvas.width = width;
      canvas.height = height;
      const context2d = canvas.getContext('2d');
      if (!context2d) {
        throw new Error('Could not initialize image canvas in this browser.');
      }

      if (!embedAsPng) {
        context2d.fillStyle = '#FFFFFF';
        context2d.fillRect(0, 0, width, height);
      }
      context2d.drawImage(bitmap, 0, 0, width, height);
      assertNotAborted(ctx.signal);

      const encodedBlob = await canvasToVerifiedBlob(
        canvas,
        embedAsPng ? 'image/png' : 'image/jpeg',
        IMAGE_QUALITY_POLICY.defaultExportQuality
      );
      const encodedBytes = new Uint8Array(await encodedBlob.arrayBuffer());
      assertNotAborted(ctx.signal);

      const embedded = embedAsPng
        ? await outDoc.embedPng(encodedBytes)
        : await outDoc.embedJpg(encodedBytes);

      const placement = computeImagePlacementOnPage(
        width,
        height,
        input.pageSize,
        input.marginPt
      );
      const page = outDoc.addPage([placement.pageWidth, placement.pageHeight]);
      page.drawImage(embedded, {
        x: placement.drawX,
        y: placement.drawY,
        width: placement.drawWidth,
        height: placement.drawHeight,
      });
    } finally {
      if (bitmap) {
        bitmap.close();
      }
      canvas.width = 0;
      canvas.height = 0;
    }

    ctx.reportProgress({
      ratio: (i + 1) / input.files.length,
      label: `Adding image ${i + 1} of ${input.files.length}…`,
    });
  }

  assertNotAborted(ctx.signal);
  const blob = await savePdfLibDocumentToBlob(outDoc);
  const firstFile = input.files[0];
  const filename =
    input.files.length === 1
      ? buildPdfOutputFilename(firstFile?.name ?? 'images', '', 'pdf')
      : buildPdfOutputFilename(firstFile?.name ?? 'images', 'combined', 'pdf');

  return {
    blob,
    filename,
    pageCount: input.files.length,
    totalInputBytes,
    outputBytes: blob.size,
  };
}
