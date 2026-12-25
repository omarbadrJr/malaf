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
  convertImage,
  type ConvertImageInput,
  type ConvertImageResult,
} from '../operations/image/convert.ts';
import {
  HistoryStack,
  detectImageFormat,
  getDefaultConvertFormat,
  getFormatDisplayLabel,
  type ImageFormat,
} from '../operations/image/image-math.ts';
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
  validateFileType,
} from '../operations/shared/file-validation.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';

interface ConvertWorkbenchState {
  format: ImageFormat;
  qualityPercent: number;
  backgroundColor: string;
}

const FORMAT_OPTIONS: ReadonlyArray<{ value: ImageFormat; label: string }> = [
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/png', label: 'PNG' },
  { value: 'image/webp', label: 'WebP' },
];

function statesEqual(a: ConvertWorkbenchState, b: ConvertWorkbenchState): boolean {
  return (
    a.format === b.format &&
    a.qualityPercent === b.qualityPercent &&
    a.backgroundColor === b.backgroundColor
  );
}

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-convert-app]');
if (appRoot) {
  mountConvertApp(appRoot);
}

function mountConvertApp(root: HTMLElement): void {
  const controller = new OperationController<ConvertImageInput, ConvertImageResult>();

  let loadToken = 0;
  let selectedFile: File | null = null;
  let sourceFormat: ImageFormat = 'image/jpeg';
  let sourceWidth = 0;
  let sourceHeight = 0;
  let sourceHasTransparency = false;
  let sourcePreviewUrl: string | null = null;
  let outputPreviewUrl: string | null = null;
  let latestResult: ConvertImageResult | null = null;
  let history: HistoryStack<ConvertWorkbenchState> | null = null;
  let draftState: ConvertWorkbenchState | null = null;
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

      const detected = detectImageFormat(file.type, file.name);
      const initialState: ConvertWorkbenchState = {
        format: getDefaultConvertFormat(detected),
        qualityPercent: IMAGE_QUALITY_POLICY.defaultExportQualityPercent,
        backgroundColor: '#FFFFFF',
      };

      cleanupWorkbench();
      revokeSourceUrl();
      revokeOutputUrl();

      selectedFile = file;
      sourceFormat = detected;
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
    stageHost.setAttribute('data-convert-stage-host', '');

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
    fileStatsEl.setAttribute('data-convert-file-stats', '');
    fileStatsEl.className =
      'flex items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const sourceBadge = document.createElement('span');
    sourceBadge.textContent = getFormatDisplayLabel(sourceFormat);

    const dimsEl = document.createElement('span');
    dimsEl.textContent = `${sourceWidth} × ${sourceHeight}`;

    const sizeEl = document.createElement('span');
    sizeEl.textContent = formatFileSize(file.size);

    fileStatsEl.append(sourceBadge, dimsEl, sizeEl);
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
          ? 'Undid last conversion setting.'
          : kind === 'redo'
            ? 'Redid conversion setting.'
            : 'Reverted conversion settings.'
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
      'flex min-h-[220px] max-h-[420px] items-center justify-center overflow-hidden rounded-[6px] bg-surface p-2';

    const previewImg = document.createElement('img');
    previewImg.setAttribute('data-convert-preview-img', '');
    previewImg.src = outputPreviewUrl ?? sourcePreviewUrl;
    previewImg.alt = `Preview of ${file.name}`;
    previewImg.className = 'max-h-[400px] max-w-full object-contain';
    imgWrap.appendChild(previewImg);

    previewMat.append(fileMetaRow, historyToolbar.element, imgWrap);
    leftCol.append(stageHost, previewMat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-convert-panel', '');
    rightCol.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-convert-result');
      historyToolbar.element.hidden = false;
      if (!draftState) return;

      const commitDraft = (next: ConvertWorkbenchState): void => {
        draftState = next;
        if (!statesEqual(historyStack.current, next)) {
          historyStack.push(next);
        }
        syncControlsFromDraft();
      };

      const formatControl = createSegmentedControl<ImageFormat>({
        legend: 'Output format',
        name: 'convert-output-format',
        options: FORMAT_OPTIONS,
        value: draftState.format,
        onChange(nextFormat) {
          if (!draftState) return;
          commitDraft({ ...draftState, format: nextFormat });
        },
      });

      const qualityControl = createQualityControl({
        id: 'convert-quality',
        value: draftState.qualityPercent,
        helpText: 'Lower quality produces smaller files; exact output size depends on image detail.',
        onChange(percent, commit) {
          if (!draftState) return;
          draftState = { ...draftState, qualityPercent: percent };
          if (commit) {
            commitDraft(draftState);
          } else {
            syncPassthroughAndLimit();
          }
        },
      });

      const pngNote = createInlineAlert(
        'PNG export is lossless; file size may increase compared to JPEG.',
        'info'
      );

      const passthroughNote = createInlineAlert(
        'At 95% or higher, Malaf keeps original JPEG pixels and removes private metadata. Lower quality to re-encode.',
        'info'
      );
      passthroughNote.setAttribute('data-convert-passthrough-note', '');

      const feedbackSlot = document.createElement('div');
      feedbackSlot.setAttribute('data-convert-feedback', '');
      feedbackSlot.className = 'flex flex-col gap-2';

      const bgControl = createBackgroundColorControl({
        id: 'convert-bg-color',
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

      const disabledHint = document.createElement('p');
      disabledHint.id = 'convert-disabled-hint';
      disabledHint.className = 'm-0 text-xs text-error';
      disabledHint.hidden = true;

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-convert-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60';

      const changeFileBtn = document.createElement('button');
      changeFileBtn.type = 'button';
      changeFileBtn.setAttribute('data-convert-change-file', '');
      changeFileBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      changeFileBtn.textContent = 'Choose a different file';
      changeFileBtn.addEventListener('click', () => renderEmptyState());

      submitBtn.addEventListener('click', () => {
        if (!draftState) return;
        const isPassthrough =
          sourceFormat === 'image/jpeg' &&
          draftState.format === 'image/jpeg' &&
          draftState.qualityPercent >= IMAGE_QUALITY_POLICY.defaultExportQualityPercent;
        if (!isPassthrough && !checkCanvasPixelLimit(sourceWidth, sourceHeight).ok) {
          return;
        }
        const targetFormat = draftState.format;
        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = isPassthrough ? 'Saving…' : 'Converting…';

        void controller
          .run(
            {
              file,
              format: targetFormat,
              quality: draftState.qualityPercent / 100,
              backgroundColor: draftState.backgroundColor,
            },
            convertImage
          )
          .then((result) => {
            if (!result) {
              submitBtn.disabled = false;
              submitBtn.removeAttribute('aria-busy');
              submitBtn.textContent = isPassthrough
                ? 'Save clean JPG'
                : `Convert to ${getFormatDisplayLabel(targetFormat)}`;
              return;
            }
            latestResult = result;
            revokeOutputUrl();
            outputPreviewUrl = URL.createObjectURL(result.blob);
            previewImg.src = outputPreviewUrl;
            renderResultPanel(result);
          });
      });

      actions.append(disabledHint, submitBtn);
      rightCol.append(
        formatControl.element,
        qualityControl.element,
        passthroughNote,
        pngNote,
        bgControl.element,
        feedbackSlot,
        actions,
        changeFileBtn
      );

      const syncPassthroughAndLimit = (): void => {
        if (!draftState) return;
        const current = draftState;
        const isPassthrough =
          sourceFormat === 'image/jpeg' &&
          current.format === 'image/jpeg' &&
          current.qualityPercent >= IMAGE_QUALITY_POLICY.defaultExportQualityPercent;
        passthroughNote.hidden = !isPassthrough;
        feedbackSlot.textContent = '';

        submitBtn.textContent = isPassthrough
          ? 'Save clean JPG'
          : `Convert to ${getFormatDisplayLabel(current.format)}`;

        if (!isPassthrough) {
          const limitCheck = checkCanvasPixelLimit(sourceWidth, sourceHeight);
          if (!limitCheck.ok) {
            feedbackSlot.appendChild(createInlineAlert(limitCheck.message, 'error'));
            const links = document.createElement('div');
            links.className = 'flex flex-wrap gap-2';
            const resizeLink = document.createElement('a');
            resizeLink.href = '/resize-image';
            resizeLink.className =
              'inline-flex h-8 items-center rounded-[6px] border border-solid border-borderStrong bg-surface px-2.5 text-xs font-medium text-ink no-underline transition-colors hover:bg-recessed';
            resizeLink.textContent = 'Resize Image';
            const cropLink = document.createElement('a');
            cropLink.href = '/crop-image';
            cropLink.className =
              'inline-flex h-8 items-center rounded-[6px] border border-solid border-borderStrong bg-surface px-2.5 text-xs font-medium text-ink no-underline transition-colors hover:bg-recessed';
            cropLink.textContent = 'Crop Image';
            links.append(resizeLink, cropLink);
            feedbackSlot.appendChild(links);

            submitBtn.disabled = true;
            disabledHint.textContent = 'Image exceeds device re-encoding limit.';
            disabledHint.hidden = false;
            submitBtn.setAttribute('aria-describedby', disabledHint.id);
            return;
          }
        }
        submitBtn.disabled = false;
        disabledHint.textContent = '';
        disabledHint.hidden = true;
        submitBtn.removeAttribute('aria-describedby');
      };

      syncControlsFromDraft = (): void => {
        if (!draftState) return;
        const current = draftState;

        historyToolbar.update({
          canUndo: historyStack.canUndo,
          canRedo: historyStack.canRedo,
          canRevert: historyStack.canRevert,
        });

        formatControl.setValue(current.format);
        qualityControl.setValue(current.qualityPercent);
        bgControl.setValue(current.backgroundColor);

        const isPng = current.format === 'image/png';
        qualityControl.element.hidden = isPng;
        pngNote.hidden = !isPng;
        bgControl.element.hidden = !(
          current.format === 'image/jpeg' && sourceHasTransparency
        );

        syncPassthroughAndLimit();
      };

      syncControlsFromDraft();
    };

    const renderResultPanel = (result: ConvertImageResult): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-convert-result', '');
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

      rightCol.appendChild(
        createResultCard({
          title: `Converted to ${extLabel}`,
          dimensionsText: `${result.width} × ${result.height}`,
          sizeComparison: `${formatFileSize(result.originalBytes)} → ${formatFileSize(result.outputBytes)}`,
          deltaText,
          deltaTone: isSmaller ? 'success' : 'muted',
          downloadLabel: `Download ${extLabel}`,
          outputFile,
          currentToolId: 'convert-image',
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
      force2D: true,
      hideWhenIdle: true,
    });
  };

  const cleanupGlobalDrop = mountGlobalFileDrop({
    label: 'Drop image anywhere to convert',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Convert Image', 'image');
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
