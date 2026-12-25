import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import {
  bindHistoryShortcuts,
  createBackgroundColorControl,
  createHistoryToolbar,
  createImageDropzone,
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
  compressImage,
  type CompressImageFormat,
  type CompressImageInput,
  type CompressImageResult,
} from '../operations/image/compression.ts';
import { HistoryStack, getFormatDisplayLabel } from '../operations/image/image-math.ts';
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
  validateFileType,
} from '../operations/shared/file-validation.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';

interface CompressWorkbenchState {
  outputFormat: CompressImageFormat;
  qualityPercent: number;
  backgroundColor: string;
}

const FORMAT_OPTIONS: ReadonlyArray<{ value: CompressImageFormat; label: string }> = [
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/webp', label: 'WebP' },
];

function statesEqual(a: CompressWorkbenchState, b: CompressWorkbenchState): boolean {
  return (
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

const appRoot = document.querySelector<HTMLElement>('[data-compress-app]');
if (appRoot) {
  mountCompressApp(appRoot);
}

function mountCompressApp(root: HTMLElement): void {
  const controller = new OperationController<CompressImageInput, CompressImageResult>();

  let loadToken = 0;
  let selectedFile: File | null = null;
  let sourceWidth = 0;
  let sourceHeight = 0;
  let sourceHasTransparency = false;
  let sourcePreviewUrl: string | null = null;
  let outputPreviewUrl: string | null = null;
  let latestResult: CompressImageResult | null = null;
  let history: HistoryStack<CompressWorkbenchState> | null = null;
  let draftState: CompressWorkbenchState | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: ImageDropzoneHandle | null = null;
  let unbindShortcuts: (() => void) | null = null;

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
    dropzone.dropLabel.setAttribute('data-compress-dropzone', '');
    dropzone.dropLabel.querySelector('input')?.setAttribute('data-compress-input', '');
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

      const pixelCheck = checkCanvasPixelLimit(decoded.width, decoded.height);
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

      const initialFormat: CompressImageFormat =
        file.type.toLowerCase() === 'image/webp' || file.name.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg';

      const initialState: CompressWorkbenchState = {
        outputFormat: initialFormat,
        qualityPercent: IMAGE_QUALITY_POLICY.defaultCompressQualityPercent,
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
    grid.className =
      'grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_300px] lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const stageHost = document.createElement('div');
    stageHost.setAttribute('data-compress-stage-host', '');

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
    fileStatsEl.setAttribute('data-compress-file-stats', '');
    fileStatsEl.className =
      'flex items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const dimsEl = document.createElement('span');
    dimsEl.textContent = `${sourceWidth} × ${sourceHeight}`;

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
          ? 'Undid last compression setting.'
          : kind === 'redo'
            ? 'Redid compression setting.'
            : 'Reverted compression settings.'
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

    const imgWrap = document.createElement('div');
    imgWrap.className =
      'flex min-h-[180px] max-h-[320px] xl:max-h-[400px] items-center justify-center overflow-hidden rounded-[6px] bg-surface p-2';

    const previewImg = document.createElement('img');
    previewImg.setAttribute('data-compress-preview-img', '');
    previewImg.src = outputPreviewUrl ?? sourcePreviewUrl;
    previewImg.alt = `Preview of ${file.name}`;
    previewImg.className = 'max-h-[300px] xl:max-h-[380px] max-w-full object-contain';
    imgWrap.appendChild(previewImg);

    previewMat.append(fileMetaRow, historyToolbar.element, imgWrap);
    leftCol.append(stageHost, previewMat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-compress-panel', '');
    rightCol.className =
      'flex scroll-mt-20 flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-compress-result');
      rightCol.classList.remove('order-first', 'md:order-none');
      historyToolbar.element.hidden = false;
      if (!draftState) return;

      const commitDraft = (next: CompressWorkbenchState): void => {
        draftState = next;
        if (!statesEqual(historyStack.current, next)) {
          historyStack.push(next);
        }
        syncControlsFromDraft();
      };

      const formatControl = createSegmentedControl<CompressImageFormat>({
        legend: 'Output format',
        name: 'compress-format',
        options: FORMAT_OPTIONS,
        value: draftState.outputFormat,
        onChange(nextFormat) {
          if (!draftState) return;
          commitDraft({ ...draftState, outputFormat: nextFormat });
        },
      });

      const qualityControl = createQualityControl({
        id: 'compress-quality-range',
        value: draftState.qualityPercent,
        helpText: 'Lower quality produces smaller files; exact output size depends on image detail.',
        onChange(percent, commit) {
          if (!draftState) return;
          draftState = { ...draftState, qualityPercent: percent };
          if (commit) {
            commitDraft(draftState);
          }
        },
      });

      const bgControl = createBackgroundColorControl({
        id: 'compress-bg-color',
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

      const compressBtn = document.createElement('button');
      compressBtn.type = 'button';
      compressBtn.setAttribute('data-compress-submit', '');
      compressBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60';
      compressBtn.textContent = 'Compress image';

      const startOverBtn = document.createElement('button');
      startOverBtn.type = 'button';
      startOverBtn.setAttribute('data-compress-start-over', '');
      startOverBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      startOverBtn.textContent = 'Choose a different file';
      startOverBtn.addEventListener('click', () => renderEmptyState());

      compressBtn.addEventListener('click', () => {
        if (!draftState) return;
        compressBtn.disabled = true;
        compressBtn.setAttribute('aria-busy', 'true');
        compressBtn.textContent = 'Compressing…';

        void controller
          .run(
            {
              file,
              format: draftState.outputFormat,
              quality: draftState.qualityPercent / 100,
              backgroundColor: draftState.backgroundColor,
            },
            compressImage
          )
          .then((result) => {
            if (!result) {
              compressBtn.disabled = false;
              compressBtn.removeAttribute('aria-busy');
              compressBtn.textContent = 'Compress image';
              return;
            }
            latestResult = result;
            revokeOutputUrl();
            outputPreviewUrl = URL.createObjectURL(result.blob);
            previewImg.src = outputPreviewUrl;
            renderResultPanel(result, true);
          });
      });

      actions.append(compressBtn, startOverBtn);
      rightCol.append(formatControl.element, qualityControl.element, bgControl.element, actions);

      syncControlsFromDraft = (): void => {
        if (!draftState) return;
        const current = draftState;

        historyToolbar.update({
          canUndo: historyStack.canUndo,
          canRedo: historyStack.canRedo,
          canRevert: historyStack.canRevert,
        });

        formatControl.setValue(current.outputFormat);
        qualityControl.setValue(current.qualityPercent);
        bgControl.setValue(current.backgroundColor);

        bgControl.element.hidden = !(
          current.outputFormat === 'image/jpeg' && sourceHasTransparency
        );
      };

      syncControlsFromDraft();
    };

    const renderResultPanel = (result: CompressImageResult, focusDownload = false): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-compress-result', '');
      rightCol.classList.add('order-first', 'md:order-none');
      historyToolbar.element.hidden = true;

      const outputFile = new File([result.blob], result.filename, {
        type: result.mimeType,
        lastModified: Date.now(),
      });
      const extLabel = getFormatDisplayLabel(result.mimeType);
      const isSmaller = result.compressedBytes < result.originalBytes;

      rightCol.appendChild(
        createResultCard({
          title: 'Compressed',
          dimensionsText: `${result.width} × ${result.height}`,
          sizeComparison: `${formatFileSize(result.originalBytes)} → ${formatFileSize(result.compressedBytes)}`,
          deltaText: isSmaller
            ? `−${result.savingsPercent}%`
            : 'The output is larger than the original. Try a lower quality.',
          deltaTone: isSmaller ? 'success' : 'muted',
          downloadLabel: `Download ${extLabel}`,
          outputFile,
          currentToolId: 'compress-image',
          onDownload: () => triggerBlobDownload(result.blob, result.filename),
          onEditAgain: () => {
            revokeOutputUrl();
            latestResult = null;
            if (sourcePreviewUrl) {
              previewImg.src = sourcePreviewUrl;
            }
            controller.reset();
            renderSettingsPanel();
          },
          onStartOver: () => renderEmptyState(),
        })
      );

      if (focusDownload) {
        const downloadBtn = rightCol.querySelector<HTMLButtonElement>('[data-result-download]');
        if (downloadBtn) {
          downloadBtn.focus({ preventScroll: true });
          const rect = downloadBtn.getBoundingClientRect();
          if (rect.top < 64) {
            rightCol.scrollIntoView({ block: 'start' });
          } else if (rect.bottom > window.innerHeight) {
            downloadBtn.scrollIntoView({ block: 'nearest' });
          }
        }
      }
    };

    if (latestResult) {
      renderResultPanel(latestResult);
    } else {
      renderSettingsPanel();
    }

    grid.append(leftCol, rightCol);
    root.appendChild(grid);

    animHandle = mountOperationAnimation(stageHost, {
      controller,
      scene: 'compression',
      persistentStage: true,
      compactOnSuccess: true,
    });
  };

  const cleanupGlobalDrop = mountGlobalFileDrop({
    label: 'Drop image anywhere to compress',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Compress Image', 'image');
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
