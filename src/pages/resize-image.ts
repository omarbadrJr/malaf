import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import { createLockIcon, createUnlockIcon } from '../components/icons.ts';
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
  HistoryStack,
  calculateResizeDimensions,
  computeRelativePreviewLayout,
  detectImageFormat,
  getFormatDisplayLabel,
  type ImageFormat,
} from '../operations/image/image-math.ts';
import {
  resizeImage,
  type ResizeImageInput,
  type ResizeImageResult,
} from '../operations/image/resize.ts';
import {
  ALLOWED_IMAGE_EXTS,
  ALLOWED_IMAGE_MIMES,
  decodeImageBitmap,
  detectBitmapTransparency,
} from '../operations/image/shared.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import {
  IMAGE_QUALITY_POLICY,
  checkCanvasPixelLimit,
  checkSourceDecodePixelLimit,
  formatMegapixels,
  getDeviceCanvasPixelLimit,
  validateFileType,
} from '../operations/shared/file-validation.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';

type ResizeMode = 'pixels' | 'percent';

interface ResizeWorkbenchState {
  mode: ResizeMode;
  width: number;
  height: number;
  percent: number;
  keepAspectRatio: boolean;
  outputFormat: ImageFormat;
  qualityPercent: number;
  backgroundColor: string;
}

const MODE_OPTIONS: ReadonlyArray<{ value: ResizeMode; label: string }> = [
  { value: 'pixels', label: 'Pixels' },
  { value: 'percent', label: 'Percentage' },
];

const PERCENT_PRESETS = [25, 50, 75, 150] as const;

const FORMAT_OPTIONS: ReadonlyArray<{ value: ImageFormat; label: string }> = [
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/png', label: 'PNG' },
  { value: 'image/webp', label: 'WebP' },
];

function statesEqual(a: ResizeWorkbenchState, b: ResizeWorkbenchState): boolean {
  return (
    a.mode === b.mode &&
    a.width === b.width &&
    a.height === b.height &&
    a.percent === b.percent &&
    a.keepAspectRatio === b.keepAspectRatio &&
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

const appRoot = document.querySelector<HTMLElement>('[data-resize-app]');
if (appRoot) {
  mountResizeApp(appRoot);
}

function mountResizeApp(root: HTMLElement): void {
  const controller = new OperationController<ResizeImageInput, ResizeImageResult>();

  let loadToken = 0;
  let selectedFile: File | null = null;
  let sourceWidth = 0;
  let sourceHeight = 0;
  let sourceHasTransparency = false;
  let sourcePreviewUrl: string | null = null;
  let outputPreviewUrl: string | null = null;
  let latestResult: ResizeImageResult | null = null;
  let history: HistoryStack<ResizeWorkbenchState> | null = null;
  let draftState: ResizeWorkbenchState | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: ImageDropzoneHandle | null = null;
  let unbindShortcuts: (() => void) | null = null;
  let previewResizeObserver: ResizeObserver | null = null;

  const revokeSourceUrl = (): void => {
    if (sourcePreviewUrl) {
      URL.revokeObjectURL(sourcePreviewUrl);
      sourcePreviewUrl = null;
    }
  };

  const revokeOutputUrl = (): void => {
    if (outputPreviewUrl) {
      URL.revokeObjectURL(outputPreviewUrl);
      outputPreviewUrl = null;
    }
  };

  const cleanupWorkbench = (): void => {
    if (previewResizeObserver) {
      previewResizeObserver.disconnect();
      previewResizeObserver = null;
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
    revokeSourceUrl();
    revokeOutputUrl();
    selectedFile = null;
    sourceWidth = 0;
    sourceHeight = 0;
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

      const width = decoded.width;
      const height = decoded.height;
      const hasAlpha = detectBitmapTransparency(file, decoded);
      decoded.close();
      decoded = null;

      const initialState: ResizeWorkbenchState = {
        mode: 'pixels',
        width,
        height,
        percent: 100,
        keepAspectRatio: true,
        outputFormat: detectImageFormat(file.type, file.name),
        qualityPercent: IMAGE_QUALITY_POLICY.defaultExportQualityPercent,
        backgroundColor: '#FFFFFF',
      };

      cleanupWorkbench();
      revokeSourceUrl();
      revokeOutputUrl();

      selectedFile = file;
      sourceWidth = width;
      sourceHeight = height;
      sourceHasTransparency = hasAlpha;
      sourcePreviewUrl = URL.createObjectURL(file);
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
    if (!selectedFile || !sourcePreviewUrl || !history || !draftState) return;
    const file = selectedFile;
    const historyStack = history;

    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const stageHost = document.createElement('div');
    stageHost.setAttribute('data-resize-stage-host', '');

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
    fileStatsEl.setAttribute('data-resize-file-stats', '');
    fileStatsEl.className =
      'flex items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const dimsEl = document.createElement('span');
    dimsEl.setAttribute('data-resize-dims-readout', '');

    const sizeEl = document.createElement('span');
    sizeEl.textContent = formatFileSize(file.size);

    fileStatsEl.append(dimsEl, sizeEl);
    fileMetaRow.append(fileNameEl, fileStatsEl);

    let syncControlsFromDraft: () => void = () => {};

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
          ? 'Undid last resize setting.'
          : kind === 'redo'
            ? 'Redid resize setting.'
            : 'Reverted to original dimensions.'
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

    const previewStage = document.createElement('div');
    previewStage.setAttribute('data-resize-preview-stage', '');
    previewStage.className =
      'relative flex h-[300px] sm:h-[360px] w-full items-center justify-center overflow-hidden rounded-[6px] bg-surface p-4';

    const innerStage = document.createElement('div');
    innerStage.className = 'relative flex items-center justify-center';

    const originalFrame = document.createElement('div');
    originalFrame.setAttribute('data-resize-original-frame', '');
    originalFrame.setAttribute('aria-hidden', 'true');
    originalFrame.className =
      'pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-[4px] border-2 border-dashed border-borderStrong';

    const previewImg = document.createElement('img');
    previewImg.setAttribute('data-resize-preview-img', '');
    previewImg.src = outputPreviewUrl ?? sourcePreviewUrl;
    previewImg.alt = `Preview of ${file.name}`;

    innerStage.append(originalFrame, previewImg);
    previewStage.appendChild(innerStage);

    const previewLegend = document.createElement('div');
    previewLegend.setAttribute('data-resize-preview-legend', '');
    previewLegend.className = 'flex flex-wrap items-center justify-between gap-2 text-xs text-muted';

    const legendSwatches = document.createElement('div');
    legendSwatches.className = 'flex flex-wrap items-center gap-3';

    const origSwatchWrap = document.createElement('span');
    origSwatchWrap.className = 'inline-flex items-center gap-1.5';
    const origSwatch = document.createElement('span');
    origSwatch.setAttribute('aria-hidden', 'true');
    origSwatch.className =
      'inline-block h-3 w-4 rounded-[2px] border-2 border-dashed border-borderStrong';
    origSwatchWrap.append(origSwatch, document.createTextNode('Original'));

    const newSwatchWrap = document.createElement('span');
    newSwatchWrap.className = 'inline-flex items-center gap-1.5';
    const newSwatch = document.createElement('span');
    newSwatch.setAttribute('aria-hidden', 'true');
    newSwatch.className = 'inline-block h-3 w-4 rounded-[2px] border-2 border-brand bg-brandSoft';
    newSwatchWrap.append(newSwatch, document.createTextNode('New size'));

    legendSwatches.append(origSwatchWrap, newSwatchWrap);

    const scaleSummary = document.createElement('span');
    scaleSummary.setAttribute('data-resize-scale-summary', '');
    scaleSummary.className = 'font-mono tabular-nums text-ink';

    previewLegend.append(legendSwatches, scaleSummary);

    const updateRelativePreview = (): void => {
      if (latestResult) {
        originalFrame.hidden = true;
        previewLegend.hidden = true;
        innerStage.style.width = '';
        innerStage.style.height = '';
        previewImg.style.width = '';
        previewImg.style.height = '';
        previewImg.className = 'max-h-[268px] sm:max-h-[328px] max-w-full object-contain';
        return;
      }

      const current = draftState;
      if (!current) return;

      originalFrame.hidden = false;
      previewLegend.hidden = false;

      const availW = previewStage.clientWidth > 32 ? previewStage.clientWidth - 32 : 520;
      const availH = previewStage.clientHeight > 32 ? previewStage.clientHeight - 32 : 280;
      const layout = computeRelativePreviewLayout(
        sourceWidth,
        sourceHeight,
        current.width,
        current.height,
        availW,
        availH
      );

      innerStage.style.width = `${layout.stageWidth}px`;
      innerStage.style.height = `${layout.stageHeight}px`;
      originalFrame.style.width = `${layout.originalWidth}px`;
      originalFrame.style.height = `${layout.originalHeight}px`;
      previewImg.style.width = `${layout.targetWidth}px`;
      previewImg.style.height = `${layout.targetHeight}px`;

      const isChanged = current.width !== sourceWidth || current.height !== sourceHeight;
      previewImg.className = isChanged
        ? 'block shrink-0 rounded-[2px] border-2 border-brand object-fill'
        : 'block shrink-0 rounded-[2px] border border-borderSubtle object-fill';

      if (!isChanged) {
        scaleSummary.textContent = '100% (original size)';
      } else if (layout.isStretched) {
        scaleSummary.textContent = `Width ${layout.widthPercent}%, height ${layout.heightPercent}% (stretched)`;
      } else {
        scaleSummary.textContent = `${layout.widthPercent}% of original`;
      }
    };

    previewResizeObserver = new ResizeObserver(() => {
      updateRelativePreview();
    });
    previewResizeObserver.observe(previewStage);

    previewMat.append(fileMetaRow, historyToolbar.element, previewStage, previewLegend);
    leftCol.append(stageHost, previewMat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-resize-panel', '');
    rightCol.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-resize-result');
      historyToolbar.element.hidden = false;
      if (!draftState) return;

      const commitDraft = (next: ResizeWorkbenchState): void => {
        draftState = next;
        if (!statesEqual(historyStack.current, next)) {
          historyStack.push(next);
        }
        syncControlsFromDraft();
      };

      const modeControl = createSegmentedControl<ResizeMode>({
        legend: 'Resize by',
        name: 'resize-mode',
        options: MODE_OPTIONS,
        value: draftState.mode,
        onChange(nextMode) {
          if (!draftState) return;
          commitDraft({ ...draftState, mode: nextMode });
        },
      });

      // Pixels mode controls
      const pixelsSection = document.createElement('div');
      pixelsSection.className = 'flex flex-col gap-3';

      const dimRow = document.createElement('div');
      dimRow.className = 'grid grid-cols-[1fr_auto_1fr] items-end gap-2';

      const widthWrap = document.createElement('div');
      widthWrap.className = 'flex flex-col gap-1';
      const widthLabel = document.createElement('label');
      widthLabel.htmlFor = 'resize-width';
      widthLabel.className = 'text-xs font-medium text-muted';
      widthLabel.textContent = 'Width (px)';
      const widthInput = document.createElement('input');
      widthInput.id = 'resize-width';
      widthInput.type = 'number';
      widthInput.inputMode = 'numeric';
      widthInput.min = '1';
      widthInput.setAttribute('data-resize-width', '');
      widthInput.className =
        'w-full rounded-[6px] border border-borderStrong bg-ground px-2.5 py-2 font-mono text-[0.8125rem] tabular-nums text-ink';
      widthWrap.append(widthLabel, widthInput);

      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.setAttribute('data-resize-lock', '');
      lockBtn.setAttribute('aria-label', 'Keep aspect ratio');
      lockBtn.setAttribute('aria-pressed', String(draftState.keepAspectRatio));
      lockBtn.title = 'Keep aspect ratio';
      lockBtn.className =
        'inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[6px] border border-borderStrong bg-surface text-ink transition-colors hover:bg-recessed';

      const heightWrap = document.createElement('div');
      heightWrap.className = 'flex flex-col gap-1';
      const heightLabel = document.createElement('label');
      heightLabel.htmlFor = 'resize-height';
      heightLabel.className = 'text-xs font-medium text-muted';
      heightLabel.textContent = 'Height (px)';
      const heightInput = document.createElement('input');
      heightInput.id = 'resize-height';
      heightInput.type = 'number';
      heightInput.inputMode = 'numeric';
      heightInput.min = '1';
      heightInput.setAttribute('data-resize-height', '');
      heightInput.className =
        'w-full rounded-[6px] border border-borderStrong bg-ground px-2.5 py-2 font-mono text-[0.8125rem] tabular-nums text-ink';
      heightWrap.append(heightLabel, heightInput);

      const applyDimensionInput = (axis: 'width' | 'height', commit: boolean): void => {
        if (!draftState) return;
        const raw = Math.round(Number(axis === 'width' ? widthInput.value : heightInput.value));
        if (!Number.isFinite(raw) || raw < 1) {
          if (commit) {
            syncControlsFromDraft();
          }
          return;
        }
        const dims = calculateResizeDimensions(sourceWidth, sourceHeight, {
          mode: 'pixels',
          width: axis === 'width' ? raw : draftState.width,
          height: axis === 'height' ? raw : draftState.height,
          changedAxis: axis,
          keepAspectRatio: draftState.keepAspectRatio,
        });
        const nextPercent = Math.max(1, Math.round((dims.width / sourceWidth) * 100));
        const nextState: ResizeWorkbenchState = {
          ...draftState,
          width: dims.width,
          height: dims.height,
          percent: nextPercent,
        };
        if (commit) {
          commitDraft(nextState);
        } else {
          draftState = nextState;
          if (axis === 'width') {
            heightInput.value = String(dims.height);
          } else {
            widthInput.value = String(dims.width);
          }
          updateFeedbackAndStatus();
        }
      };

      widthInput.addEventListener('input', () => applyDimensionInput('width', false));
      widthInput.addEventListener('change', () => applyDimensionInput('width', true));
      heightInput.addEventListener('input', () => applyDimensionInput('height', false));
      heightInput.addEventListener('change', () => applyDimensionInput('height', true));

      lockBtn.addEventListener('click', () => {
        if (!draftState) return;
        const nextKeep = !draftState.keepAspectRatio;
        let nextWidth = draftState.width;
        let nextHeight = draftState.height;
        if (nextKeep) {
          const synced = calculateResizeDimensions(sourceWidth, sourceHeight, {
            mode: 'pixels',
            width: draftState.width,
            height: draftState.height,
            changedAxis: 'width',
            keepAspectRatio: true,
          });
          nextWidth = synced.width;
          nextHeight = synced.height;
        }
        commitDraft({
          ...draftState,
          keepAspectRatio: nextKeep,
          width: nextWidth,
          height: nextHeight,
        });
      });

      dimRow.append(widthWrap, lockBtn, heightWrap);
      pixelsSection.appendChild(dimRow);

      // Percentage mode controls
      const percentSection = document.createElement('div');
      percentSection.className = 'flex flex-col gap-2.5';

      const pctHeader = document.createElement('div');
      pctHeader.className = 'flex items-center justify-between gap-2';

      const pctLabel = document.createElement('label');
      pctLabel.htmlFor = 'resize-percent-range';
      pctLabel.className = 'text-sm font-medium text-ink';
      pctLabel.textContent = 'Scale';

      const pctNumWrap = document.createElement('div');
      pctNumWrap.className = 'flex items-center gap-1';

      const pctNumber = document.createElement('input');
      pctNumber.type = 'number';
      pctNumber.inputMode = 'numeric';
      pctNumber.min = '1';
      pctNumber.max = '400';
      pctNumber.setAttribute('aria-label', 'Scale percentage');
      pctNumber.setAttribute('data-resize-percent-input', '');
      pctNumber.className =
        'w-16 rounded-[6px] border border-borderStrong bg-ground px-2 py-1 text-right font-mono text-[0.8125rem] tabular-nums text-ink';

      const pctUnit = document.createElement('span');
      pctUnit.className = 'font-mono text-[0.8125rem] text-muted';
      pctUnit.textContent = '%';

      pctNumWrap.append(pctNumber, pctUnit);
      pctHeader.append(pctLabel, pctNumWrap);

      const pctRange = document.createElement('input');
      pctRange.id = 'resize-percent-range';
      pctRange.type = 'range';
      pctRange.min = '10';
      pctRange.max = '400';
      pctRange.step = '1';
      pctRange.className = 'w-full accent-brand';

      const presetRow = document.createElement('div');
      presetRow.className = 'flex flex-wrap gap-1.5';

      const presetButtons: Array<{ pct: number; button: HTMLButtonElement }> = [];
      for (const pct of PERCENT_PRESETS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('data-resize-preset', String(pct));
        btn.textContent = `${pct}%`;
        btn.addEventListener('click', () => {
          if (!draftState) return;
          const dims = calculateResizeDimensions(sourceWidth, sourceHeight, {
            mode: 'percent',
            percent: pct,
          });
          commitDraft({
            ...draftState,
            percent: pct,
            width: dims.width,
            height: dims.height,
          });
        });
        presetButtons.push({ pct, button: btn });
        presetRow.appendChild(btn);
      }

      const applyPercent = (rawPercent: number, commit: boolean): void => {
        if (!draftState) return;
        const clampedPct = Math.min(400, Math.max(1, Math.round(rawPercent)));
        const dims = calculateResizeDimensions(sourceWidth, sourceHeight, {
          mode: 'percent',
          percent: clampedPct,
        });
        const nextState: ResizeWorkbenchState = {
          ...draftState,
          percent: clampedPct,
          width: dims.width,
          height: dims.height,
        };
        if (commit) {
          commitDraft(nextState);
        } else {
          draftState = nextState;
          pctNumber.value = String(clampedPct);
          updateFeedbackAndStatus();
        }
      };

      pctRange.addEventListener('input', () => applyPercent(Number(pctRange.value), false));
      pctRange.addEventListener('change', () => applyPercent(Number(pctRange.value), true));
      pctNumber.addEventListener('change', () => {
        const parsed = Number(pctNumber.value);
        if (!Number.isFinite(parsed) || parsed < 1) {
          syncControlsFromDraft();
          return;
        }
        applyPercent(parsed, true);
      });

      percentSection.append(pctHeader, pctRange, presetRow);

      const feedbackSlot = document.createElement('div');
      feedbackSlot.setAttribute('data-resize-feedback', '');
      feedbackSlot.className = 'flex flex-col gap-2';

      const formatControl = createSegmentedControl<ImageFormat>({
        legend: 'Output format',
        name: 'resize-output-format',
        options: FORMAT_OPTIONS,
        value: draftState.outputFormat,
        onChange(nextFormat) {
          if (!draftState) return;
          commitDraft({ ...draftState, outputFormat: nextFormat });
        },
      });

      const sourceFormat = detectImageFormat(file.type, file.name);
      const qualityControl = createQualityControl({
        id: 'resize-quality',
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

      const passthroughNote = createInlineAlert(
        'At 95% or higher at the original size, Malaf keeps original JPEG pixels and removes private metadata.',
        'info'
      );
      passthroughNote.setAttribute('data-resize-passthrough-note', '');

      const pngNote = createInlineAlert(
        'PNG export is lossless; file size may increase compared to JPEG.',
        'info'
      );

      const bgControl = createBackgroundColorControl({
        id: 'resize-bg-color',
        value: draftState.backgroundColor,
        onChange(hex, commit) {
          if (!draftState) return;
          draftState = { ...draftState, backgroundColor: hex };
          if (commit) {
            commitDraft(draftState);
          }
        },
      });

      const actions = createPanelActionBar();

      const disabledReason = document.createElement('p');
      disabledReason.id = 'resize-disabled-hint';
      disabledReason.className = 'm-0 text-xs text-error';
      disabledReason.hidden = true;

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-resize-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60';
      submitBtn.textContent = 'Resize image';

      const changeFileBtn = document.createElement('button');
      changeFileBtn.type = 'button';
      changeFileBtn.setAttribute('data-resize-change-file', '');
      changeFileBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      changeFileBtn.textContent = 'Choose a different file';
      changeFileBtn.addEventListener('click', () => renderEmptyState());

      submitBtn.addEventListener('click', () => {
        if (!draftState) return;
        const limitCheck = checkCanvasPixelLimit(draftState.width, draftState.height);
        if (!limitCheck.ok) return;

        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Resizing…';

        void controller
          .run(
            {
              file,
              targetWidth: draftState.width,
              targetHeight: draftState.height,
              outputFormat: draftState.outputFormat,
              quality: draftState.qualityPercent / 100,
              backgroundColor: draftState.backgroundColor,
            },
            resizeImage
          )
          .then((result) => {
            if (!result) {
              submitBtn.disabled = false;
              submitBtn.removeAttribute('aria-busy');
              submitBtn.textContent = 'Resize image';
              return;
            }
            latestResult = result;
            revokeOutputUrl();
            outputPreviewUrl = URL.createObjectURL(result.blob);
            previewImg.src = outputPreviewUrl;
            renderResultPanel(result);
          });
      });

      actions.append(disabledReason, submitBtn);
      rightCol.append(
        modeControl.element,
        pixelsSection,
        percentSection,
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
        passthroughNote.hidden = !(
          sourceFormat === 'image/jpeg' &&
          current.outputFormat === 'image/jpeg' &&
          current.width === sourceWidth &&
          current.height === sourceHeight &&
          current.qualityPercent >= IMAGE_QUALITY_POLICY.defaultExportQualityPercent
        );
      };

      const updateFeedbackAndStatus = (): void => {
        if (!draftState) return;
        const current = draftState;
        dimsEl.textContent = `${sourceWidth} × ${sourceHeight} → ${current.width} × ${current.height}`;
        feedbackSlot.textContent = '';
        syncPassthroughNote();

        const limitCheck = checkCanvasPixelLimit(current.width, current.height);
        if (!limitCheck.ok) {
          feedbackSlot.appendChild(createInlineAlert(limitCheck.message, 'error'));
          const maxPixels = getDeviceCanvasPixelLimit();
          const fitScale = Math.sqrt(maxPixels / Math.max(1, current.width * current.height));
          const fitWidth = Math.max(1, Math.floor(current.width * fitScale));
          const fitHeight = Math.max(1, Math.floor(current.height * fitScale));
          const fitBtn = document.createElement('button');
          fitBtn.type = 'button';
          fitBtn.setAttribute('data-resize-fit-limit', '');
          fitBtn.className =
            'inline-flex h-8 w-fit cursor-pointer items-center rounded-[6px] border border-solid border-borderStrong bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-recessed';
          fitBtn.textContent = `Fit to ${formatMegapixels(maxPixels)} MP limit (${fitWidth} × ${fitHeight})`;
          fitBtn.addEventListener('click', () => {
            if (!draftState) return;
            const nextPct = Math.max(
              1,
              Math.min(400, Math.round((fitWidth / Math.max(1, sourceWidth)) * 100))
            );
            commitDraft({
              ...draftState,
              width: fitWidth,
              height: fitHeight,
              percent: nextPct,
            });
          });
          feedbackSlot.appendChild(fitBtn);

          submitBtn.disabled = true;
          disabledReason.textContent = 'Target dimensions exceed browser memory limit.';
          disabledReason.hidden = false;
          submitBtn.setAttribute('aria-describedby', disabledReason.id);
        } else {
          submitBtn.disabled = false;
          disabledReason.textContent = '';
          disabledReason.hidden = true;
          submitBtn.removeAttribute('aria-describedby');

          if (current.width > sourceWidth || current.height > sourceHeight) {
            feedbackSlot.appendChild(
              createInlineAlert(
                'Upscaling makes the image larger than the original and may soften detail.',
                'warning'
              )
            );
          }
        }

        updateRelativePreview();
      };

      syncControlsFromDraft = (): void => {
        if (!draftState) return;
        const current = draftState;

        historyToolbar.update({
          canUndo: historyStack.canUndo,
          canRedo: historyStack.canRedo,
          canRevert: historyStack.canRevert,
        });

        modeControl.setValue(current.mode);
        pixelsSection.hidden = current.mode !== 'pixels';
        percentSection.hidden = current.mode !== 'percent';

        widthInput.value = String(current.width);
        heightInput.value = String(current.height);

        lockBtn.setAttribute('aria-pressed', String(current.keepAspectRatio));
        lockBtn.textContent = '';
        lockBtn.appendChild(
          current.keepAspectRatio ? createLockIcon({ size: 20 }) : createUnlockIcon({ size: 20 })
        );
        lockBtn.className = current.keepAspectRatio
          ? 'inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[6px] border border-brand bg-brandSoft text-brand transition-colors hover:bg-recessed'
          : 'inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[6px] border border-borderStrong bg-surface text-muted transition-colors hover:bg-recessed hover:text-ink';

        pctNumber.value = String(current.percent);
        pctRange.value = String(Math.min(400, Math.max(10, current.percent)));

        for (const item of presetButtons) {
          const active = item.pct === current.percent;
          item.button.setAttribute('aria-pressed', String(active));
          item.button.className = active
            ? 'cursor-pointer rounded-full border border-solid border-brand bg-brand px-3 py-1 font-mono text-xs font-semibold tabular-nums text-brandInk'
            : 'cursor-pointer rounded-full border border-solid border-borderStrong bg-surface px-3 py-1 font-mono text-xs font-medium tabular-nums text-ink transition-colors hover:bg-recessed';
        }

        formatControl.setValue(current.outputFormat);
        qualityControl.setValue(current.qualityPercent);
        bgControl.setValue(current.backgroundColor);

        const isPng = current.outputFormat === 'image/png';
        qualityControl.element.hidden = isPng;
        pngNote.hidden = !isPng;
        bgControl.element.hidden = !(
          current.outputFormat === 'image/jpeg' && sourceHasTransparency
        );

        updateFeedbackAndStatus();
      };

      syncControlsFromDraft();
    };

    const renderResultPanel = (result: ResizeImageResult): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-resize-result', '');
      historyToolbar.element.hidden = true;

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
      updateRelativePreview();

      rightCol.appendChild(
        createResultCard({
          title: 'Resized',
          dimensionsText: `${result.originalWidth} × ${result.originalHeight} → ${result.width} × ${result.height}`,
          sizeComparison: `${formatFileSize(result.originalBytes)} → ${formatFileSize(result.outputBytes)}`,
          deltaText,
          deltaTone: isSmaller ? 'success' : 'muted',
          downloadLabel: `Download ${extLabel}`,
          outputFile,
          currentToolId: 'resize-image',
          onDownload: () => triggerBlobDownload(result.blob, result.filename),
          onEditAgain: () => {
            revokeOutputUrl();
            latestResult = null;
            if (sourcePreviewUrl) {
              previewImg.src = sourcePreviewUrl;
            }
            controller.reset();
            renderSettingsPanel();
            updateRelativePreview();
          },
          onStartOver: () => renderEmptyState(),
        })
      );
    };

    if (latestResult) {
      renderResultPanel(latestResult);
    } else {
      renderSettingsPanel();
    }

    grid.append(leftCol, rightCol);
    root.appendChild(grid);
    updateRelativePreview();

    animHandle = mountOperationAnimation(stageHost, {
      controller,
      force2D: true,
      hideWhenIdle: true,
    });
  };

  const cleanupGlobalDrop = mountGlobalFileDrop({
    label: 'Drop image anywhere to resize',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Resize Image', 'image');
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
      revokeSourceUrl();
      revokeOutputUrl();
    },
    { once: true }
  );
}
