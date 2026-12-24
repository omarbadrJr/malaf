import {
  adjustCropRectByHandle,
  getTransformedDimensions,
  type CropHandle,
  type CropRect,
  type TransformState,
} from '../operations/image/image-math.ts';
import { drawTransformedImage } from '../operations/image/shared.ts';

export interface CropCanvasOptions {
  bitmap: ImageBitmap;
  transform: TransformState;
  crop: CropRect;
  aspect: number | null;
  onChange: (nextCrop: CropRect, commit: boolean) => void;
}

export interface CropCanvasHandle {
  update: (
    bitmap: ImageBitmap,
    transform: TransformState,
    crop: CropRect,
    aspect: number | null
  ) => void;
  dispose: () => void;
}

const HANDLE_DEFINITIONS: ReadonlyArray<{
  handle: CropHandle;
  label: string;
  positionClasses: string;
  cursorClass: string;
}> = [
  {
    handle: 'nw',
    label: 'Resize top-left crop corner',
    positionClasses: 'left-0 top-0',
    cursorClass: 'cursor-nwse-resize',
  },
  {
    handle: 'n',
    label: 'Resize top crop edge',
    positionClasses: 'left-1/2 top-0',
    cursorClass: 'cursor-ns-resize',
  },
  {
    handle: 'ne',
    label: 'Resize top-right crop corner',
    positionClasses: 'left-full top-0',
    cursorClass: 'cursor-nesw-resize',
  },
  {
    handle: 'e',
    label: 'Resize right crop edge',
    positionClasses: 'left-full top-1/2',
    cursorClass: 'cursor-ew-resize',
  },
  {
    handle: 'se',
    label: 'Resize bottom-right crop corner',
    positionClasses: 'left-full top-full',
    cursorClass: 'cursor-nwse-resize',
  },
  {
    handle: 's',
    label: 'Resize bottom crop edge',
    positionClasses: 'left-1/2 top-full',
    cursorClass: 'cursor-ns-resize',
  },
  {
    handle: 'sw',
    label: 'Resize bottom-left crop corner',
    positionClasses: 'left-0 top-full',
    cursorClass: 'cursor-nesw-resize',
  },
  {
    handle: 'w',
    label: 'Resize left crop edge',
    positionClasses: 'left-0 top-1/2',
    cursorClass: 'cursor-ew-resize',
  },
];

export function mountCropCanvas(
  container: HTMLElement,
  options: CropCanvasOptions
): CropCanvasHandle {
  let currentBitmap = options.bitmap;
  let currentTransform = options.transform;
  let currentCrop = options.crop;
  let currentAspect = options.aspect;
  let displayScale = 1;
  let disposed = false;

  const viewport = document.createElement('div');
  viewport.className = 'flex min-h-[260px] w-full items-center justify-center overflow-hidden rounded-[6px] bg-surface p-4';

  const stage = document.createElement('div');
  stage.setAttribute('data-crop-stage', '');
  stage.className = 'relative shrink-0 select-none overflow-visible';

  const canvas = document.createElement('canvas');
  canvas.setAttribute('data-crop-canvas', '');
  canvas.className = 'block rounded-[4px]';

  const cropBox = document.createElement('div');
  cropBox.setAttribute('data-crop-box', '');
  cropBox.setAttribute('role', 'group');
  cropBox.setAttribute(
    'aria-label',
    'Crop area. Use arrow keys to move, hold Shift for larger steps.'
  );
  cropBox.tabIndex = 0;
  cropBox.className =
    'crop-frame absolute cursor-move border-2 border-solid border-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2';
  cropBox.style.touchAction = 'none';

  const liveRegion = document.createElement('span');
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('role', 'status');

  const announceCrop = (rect: CropRect): void => {
    liveRegion.textContent = `Crop area ${rect.width} by ${rect.height} pixels at x ${rect.x}, y ${rect.y}.`;
  };

  interface ActiveDrag {
    handle: CropHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
    pointerId: number;
    targetEl: HTMLElement;
  }

  let activeDrag: ActiveDrag | null = null;

  const getBounds = (): { width: number; height: number } =>
    getTransformedDimensions(
      currentBitmap.width,
      currentBitmap.height,
      currentTransform.rotation
    );

  const syncOverlayPosition = (): void => {
    const bounds = getBounds();
    cropBox.style.left = `${(currentCrop.x / bounds.width) * 100}%`;
    cropBox.style.top = `${(currentCrop.y / bounds.height) * 100}%`;
    cropBox.style.width = `${(currentCrop.width / bounds.width) * 100}%`;
    cropBox.style.height = `${(currentCrop.height / bounds.height) * 100}%`;
  };

  const render = (): void => {
    if (disposed) return;

    const bounds = getBounds();
    const availW = Math.max(200, viewport.clientWidth > 32 ? viewport.clientWidth - 32 : 560);
    const maxH = 400;
    const scale = Math.min(availW / bounds.width, maxH / bounds.height, 4);
    displayScale = scale;

    const displayW = Math.max(80, Math.round(bounds.width * scale));
    const displayH = Math.max(80, Math.round(bounds.height * scale));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    stage.style.width = `${displayW}px`;
    stage.style.height = `${displayH}px`;

    const targetCanvasW = Math.max(1, Math.round(displayW * dpr));
    const targetCanvasH = Math.max(1, Math.round(displayH * dpr));
    if (canvas.width !== targetCanvasW || canvas.height !== targetCanvasH) {
      canvas.width = targetCanvasW;
      canvas.height = targetCanvasH;
    }
    canvas.style.width = `${displayW}px`;
    canvas.style.height = `${displayH}px`;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, targetCanvasW, targetCanvasH);
      drawTransformedImage(
        ctx,
        currentBitmap,
        currentBitmap.width,
        currentBitmap.height,
        currentTransform,
        0,
        0,
        targetCanvasW / bounds.width
      );

      // Scrim outside crop region
      const sx = (currentCrop.x / bounds.width) * targetCanvasW;
      const sy = (currentCrop.y / bounds.height) * targetCanvasH;
      const sw = (currentCrop.width / bounds.width) * targetCanvasW;
      const sh = (currentCrop.height / bounds.height) * targetCanvasH;

      ctx.fillStyle = 'rgba(20, 19, 17, 0.58)';
      // Top band
      if (sy > 0) {
        ctx.fillRect(0, 0, targetCanvasW, sy);
      }
      // Bottom band
      if (sy + sh < targetCanvasH) {
        ctx.fillRect(0, sy + sh, targetCanvasW, targetCanvasH - (sy + sh));
      }
      // Left band
      if (sx > 0) {
        ctx.fillRect(0, sy, sx, sh);
      }
      // Right band
      if (sx + sw < targetCanvasW) {
        ctx.fillRect(sx + sw, sy, targetCanvasW - (sx + sw), sh);
      }

      // Subtle rule-of-thirds guides inside crop region
      if (sw > 24 && sh > 24) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = Math.max(1, dpr * 0.75);
        ctx.beginPath();
        ctx.moveTo(sx + sw / 3, sy);
        ctx.lineTo(sx + sw / 3, sy + sh);
        ctx.moveTo(sx + (sw * 2) / 3, sy);
        ctx.lineTo(sx + (sw * 2) / 3, sy + sh);
        ctx.moveTo(sx, sy + sh / 3);
        ctx.lineTo(sx + sw, sy + sh / 3);
        ctx.moveTo(sx, sy + (sh * 2) / 3);
        ctx.lineTo(sx + sw, sy + (sh * 2) / 3);
        ctx.stroke();
        ctx.restore();
      }
    }

    syncOverlayPosition();
  };

  const startDrag = (handle: CropHandle, targetEl: HTMLElement, event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    targetEl.setPointerCapture(event.pointerId);
    activeDrag = {
      handle,
      startX: event.clientX,
      startY: event.clientY,
      startCrop: { ...currentCrop },
      pointerId: event.pointerId,
      targetEl,
    };
  };

  const handlePointerMove = (event: PointerEvent): void => {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
    const dx = (event.clientX - activeDrag.startX) / Math.max(0.05, displayScale);
    const dy = (event.clientY - activeDrag.startY) / Math.max(0.05, displayScale);
    const bounds = getBounds();
    const next = adjustCropRectByHandle(
      activeDrag.startCrop,
      activeDrag.handle,
      dx,
      dy,
      bounds.width,
      bounds.height,
      currentAspect
    );
    currentCrop = next;
    render();
    options.onChange(next, false);
  };

  const endDrag = (event: PointerEvent): void => {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
    const drag = activeDrag;
    activeDrag = null;
    if (drag.targetEl.hasPointerCapture(event.pointerId)) {
      drag.targetEl.releasePointerCapture(event.pointerId);
    }
    const dx = (event.clientX - drag.startX) / Math.max(0.05, displayScale);
    const dy = (event.clientY - drag.startY) / Math.max(0.05, displayScale);
    const bounds = getBounds();
    const next = adjustCropRectByHandle(
      drag.startCrop,
      drag.handle,
      dx,
      dy,
      bounds.width,
      bounds.height,
      currentAspect
    );
    currentCrop = next;
    render();
    options.onChange(next, true);
    announceCrop(next);
  };

  const attachDragListeners = (el: HTMLElement, handle: CropHandle): void => {
    el.addEventListener('pointerdown', (event) => startDrag(handle, el, event));
    el.addEventListener('pointermove', handlePointerMove);
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
  };

  const handleArrowKey = (handle: CropHandle, event: KeyboardEvent): void => {
    const step = event.shiftKey ? 10 : 1;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else return;

    event.preventDefault();
    event.stopPropagation();

    const bounds = getBounds();
    const next = adjustCropRectByHandle(
      currentCrop,
      handle,
      dx,
      dy,
      bounds.width,
      bounds.height,
      currentAspect
    );
    currentCrop = next;
    render();
    options.onChange(next, true);
    announceCrop(next);
  };

  attachDragListeners(cropBox, 'move');
  cropBox.addEventListener('keydown', (event) => {
    if (event.target !== cropBox) return;
    handleArrowKey('move', event);
  });

  for (const def of HANDLE_DEFINITIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-crop-handle', def.handle);
    btn.setAttribute('aria-label', def.label);
    btn.className = `absolute ${def.positionClasses} -translate-x-1/2 -translate-y-1/2 flex h-7 w-7 ${def.cursorClass} items-center justify-center rounded-full border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand`;
    btn.style.touchAction = 'none';

    const dot = document.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    dot.className = 'crop-handle-dot block h-3.5 w-3.5 rounded-full';
    btn.appendChild(dot);

    attachDragListeners(btn, def.handle);
    btn.addEventListener('keydown', (event) => handleArrowKey(def.handle, event));
    cropBox.appendChild(btn);
  }

  stage.append(canvas, cropBox);
  viewport.append(stage, liveRegion);
  container.appendChild(viewport);

  const resizeObserver = new ResizeObserver(() => {
    render();
  });
  resizeObserver.observe(viewport);

  render();

  return {
    update(bitmap, transform, crop, aspect): void {
      currentBitmap = bitmap;
      currentTransform = transform;
      currentCrop = crop;
      currentAspect = aspect;
      render();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      resizeObserver.disconnect();
      canvas.width = 0;
      canvas.height = 0;
      viewport.remove();
    },
  };
}
