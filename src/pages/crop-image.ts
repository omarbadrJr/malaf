import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountCropCanvas, type CropCanvasHandle } from '../components/crop-canvas.ts';
import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import {
  createFlipHorizontalIcon,
  createFlipVerticalIcon,
  createRotateLeftIcon,
  createRotateRightIcon,
} from '../components/icons.ts';
import {
  bindHistoryShortcuts,
  createBackgroundColorControl,
  createHistoryToolbar,
  createImageDropzone,
  createInlineAlert,
  createPanelActionBar,
  createQualityControl,
  createResultCard,
  createSegmentedControl,
  type ImageDropzoneHandle,
} from '../components/image-workbench.ts';
import {
  mountOperationAnimation,
  type OperationAnimationHandle,
} from '../components/operation-animation.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import {
  cropAndTransformImage,
  type CropImageInput,
  type CropImageResult,
} from '../operations/image/crop.ts';
import {
  IDENTITY_TRANSFORM,
  applyFlipHorizontal,
  applyFlipVertical,
  applyRotateClockwise,
  applyRotateCounterClockwise,
  clampCropRect,
  detectImageFormat,
  fitCropRectToAspect,
  getAspectRatioValue,
  getFormatDisplayLabel,
  getTransformedDimensions,
  transformCropRect,
  type AspectPreset,
  type CropRect,
  type ImageFormat,
  type TransformOp,
  type TransformState,
} from '../operations/image/image-math.ts';
import {
  ALLOWED_IMAGE_EXTS,
  ALLOWED_IMAGE_MIMES,
  decodeImageBitmap,
  detectBitmapTransparency,
} from '../operations/image/shared.ts';
import { HistoryStack } from '../operations/image/image-math.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import {
  IMAGE_QUALITY_POLICY,
  checkCanvasPixelLimit,
  checkSourceDecodePixelLimit,
  validateFileType,
} from '../operations/shared/file-validation.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';

interface CropWorkbenchState {
  crop: CropRect;
  transform: TransformState;
  aspectPreset: AspectPreset;
  outputFormat: ImageFormat;
  qualityPercent: number;
  backgroundColor: string;
}

const ASPECT_OPTIONS: ReadonlyArray<{ value: AspectPreset; label: string }> = [
  { value: 'free', label: 'Free' },
  { value: '1:1', label: '1:1' },
  { value: '4:3', label: '4:3' },
  { value: '16:9', label: '16:9' },
  { value: '3:2', label: '3:2' },
];

const FORMAT_OPTIONS: ReadonlyArray<{ value: ImageFormat; label: string }> = [
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/png', label: 'PNG' },
  { value: 'image/webp', label: 'WebP' },
];

function statesEqual(a: CropWorkbenchState, b: CropWorkbenchState): boolean {
  return (
    a.crop.x === b.crop.x &&
    a.crop.y === b.crop.y &&
    a.crop.width === b.crop.width &&
    a.crop.height === b.crop.height &&
    a.transform.rotation === b.transform.rotation &&
    a.transform.flipHorizontal === b.transform.flipHorizontal &&
    a.transform.flipVertical === b.transform.flipVertical &&
    a.aspectPreset === b.aspectPreset &&
    a.outputFormat === b.outputFormat &&
    a.qualityPercent === b.qualityPercent &&
    a.backgroundColor === b.backgroundColor
  );
}

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-crop-app]');
if (appRoot) {
  mountCropApp(appRoot);
}

function mountCropApp(root: HTMLElement): void {
  const controller = new OperationController<CropImageInput, CropImageResult>();

  let loadToken = 0;
  let selectedFile: File | null = null;
  let sourceBitmap: ImageBitmap | null = null;
  let sourceHasTransparency = false;
  let outputPreviewUrl: string | null = null;
  let latestResult: CropImageResult | null = null;
  let history: HistoryStack<CropWorkbenchState> | null = null;
  let draftState: CropWorkbenchState | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let cropCanvas: CropCanvasHandle | null = null;
  let dropzoneHandle: ImageDropzoneHandle | null = null;
  let unbindShortcuts: (() => void) | null = null;

  const revokeOutputUrl = (): void => {
    if (outputPreviewUrl) {
      URL.revokeObjectURL(outputPreviewUrl);
      outputPreviewUrl = null;
    }
  };

  const closeBitmap = (): void => {
    if (sourceBitmap) {
      sourceBitmap.close();
      sourceBitmap = null;
    }
  };

  const cleanupWorkbench = (): void => {
    if (cropCanvas) {
      cropCanvas.dispose();
      cropCanvas = null;
    }
    if (animHandle) {
      animHandle.dispose();
      animHandle = null;
    }
    if (unbindShortcuts) {
      unbindShortcuts();
      unbindShortcuts = null;
    }
  };

  const renderEmptyState = (errorMessage?: string): void => {
    cleanupWorkbench();
    revokeOutputUrl();
    closeBitmap();
    selectedFile = null;
    sourceHasTransparency = false;
    latestResult = null;
    history = null;
    draftState = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createImageDropzone({
      heading: 'Drop an image here',
      ctaLabel: 'Choose an image',
      formatsText: 'JPG, PNG, or WebP',
      errorMessage,
      onFile(file) {
        void acceptImageFile(file);
      },
    });
    dropzoneHandle = dropzone;
    root.appendChild(dropzone.element);
  };

  const acceptImageFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const typeCheck = validateFileType(file, ALLOWED_IMAGE_MIMES, ALLOWED_IMAGE_EXTS);
    if (!typeCheck.ok) {
      renderEmptyState(typeCheck.message);
      return;
    }

    const token = ++loadToken;
    let decoded: ImageBitmap | null = null;

    try {
      decoded = await decodeImageBitmap(file);
      if (token !== loadToken) {
        decoded.close();
        return;
      }

      const pixelCheck = checkSourceDecodePixelLimit(decoded.width, decoded.height);
      if (!pixelCheck.ok) {
        decoded.close();
        renderEmptyState(pixelCheck.message);
        return;
      }

      const hasAlpha = detectBitmapTransparency(file, decoded);
      const initialFormat = detectImageFormat(file.type, file.name);
      const initialState: CropWorkbenchState = {
        crop: { x: 0, y: 0, width: decoded.width, height: decoded.height },
        transform: { ...IDENTITY_TRANSFORM },
        aspectPreset: 'free',
        outputFormat: initialFormat,
        qualityPercent: IMAGE_QUALITY_POLICY.defaultExportQualityPercent,
        backgroundColor: '#FFFFFF',
      };

      cleanupWorkbench();
      revokeOutputUrl();
      closeBitmap();

      selectedFile = file;
      sourceBitmap = decoded;
      sourceHasTransparency = hasAlpha;
      latestResult = null;
      controller.reset();
      history = new HistoryStack(initialState);
      draftState = structuredClone(initialState);

      renderWorkbench();
    } catch (error: unknown) {
      decoded?.close();
      if (token !== loadToken) return;
      const msg =
        error instanceof Error && error.message
          ? error.message
          : "This file couldn't be read. It may be damaged or not really an image file. Try exporting it again.";
      renderEmptyState(msg);
    }
  };

  const renderWorkbench = (): void => {
    if (!selectedFile || !sourceBitmap || !history || !draftState) return;
    const file = selectedFile;
    const bitmap = sourceBitmap;
    const historyStack = history;

    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const stageHost = document.createElement('div');
    stageHost.setAttribute('data-crop-stage-host', '');

    const previewMat = document.createElement('div');
    previewMat.className =
      'flex flex-col gap-3 rounded-[10px] border border-borderSubtle bg-recessed p-4';

    const fileMetaRow = document.createElement('div');
    fileMetaRow.className = 'flex flex-wrap items-center justify-between gap-2 text-sm';

    const fileNameEl = document.createElement('span');
    fileNameEl.className = 'min-w-0 truncate font-medium text-ink';
    fileNameEl.title = file.name;
    fileNameEl.textContent = file.name;

    const fileStatsEl = document.createElement('div');
    fileStatsEl.setAttribute('data-crop-file-stats', '');
    fileStatsEl.className =
      'flex items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const dimsEl = document.createElement('span');
    dimsEl.setAttribute('data-crop-dims-readout', '');

    const sizeEl = document.createElement('span');
    sizeEl.textContent = formatFileSize(file.size);

    fileStatsEl.append(dimsEl, sizeEl);
    fileMetaRow.append(fileNameEl, fileStatsEl);

    let syncControlsFromDraft: (updateCanvas?: boolean) => void = () => {};

    const applyHistoryAction = (kind: 'undo' | 'redo' | 'revert'): void => {
      if (latestResult) return;
      const next =
        kind === 'undo'
          ? historyStack.undo()
          : kind === 'redo'
            ? historyStack.redo()
            : historyStack.revert();
      if (!next) return;
      draftState = next;
      syncControlsFromDraft();
      historyToolbar.announce(
        kind === 'undo'
          ? 'Undid last crop adjustment.'
          : kind === 'redo'
            ? 'Redid crop adjustment.'
            : 'Reverted to original image settings.'
      );
    };

    const historyToolbar = createHistoryToolbar({
      onUndo: () => applyHistoryAction('undo'),
      onRedo: () => applyHistoryAction('redo'),
      onRevert: () => applyHistoryAction('revert'),
    });

    unbindShortcuts = bindHistoryShortcuts({
      onUndo: () => applyHistoryAction('undo'),
      onRedo: () => applyHistoryAction('redo'),
    });

    const previewBody = document.createElement('div');
    previewBody.setAttribute('data-crop-preview-body', '');

    const mountInteractivePreview = (): void => {
      if (!draftState) return;
      if (cropCanvas) {
        cropCanvas.dispose();
        cropCanvas = null;
      }
      previewBody.textContent = '';

      if (latestResult && outputPreviewUrl) {
        const imgWrap = document.createElement('div');
        imgWrap.className =
          'flex min-h-[220px] max-h-[420px] items-center justify-center overflow-hidden rounded-[6px] bg-surface p-2';
        const img = document.createElement('img');
        img.setAttribute('data-crop-result-img', '');
        img.src = outputPreviewUrl;
        img.alt = `Cropped preview of ${file.name}`;
        img.className = 'max-h-[400px] max-w-full object-contain';
        imgWrap.appendChild(img);
        previewBody.appendChild(imgWrap);
        historyToolbar.element.hidden = true;
        return;
      }

      historyToolbar.element.hidden = false;
      cropCanvas = mountCropCanvas(previewBody, {
        bitmap,
        transform: draftState.transform,
        crop: draftState.crop,
        aspect: getAspectRatioValue(draftState.aspectPreset),
        onChange(nextCrop, commit) {
          if (!draftState) return;
          draftState = { ...draftState, crop: nextCrop };
          if (commit && !statesEqual(historyStack.current, draftState)) {
            historyStack.push(draftState);
          }
          syncControlsFromDraft(false);
        },
      });
    };

    previewMat.append(fileMetaRow, historyToolbar.element, previewBody);
    leftCol.append(stageHost, previewMat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-crop-panel', '');
    rightCol.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-crop-result');
      if (!draftState) return;

      const commitDraft = (next: CropWorkbenchState, announceMsg?: string): void => {
        draftState = next;
        if (!statesEqual(historyStack.current, next)) {
          historyStack.push(next);
        }
        syncControlsFromDraft(true);
        if (announceMsg) {
          historyToolbar.announce(announceMsg);
        }
      };

      // Aspect ratio chips
      const aspectFieldset = document.createElement('fieldset');
      aspectFieldset.className = 'm-0 flex flex-col gap-2 border-0 p-0';

      const aspectLegend = document.createElement('legend');
      aspectLegend.className = 'text-sm font-medium text-ink';
      aspectLegend.textContent = 'Aspect ratio';

      const chipRow = document.createElement('div');
      chipRow.className = 'flex flex-wrap gap-1.5';

      const aspectLabels: Array<{ value: AspectPreset; label: HTMLLabelElement; radio: HTMLInputElement }> = [];

      for (const opt of ASPECT_OPTIONS) {
        const label = document.createElement('label');
        label.setAttribute('data-aspect-chip', opt.value);

        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'crop-aspect';
        radio.value = opt.value;
        radio.className = 'sr-only';
        radio.addEventListener('change', () => {
          if (!radio.checked || !draftState) return;
          const bounds = getTransformedDimensions(
            bitmap.width,
            bitmap.height,
            draftState.transform.rotation
          );
          const fitted = fitCropRectToAspect(
            bounds.width,
            bounds.height,
            opt.value,
            opt.value === 'free' ? draftState.crop : undefined
          );
          commitDraft(
            {
              ...draftState,
              aspectPreset: opt.value,
              crop: fitted,
            },
            `Aspect ratio set to ${opt.label}.`
          );
        });

        label.append(radio, document.createTextNode(opt.label));
        aspectLabels.push({ value: opt.value, label, radio });
        chipRow.appendChild(label);
      }

      aspectFieldset.append(aspectLegend, chipRow);

      // Rotate & flip toolbar
      const transformSection = document.createElement('div');
      transformSection.className = 'flex flex-col gap-2';

      const transformLabel = document.createElement('span');
      transformLabel.className = 'text-sm font-medium text-ink';
      transformLabel.textContent = 'Rotate & flip';

      const transformGrid = document.createElement('div');
      transformGrid.className = 'grid grid-cols-2 gap-2';

      const opBtnClass =
        'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border border-borderStrong bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';

      const runTransformOp = (op: TransformOp, announcement: string): void => {
        if (!draftState) return;
        const oldBounds = getTransformedDimensions(
          bitmap.width,
          bitmap.height,
          draftState.transform.rotation
        );
        const nextTransform =
          op === 'cw'
            ? applyRotateClockwise(draftState.transform)
            : op === 'ccw'
              ? applyRotateCounterClockwise(draftState.transform)
              : op === 'flipH'
                ? applyFlipHorizontal(draftState.transform)
                : applyFlipVertical(draftState.transform);
        const newBounds = getTransformedDimensions(
          bitmap.width,
          bitmap.height,
          nextTransform.rotation
        );
        const nextCrop = clampCropRect(
          transformCropRect(draftState.crop, oldBounds.width, oldBounds.height, op),
          newBounds.width,
          newBounds.height,
          1
        );
        const nextAspect: AspectPreset =
          (op === 'cw' || op === 'ccw') &&
          draftState.aspectPreset !== 'free' &&
          draftState.aspectPreset !== '1:1'
            ? 'free'
            : draftState.aspectPreset;

        commitDraft(
          {
            ...draftState,
            transform: nextTransform,
            crop: nextCrop,
            aspectPreset: nextAspect,
          },
          announcement
        );
      };

      const rotateLeftBtn = document.createElement('button');
      rotateLeftBtn.type = 'button';
      rotateLeftBtn.setAttribute('data-crop-op', 'ccw');
      rotateLeftBtn.setAttribute('aria-label', 'Rotate left 90°');
      rotateLeftBtn.className = opBtnClass;
      rotateLeftBtn.append(
        createRotateLeftIcon({ size: 20, className: 'h-4 w-4 shrink-0' }),
        document.createTextNode('Left 90°')
      );
      rotateLeftBtn.addEventListener('click', () => runTransformOp('ccw', 'Rotated left 90 degrees.'));

      const rotateRightBtn = document.createElement('button');
      rotateRightBtn.type = 'button';
      rotateRightBtn.setAttribute('data-crop-op', 'cw');
      rotateRightBtn.setAttribute('aria-label', 'Rotate right 90°');
      rotateRightBtn.className = opBtnClass;
      rotateRightBtn.append(
        createRotateRightIcon({ size: 20, className: 'h-4 w-4 shrink-0' }),
        document.createTextNode('Right 90°')
      );
      rotateRightBtn.addEventListener('click', () => runTransformOp('cw', 'Rotated right 90 degrees.'));

      const flipHBtn = document.createElement('button');
      flipHBtn.type = 'button';
      flipHBtn.setAttribute('data-crop-op', 'flipH');
      flipHBtn.setAttribute('aria-label', 'Flip horizontal');
      flipHBtn.className = opBtnClass;
      flipHBtn.append(
        createFlipHorizontalIcon({ size: 20, className: 'h-4 w-4 shrink-0' }),
        document.createTextNode('Flip H')
      );
      flipHBtn.addEventListener('click', () => runTransformOp('flipH', 'Flipped horizontally.'));

      const flipVBtn = document.createElement('button');
      flipVBtn.type = 'button';
      flipVBtn.setAttribute('data-crop-op', 'flipV');
      flipVBtn.setAttribute('aria-label', 'Flip vertical');
      flipVBtn.className = opBtnClass;
      flipVBtn.append(
        createFlipVerticalIcon({ size: 20, className: 'h-4 w-4 shrink-0' }),
        document.createTextNode('Flip V')
      );
      flipVBtn.addEventListener('click', () => runTransformOp('flipV', 'Flipped vertically.'));

      transformGrid.append(rotateLeftBtn, rotateRightBtn, flipHBtn, flipVBtn);
      transformSection.append(transformLabel, transformGrid);

      // Numeric X, Y, Width, Height crop inputs
      const coordsGrid = document.createElement('div');
      coordsGrid.className = 'grid grid-cols-2 gap-2.5';

      const makeCoordField = (
        key: keyof CropRect,
        labelText: string,
        id: string
      ): HTMLInputElement => {
        const box = document.createElement('div');
        box.className = 'flex flex-col gap-1';

        const lbl = document.createElement('label');
        lbl.htmlFor = id;
        lbl.className = 'text-xs font-medium text-muted';
        lbl.textContent = labelText;

        const input = document.createElement('input');
        input.id = id;
        input.type = 'number';
        input.inputMode = 'numeric';
        input.min = key === 'x' || key === 'y' ? '0' : '1';
        input.setAttribute('data-crop-input', key);
        input.className =
          'w-full rounded-[6px] border border-borderStrong bg-ground px-2.5 py-1.5 font-mono text-[0.8125rem] tabular-nums text-ink';

        input.addEventListener('change', () => {
          if (!draftState) return;
          const bounds = getTransformedDimensions(
            bitmap.width,
            bitmap.height,
            draftState.transform.rotation
          );
          const raw = Math.round(Number(input.value));
          if (!Number.isFinite(raw)) {
            syncControlsFromDraft(true);
            return;
          }

          const ratio = getAspectRatioValue(draftState.aspectPreset);
          const nextCrop = { ...draftState.crop };

          if (key === 'x') {
            nextCrop.x = Math.max(0, Math.min(bounds.width - nextCrop.width, raw));
          } else if (key === 'y') {
            nextCrop.y = Math.max(0, Math.min(bounds.height - nextCrop.height, raw));
          } else if (key === 'width') {
            const clampedW = Math.max(1, Math.min(bounds.width - nextCrop.x, raw));
            nextCrop.width = clampedW;
            if (ratio !== null) {
              const targetH = Math.max(1, Math.round(clampedW / ratio));
              if (nextCrop.y + targetH <= bounds.height) {
                nextCrop.height = targetH;
              } else {
                nextCrop.height = bounds.height - nextCrop.y;
                nextCrop.width = Math.max(1, Math.round(nextCrop.height * ratio));
              }
            }
          } else {
            const clampedH = Math.max(1, Math.min(bounds.height - nextCrop.y, raw));
            nextCrop.height = clampedH;
            if (ratio !== null) {
              const targetW = Math.max(1, Math.round(clampedH * ratio));
              if (nextCrop.x + targetW <= bounds.width) {
                nextCrop.width = targetW;
              } else {
                nextCrop.width = bounds.width - nextCrop.x;
                nextCrop.height = Math.max(1, Math.round(nextCrop.width / ratio));
              }
            }
          }

          commitDraft({
            ...draftState,
            crop: clampCropRect(nextCrop, bounds.width, bounds.height, 1),
          });
        });

        box.append(lbl, input);
        coordsGrid.appendChild(box);
        return input;
      };

      const xInput = makeCoordField('x', 'X (px)', 'crop-x');
      const yInput = makeCoordField('y', 'Y (px)', 'crop-y');
      const wInput = makeCoordField('width', 'Width (px)', 'crop-width');
      const hInput = makeCoordField('height', 'Height (px)', 'crop-height');

      // Output format
      const formatControl = createSegmentedControl<ImageFormat>({
        legend: 'Output format',
        name: 'crop-output-format',
        options: FORMAT_OPTIONS,
        value: draftState.outputFormat,
        onChange(nextFormat) {
          if (!draftState) return;
          commitDraft({ ...draftState, outputFormat: nextFormat });
        },
      });

      const qualityControl = createQualityControl({
        id: 'crop-quality',
        value: draftState.qualityPercent,
        helpText: 'Applies to JPEG and WebP exports.',
        onChange(percent, commit) {
          if (!draftState) return;
          draftState = { ...draftState, qualityPercent: percent };
          if (commit) {
            commitDraft(draftState);
          } else {
            syncPassthroughNote();
          }
        },
      });

      const sourceFormat = detectImageFormat(file.type, file.name);
      const passthroughNote = createInlineAlert(
        'At 95% or higher with no crop or rotation, Malaf keeps original JPEG pixels and removes private metadata.',
        'info'
      );
      passthroughNote.setAttribute('data-crop-passthrough-note', '');

      const pngNote = createInlineAlert(
        'PNG export is lossless; file size may increase compared to JPEG.',
        'info'
      );

      const bgControl = createBackgroundColorControl({
        id: 'crop-bg-color',
        value: draftState.backgroundColor,
        onChange(hex, commit) {
          if (!draftState) return;
          draftState = { ...draftState, backgroundColor: hex };
          if (commit) {
            commitDraft(draftState);
          }
        },
      });

      const feedbackSlot = document.createElement('div');
      feedbackSlot.setAttribute('data-crop-feedback', '');

      // Actions
      const actions = createPanelActionBar();

      const disabledReason = document.createElement('p');
      disabledReason.id = 'crop-disabled-hint';
      disabledReason.className = 'm-0 text-xs text-error';
      disabledReason.hidden = true;

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-crop-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60';
      submitBtn.textContent = 'Crop image';

      const changeFileBtn = document.createElement('button');
      changeFileBtn.type = 'button';
      changeFileBtn.setAttribute('data-crop-change-file', '');
      changeFileBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      changeFileBtn.textContent = 'Choose a different file';
      changeFileBtn.addEventListener('click', () => renderEmptyState());

      submitBtn.addEventListener('click', () => {
        if (!draftState) return;
        const limitCheck = checkCanvasPixelLimit(draftState.crop.width, draftState.crop.height);
        if (!limitCheck.ok) return;
        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Cropping…';

        void controller
          .run(
            {
              file,
              crop: draftState.crop,
              transform: draftState.transform,
              outputFormat: draftState.outputFormat,
              quality: draftState.qualityPercent / 100,
              backgroundColor: draftState.backgroundColor,
            },
            cropAndTransformImage
          )
          .then((result) => {
            if (!result) {
              submitBtn.disabled = false;
              submitBtn.removeAttribute('aria-busy');
              submitBtn.textContent = 'Crop image';
              return;
            }
            latestResult = result;
            revokeOutputUrl();
            outputPreviewUrl = URL.createObjectURL(result.blob);
            mountInteractivePreview();
            renderResultPanel(result);
          });
      });

      actions.append(disabledReason, submitBtn);
      rightCol.append(
        aspectFieldset,
        transformSection,
        coordsGrid,
        feedbackSlot,
        formatControl.element,
        qualityControl.element,
        passthroughNote,
        pngNote,
        bgControl.element,
        actions,
        changeFileBtn
      );

      const syncPassthroughNote = (): void => {
        if (!draftState) return;
        const current = draftState;
        const bounds = getTransformedDimensions(
          bitmap.width,
          bitmap.height,
          current.transform.rotation
        );
        const isIdentityCrop =
          current.transform.rotation === 0 &&
          !current.transform.flipHorizontal &&
          !current.transform.flipVertical &&
          current.crop.x === 0 &&
          current.crop.y === 0 &&
          current.crop.width === bounds.width &&
          current.crop.height === bounds.height;
        passthroughNote.hidden = !(
          sourceFormat === 'image/jpeg' &&
          current.outputFormat === 'image/jpeg' &&
          isIdentityCrop &&
          current.qualityPercent >= IMAGE_QUALITY_POLICY.defaultExportQualityPercent
        );
      };

      syncControlsFromDraft = (updateCanvas = true): void => {
        if (!draftState) return;
        const current = draftState;

        dimsEl.textContent = `${current.crop.width} × ${current.crop.height}`;
        historyToolbar.update({
          canUndo: historyStack.canUndo,
          canRedo: historyStack.canRedo,
          canRevert: historyStack.canRevert,
        });

        for (const item of aspectLabels) {
          const active = item.value === current.aspectPreset;
          item.radio.checked = active;
          item.label.className = active
            ? 'focus-ring-label inline-flex min-h-[36px] cursor-pointer items-center rounded-full border border-solid border-brand bg-brand px-3 text-xs font-semibold text-brandInk'
            : 'focus-ring-label inline-flex min-h-[36px] cursor-pointer items-center rounded-full border border-solid border-borderStrong bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-recessed';
        }

        xInput.value = String(current.crop.x);
        yInput.value = String(current.crop.y);
        wInput.value = String(current.crop.width);
        hInput.value = String(current.crop.height);

        formatControl.setValue(current.outputFormat);
        qualityControl.setValue(current.qualityPercent);
        bgControl.setValue(current.backgroundColor);

        const isPng = current.outputFormat === 'image/png';
        qualityControl.element.hidden = isPng;
        pngNote.hidden = !isPng;
        bgControl.element.hidden = !(
          current.outputFormat === 'image/jpeg' && sourceHasTransparency
        );
        syncPassthroughNote();

        feedbackSlot.textContent = '';
        const cropLimitCheck = checkCanvasPixelLimit(current.crop.width, current.crop.height);
        if (!cropLimitCheck.ok) {
          feedbackSlot.appendChild(createInlineAlert(cropLimitCheck.message, 'error'));
          submitBtn.disabled = true;
          disabledReason.textContent = 'Crop area exceeds browser memory limit.';
          disabledReason.hidden = false;
          submitBtn.setAttribute('aria-describedby', disabledReason.id);
        } else {
          submitBtn.disabled = false;
          disabledReason.textContent = '';
          disabledReason.hidden = true;
          submitBtn.removeAttribute('aria-describedby');
        }

        if (updateCanvas && cropCanvas) {
          cropCanvas.update(
            bitmap,
            current.transform,
            current.crop,
            getAspectRatioValue(current.aspectPreset)
          );
        }
      };

      syncControlsFromDraft(false);
    };

    const renderResultPanel = (result: CropImageResult): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-crop-result', '');

      const outputFile = new File([result.blob], result.filename, {
        type: result.mimeType,
        lastModified: Date.now(),
      });
      const extLabel = getFormatDisplayLabel(result.mimeType);
      const isSmaller = result.outputBytes < result.originalBytes;
      const deltaText = isSmaller
        ? `−${result.savingsPercent}%`
        : result.mimeType === 'image/png'
          ? 'PNG export is lossless; file size may increase compared to JPEG.'
          : 'The output is larger than the original. Try a lower quality.';

      dimsEl.textContent = `${result.width} × ${result.height}`;

      rightCol.appendChild(
        createResultCard({
          title: 'Cropped',
          dimensionsText: `${result.originalWidth} × ${result.originalHeight} → ${result.width} × ${result.height}`,
          sizeComparison: `${formatFileSize(result.originalBytes)} → ${formatFileSize(result.outputBytes)}`,
          deltaText,
          deltaTone: isSmaller ? 'success' : 'muted',
          downloadLabel: `Download ${extLabel}`,
          outputFile,
          currentToolId: 'crop-image',
          onDownload: () => triggerBlobDownload(result.blob, result.filename),
          onEditAgain: () => {
            revokeOutputUrl();
            latestResult = null;
            controller.reset();
            renderSettingsPanel();
            mountInteractivePreview();
          },
          onStartOver: () => renderEmptyState(),
        })
      );
    };

    mountInteractivePreview();
    if (latestResult) {
      renderResultPanel(latestResult);
    } else {
      renderSettingsPanel();
    }

    grid.append(leftCol, rightCol);
    root.appendChild(grid);

    animHandle = mountOperationAnimation(stageHost, {
      controller,
      force2D: true,
      hideWhenIdle: true,
    });
  };

  const cleanupGlobalDrop = mountGlobalFileDrop({
    label: 'Drop image anywhere to crop',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Crop Image', 'image');
      if (picked) {
        void acceptImageFile(picked);
      }
    },
  });

  renderEmptyState();

  void consumeFileFromHandoff().then((handoffFile) => {
    if (handoffFile) {
      void acceptImageFile(handoffFile);
    }
  });

  window.addEventListener(
    'pagehide',
    () => {
      cleanupGlobalDrop();
      cleanupWorkbench();
      revokeOutputUrl();
      closeBitmap();
    },
    { once: true }
  );
}
