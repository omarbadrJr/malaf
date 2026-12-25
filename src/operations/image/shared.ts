import { clampImageQuality } from '../shared/file-validation.ts';
import {
  getFormatDisplayLabel,
  getTransformedDimensions,
  type ImageFormat,
  type TransformState,
} from './image-math.ts';

export const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ALLOWED_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'] as const;

export function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new DOMException('Operation cancelled.', 'AbortError');
  }
}

export async function decodeImageBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    try {
      return await createImageBitmap(file);
    } catch {
      throw new Error(
        "This file couldn't be read. It may be damaged or not really an image file. Try exporting it again."
      );
    }
  }
}

export function detectBitmapTransparency(file: File, bitmap: ImageBitmap): boolean {
  const mime = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  if (mime === 'image/jpeg' || name.endsWith('.jpg') || name.endsWith('.jpeg')) {
    return false;
  }

  const maxEdge = 1024;
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height, 1));
  const probeW = Math.max(1, Math.round(bitmap.width * scale));
  const probeH = Math.max(1, Math.round(bitmap.height * scale));

  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = probeW;
  probeCanvas.height = probeH;

  try {
    const ctx = probeCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(bitmap, 0, 0, probeW, probeH);
    const { data } = ctx.getImageData(0, 0, probeW, probeH);
    for (let i = 3; i < data.length; i += 4) {
      if ((data[i] ?? 255) < 255) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    probeCanvas.width = 0;
    probeCanvas.height = 0;
  }
}

export function drawTransformedImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  transform: TransformState,
  offsetX = 0,
  offsetY = 0,
  destScale = 1
): void {
  const { width: transformedW, height: transformedH } = getTransformedDimensions(
    srcW,
    srcH,
    transform.rotation
  );

  ctx.save();
  ctx.scale(destScale, destScale);
  ctx.translate(-offsetX + transformedW / 2, -offsetY + transformedH / 2);
  ctx.scale(transform.flipHorizontal ? -1 : 1, transform.flipVertical ? -1 : 1);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.drawImage(source, -srcW / 2, -srcH / 2, srcW, srcH);
  ctx.restore();
}

export function canvasToVerifiedBlob(
  canvas: HTMLCanvasElement,
  mimeType: ImageFormat,
  quality?: number
): Promise<Blob> {
  const clampedQuality =
    mimeType === 'image/png' ? undefined : clampImageQuality(quality);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Your browser could not encode this image. Try a different format.'));
          return;
        }
        if (blob.type !== mimeType) {
          const requestedLabel = getFormatDisplayLabel(mimeType);
          reject(
            new Error(
              `This browser does not support exporting ${requestedLabel} here. Choose JPEG or PNG, or try another browser.`
            )
          );
          return;
        }
        resolve(blob);
      },
      mimeType,
      clampedQuality
    );
  });
}
