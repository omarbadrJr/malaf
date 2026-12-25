import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import {
  createInlineAlert,
  createPanelActionBar,
  createQualityControl,
  createSegmentedControl,
} from '../components/image-workbench.ts';
import {
  mountOperationAnimation,
  type OperationAnimationHandle,
} from '../components/operation-animation.ts';
import {
  createPdfDropzone,
  createPdfResultCard,
  type PdfDropzoneHandle,
} from '../components/pdf-workbench.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import { getFormatDisplayLabel } from '../operations/image/image-math.ts';
import { inspectPdfMetadata } from '../operations/pdf/pdf-lib-client.ts';
import {
  DEFAULT_PDF_IMAGE_PRESET_ID,
  PDF_IMAGE_PRESETS,
  formatPdfOutputDimensionsSummary,
  getPdfImagePreset,
  parsePageRanges,
  preflightPdfToImages,
  type PdfImagePresetId,
  type PdfPageSizePt,
} from '../operations/pdf/pdf-math.ts';
import {
  PdfToImagesError,
  renderPdfToImages,
  type PdfImageExportFormat,
  type PdfToImagesInput,
  type PdfToImagesResult,
} from '../operations/pdf/pdf-to-images.ts';
import {
  destroyPdfJsDocument,
  inspectPdfPageSizes,
  openPdfJsDocument,
  renderPdfPageThumbnailUrl,
} from '../operations/pdf/pdfjs-client.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import {
  IMAGE_QUALITY_POLICY,
  detectDeviceCanvasTier,
} from '../operations/shared/file-validation.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';
import { formatCount } from '../utils/pluralize.ts';

type PageScope = 'all' | 'range';

interface RuntimeRecoveryState {
  message: string;
  lowerPresetId: PdfImagePresetId | null;
  canSplitBatch: boolean;
}

const FORMAT_OPTIONS: ReadonlyArray<{ value: PdfImageExportFormat; label: string }> = [
  { value: 'image/png', label: 'PNG' },
  { value: 'image/jpeg', label: 'JPEG' },
];

const SCOPE_OPTIONS: ReadonlyArray<{ value: PageScope; label: string }> = [
  { value: 'all', label: 'All pages' },
  { value: 'range', label: 'Page range' },
];

const SECONDARY_COMPACT_BTN_CLASS =
  'inline-flex h-8 w-fit cursor-pointer items-center rounded-[6px] border border-solid border-borderStrong bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-pdf-to-images-app]');
if (appRoot) {
  mountPdfToImagesApp(appRoot);
}

function mountPdfToImagesApp(root: HTMLElement): void {
  const controller = new OperationController<PdfToImagesInput, PdfToImagesResult>();

  let loadToken = 0;
  let selectedFile: File | null = null;
  let totalPages = 0;
  let pageSizes: PdfPageSizePt[] = [];
  let previewThumbUrl: string | null = null;
  let outputPreviewUrl: string | null = null;
  let format: PdfImageExportFormat = 'image/png';
  let qualityPercent: number = IMAGE_QUALITY_POLICY.defaultExportQualityPercent;
  let presetId: PdfImagePresetId = DEFAULT_PDF_IMAGE_PRESET_ID;
  let pageScope: PageScope = 'all';
  let rangeExpression = '1';
  let splitBatchNotice: string | null = null;
  let lastRuntimeError: RuntimeRecoveryState | null = null;
  let latestResult: PdfToImagesResult | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: PdfDropzoneHandle | null = null;

  const revokeThumbUrl = (): void => {
    if (previewThumbUrl) {
      URL.revokeObjectURL(previewThumbUrl);
      previewThumbUrl = null;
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
  };

  const renderEmptyState = (errorMessage?: string): void => {
    cleanupWorkbench();
    revokeThumbUrl();
    revokeOutputUrl();
    selectedFile = null;
    totalPages = 0;
    pageSizes = [];
    lastRuntimeError = null;
    latestResult = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createPdfDropzone({
      heading: 'Drop a PDF here',
      ctaLabel: 'Choose a PDF',
      formatsText: 'PDF document (exports PNG or JPEG)',
      accept: '.pdf,application/pdf',
      multiple: false,
      errorMessage,
      onFiles(files) {
        if (files[0]) {
          void acceptPdfFile(files[0]);
        }
      },
    });
    dropzoneHandle = dropzone;
    root.appendChild(dropzone.element);
  };

  const acceptPdfFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const token = ++loadToken;

    try {
      const meta = await inspectPdfMetadata(file);
      if (token !== loadToken) return;

      const pdfDoc = await openPdfJsDocument(meta.bytes);
      let firstThumbUrl: string | null = null;
      let inspectedSizes: PdfPageSizePt[] = [];
      try {
        inspectedSizes = await inspectPdfPageSizes(pdfDoc);
        if (token !== loadToken) return;
        const thumb = await renderPdfPageThumbnailUrl(pdfDoc, 1, 560);
        if (token !== loadToken) {
          URL.revokeObjectURL(thumb.url);
          return;
        }
        firstThumbUrl = thumb.url;
      } finally {
        await destroyPdfJsDocument(pdfDoc);
      }

      if (token !== loadToken) {
        if (firstThumbUrl) URL.revokeObjectURL(firstThumbUrl);
        return;
      }

      cleanupWorkbench();
      revokeThumbUrl();
      revokeOutputUrl();

      selectedFile = file;
      totalPages = meta.pageCount;
      pageSizes = inspectedSizes;
      previewThumbUrl = firstThumbUrl;
      presetId = DEFAULT_PDF_IMAGE_PRESET_ID;
      pageScope = 'all';
      rangeExpression = meta.pageCount > 1 ? `1-${meta.pageCount}` : '1';
      lastRuntimeError = null;
      latestResult = null;
      controller.reset();

      renderWorkbench();
    } catch (error: unknown) {
      if (token !== loadToken) return;
      const msg =
        error instanceof Error && error.message
          ? error.message
          : "This file couldn't be read. It may be damaged or not really a PDF file. Try exporting it again.";
      renderEmptyState(msg);
    }
  };

  const renderWorkbench = (): void => {
    if (!selectedFile || totalPages < 1) return;
    const file = selectedFile;

    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const stageHost = document.createElement('div');
    stageHost.setAttribute('data-pdf-to-images-stage-host', '');

    const mat = document.createElement('div');
    mat.className =
      'flex flex-col gap-3 rounded-[10px] border border-solid border-borderSubtle bg-recessed p-4';

    const metaRow = document.createElement('div');
    metaRow.className = 'flex flex-wrap items-center justify-between gap-2 text-sm';

    const fileNameEl = document.createElement('span');
    fileNameEl.className = 'min-w-0 truncate font-medium text-ink';
    fileNameEl.title = file.name;
    fileNameEl.textContent = file.name;

    const statsEl = document.createElement('div');
    statsEl.setAttribute('data-pdf-to-images-stats', '');
    statsEl.className =
      'flex items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const pagesEl = document.createElement('span');
    pagesEl.textContent = formatCount(totalPages, 'page');

    const sizeEl = document.createElement('span');
    sizeEl.textContent = formatFileSize(file.size);

    statsEl.append(pagesEl, sizeEl);
    metaRow.append(fileNameEl, statsEl);

    const warningSlot = document.createElement('div');
    if (totalPages > 100) {
      warningSlot.appendChild(
        createInlineAlert(
          `This PDF has ${formatCount(totalPages, 'page')}. Processing runs in your browser and may take a moment.`,
          'warning'
        )
      );
    }

    const previewWrap = document.createElement('div');
    previewWrap.className =
      'flex min-h-[220px] max-h-[420px] flex-col items-center justify-center gap-2 overflow-hidden rounded-[6px] bg-surface p-4';

    const previewImg = document.createElement('img');
    previewImg.setAttribute('data-pdf-to-images-preview-img', '');
    previewImg.alt = `Preview of ${file.name}`;
    previewImg.className =
      'max-h-[360px] max-w-full rounded-[2px] border border-solid border-borderSubtle object-contain';

    const previewCaption = document.createElement('p');
    previewCaption.className = 'm-0 text-xs text-muted';

    if (outputPreviewUrl) {
      previewImg.src = outputPreviewUrl;
      previewCaption.textContent = 'Exported image preview';
    } else if (previewThumbUrl) {
      previewImg.src = previewThumbUrl;
      previewCaption.textContent =
        totalPages === 1 ? 'Page 1 preview' : `Page 1 of ${totalPages} preview`;
    }

    previewWrap.append(previewImg, previewCaption);
    mat.append(metaRow, warningSlot, previewWrap);
    leftCol.append(stageHost, mat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-pdf-to-images-panel', '');
    rightCol.className =
      'flex flex-col gap-5 rounded-[10px] border border-solid border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-pdf-to-images-result');

      const clearRuntimeError = (): void => {
        splitBatchNotice = null;
        if (!lastRuntimeError) return;
        lastRuntimeError = null;
        if (controller.getSnapshot().state === 'error') {
          controller.reset();
        }
      };

      const formatGroup = document.createElement('div');
      formatGroup.className = 'flex flex-col gap-1.5';

      const formatControl = createSegmentedControl<PdfImageExportFormat>({
        legend: 'Image format',
        name: 'pdf-images-format',
        options: FORMAT_OPTIONS,
        value: format,
        onChange(nextFormat) {
          format = nextFormat;
          clearRuntimeError();
          syncUI();
        },
      });

      const formatHelp = document.createElement('p');
      formatHelp.setAttribute('data-pdf-to-images-format-help', '');
      formatHelp.className = 'm-0 text-sm text-muted';
      formatGroup.append(formatControl.element, formatHelp);

      const qualityControl = createQualityControl({
        id: 'pdf-images-quality',
        label: 'Image quality',
        value: qualityPercent,
        helpText: 'Higher values preserve finer detail; lower values make smaller files.',
        onChange(pct) {
          qualityPercent = pct;
        },
      });

      // Four always-visible resolution presets (plain-language labels only).
      const presetFieldset = document.createElement('fieldset');
      presetFieldset.className = 'm-0 flex flex-col gap-2 border-0 p-0';

      const presetLegend = document.createElement('legend');
      presetLegend.className = 'p-0 text-sm font-medium text-ink';
      presetLegend.textContent = 'Resolution';

      const presetGrid = document.createElement('div');
      presetGrid.className = 'grid grid-cols-2 gap-1.5';

      const presetItems: Array<{
        id: PdfImagePresetId;
        label: HTMLLabelElement;
        radio: HTMLInputElement;
      }> = [];

      for (const preset of PDF_IMAGE_PRESETS) {
        const label = document.createElement('label');
        label.setAttribute('data-pdf-preset', preset.id);

        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'pdf-images-preset';
        radio.value = preset.id;
        radio.className = 'sr-only';
        radio.addEventListener('change', () => {
          if (!radio.checked) return;
          presetId = preset.id;
          clearRuntimeError();
          syncUI();
        });

        const indicator = document.createElement('span');
        indicator.setAttribute('aria-hidden', 'true');
        indicator.setAttribute('data-preset-indicator', '');

        const textSpan = document.createElement('span');
        textSpan.textContent = preset.label;
        label.append(radio, indicator, textSpan);
        presetItems.push({ id: preset.id, label, radio });
        presetGrid.appendChild(label);
      }

      const presetHint = document.createElement('p');
      presetHint.className = 'm-0 text-xs text-muted';
      presetHint.textContent =
        'Balanced fits most documents; High and Ultra create larger files.';

      const outputSizeRow = document.createElement('div');
      outputSizeRow.className = 'flex flex-col gap-0.5 pt-0.5';

      const outputSizeLabel = document.createElement('span');
      outputSizeLabel.className = 'text-sm text-muted';
      outputSizeLabel.textContent = 'Output size';

      const outputSizeValue = document.createElement('span');
      outputSizeValue.setAttribute('data-pdf-to-images-output-dims', '');
      outputSizeValue.className =
        'font-mono text-[0.8125rem] tabular-nums text-ink text-pretty';

      const outputSizeLive = document.createElement('span');
      outputSizeLive.className = 'sr-only';
      outputSizeLive.setAttribute('aria-live', 'polite');

      outputSizeRow.append(outputSizeLabel, outputSizeValue, outputSizeLive);

      const presetReasonsEl = document.createElement('ul');
      presetReasonsEl.id = 'pdf-images-preset-reasons';
      presetReasonsEl.setAttribute('data-pdf-to-images-preset-reasons', '');
      presetReasonsEl.className = 'm-0 flex list-none flex-col gap-1 p-0 text-xs text-muted';
      presetReasonsEl.hidden = true;

      presetFieldset.append(presetLegend, presetGrid, presetHint, outputSizeRow, presetReasonsEl);

      const unavailableSlot = document.createElement('div');
      unavailableSlot.setAttribute('data-pdf-to-images-unavailable-alert', '');
      unavailableSlot.className = 'flex flex-col gap-2';

      const scopeControl = createSegmentedControl<PageScope>({
        legend: 'Pages',
        name: 'pdf-images-scope',
        options: SCOPE_OPTIONS,
        value: pageScope,
        onChange(nextScope) {
          pageScope = nextScope;
          clearRuntimeError();
          syncUI();
        },
      });

      const rangeGroup = document.createElement('div');
      rangeGroup.className = 'flex flex-col gap-1.5';

      const rangeLabel = document.createElement('label');
      rangeLabel.htmlFor = 'pdf-images-range';
      rangeLabel.className = 'text-sm font-medium text-ink';
      rangeLabel.textContent = 'Page range';

      const rangeInput = document.createElement('input');
      rangeInput.id = 'pdf-images-range';
      rangeInput.type = 'text';
      rangeInput.value = rangeExpression;
      rangeInput.placeholder = '1-3, 5';
      rangeInput.setAttribute('data-pdf-to-images-range', '');
      rangeInput.className =
        'w-full rounded-[6px] border border-solid border-borderStrong bg-ground px-3 py-2 font-mono text-[0.8125rem] text-ink';
      rangeInput.addEventListener('input', () => {
        rangeExpression = rangeInput.value;
        clearRuntimeError();
        syncUI();
      });

      const rangeHelp = document.createElement('p');
      rangeHelp.id = 'pdf-images-range-help';
      rangeHelp.className = 'm-0 text-xs text-muted';
      rangeHelp.textContent = 'Use commas and dashes, for example 1-3, 5.';
      rangeInput.setAttribute('aria-describedby', rangeHelp.id);

      rangeGroup.append(rangeLabel, rangeInput, rangeHelp);

      const batchWarningSlot = document.createElement('div');
      batchWarningSlot.setAttribute('data-pdf-to-images-batch-warning', '');
      batchWarningSlot.className = 'flex flex-col gap-2';

      const splitNoticeSlot = document.createElement('div');
      splitNoticeSlot.setAttribute('data-pdf-to-images-split-notice', '');
      splitNoticeSlot.className = 'flex flex-col gap-1';

      const errorSlot = document.createElement('div');
      errorSlot.setAttribute('data-pdf-to-images-error', '');
      errorSlot.className = 'flex flex-col gap-2';

      const actions = createPanelActionBar();

      const disabledHint = document.createElement('p');
      disabledHint.id = 'pdf-images-disabled-hint';
      disabledHint.className = 'm-0 text-xs text-error';
      disabledHint.hidden = true;

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-pdf-to-images-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border-0 bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';

      const changeFileBtn = document.createElement('button');
      changeFileBtn.type = 'button';
      changeFileBtn.setAttribute('data-pdf-to-images-change-file', '');
      changeFileBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-solid border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      changeFileBtn.textContent = 'Choose a different file';
      changeFileBtn.addEventListener('click', () => renderEmptyState());

      const applySplitBatch = (endPage: number, currentTargetPages: readonly number[]): void => {
        const startPage = currentTargetPages[0] ?? 1;
        const lastPage = currentTargetPages[currentTargetPages.length - 1] ?? totalPages;
        const safeEnd = Math.max(startPage, Math.min(lastPage - 1, endPage));
        const nextSlice = safeEnd > startPage ? `${startPage}-${safeEnd}` : `${startPage}`;
        const remainingStart = safeEnd + 1;
        const remainingText =
          remainingStart <= lastPage
            ? remainingStart === lastPage
              ? ` Export page ${remainingStart} next.`
              : ` Export pages ${remainingStart}-${lastPage} next.`
            : '';

        pageScope = 'range';
        scopeControl.setValue('range');
        rangeExpression = nextSlice;
        rangeInput.value = rangeExpression;
        if (lastRuntimeError) {
          lastRuntimeError = null;
          if (controller.getSnapshot().state === 'error') {
            controller.reset();
          }
        }
        splitBatchNotice = `Set to pages ${nextSlice}.${remainingText}`;
        syncUI();
        rangeInput.focus();
      };

      const syncUI = (): void => {
        const isPng = format === 'image/png';
        formatHelp.textContent = isPng
          ? 'Best for text and documents'
          : 'Smaller file';
        qualityControl.element.hidden = isPng;
        scopeControl.element.hidden = totalPages <= 1;
        rangeGroup.hidden = totalPages <= 1 || pageScope !== 'range';
        unavailableSlot.textContent = '';
        batchWarningSlot.textContent = '';
        splitNoticeSlot.textContent = '';
        errorSlot.textContent = '';
        presetReasonsEl.textContent = '';

        let targetPages: number[] = Array.from(
          { length: totalPages },
          (_, idx) => idx + 1
        );
        let rangeValid = true;
        if (totalPages > 1 && pageScope === 'range') {
          const parsed = parsePageRanges(rangeExpression, totalPages);
          if (!parsed.ok) {
            rangeValid = false;
            targetPages = [];
            const rangeErrAlert = createInlineAlert(parsed.message, 'error');
            rangeErrAlert.id = 'pdf-images-range-error';
            errorSlot.appendChild(rangeErrAlert);
            rangeInput.setAttribute('aria-invalid', 'true');
            rangeInput.setAttribute('aria-describedby', `${rangeHelp.id} ${rangeErrAlert.id}`);
          } else {
            targetPages = Array.from(new Set(parsed.flatPages));
            rangeInput.removeAttribute('aria-invalid');
            rangeInput.setAttribute('aria-describedby', rangeHelp.id);
          }
        } else {
          rangeInput.removeAttribute('aria-invalid');
          rangeInput.setAttribute('aria-describedby', rangeHelp.id);
        }

        const tier = detectDeviceCanvasTier();
        const preflight = preflightPdfToImages(
          pageSizes,
          rangeValid ? targetPages : Array.from({ length: totalPages }, (_, idx) => idx + 1),
          presetId,
          { tier }
        );

        const nonSelectedDisabledLabels: string[] = [];
        const nonSelectedDisabledReasons: string[] = [];
        const nonSelectedExceedingKeys = new Set<string>();
        for (const item of presetItems) {
          const evaluation = preflight.presets.find((entry) => entry.preset.id === item.id);
          const available = evaluation?.available ?? false;
          const isSelected = item.id === presetId;

          item.radio.checked = isSelected;
          item.radio.disabled = !available;

          const indicator = item.label.querySelector<HTMLElement>('[data-preset-indicator]');
          if (indicator) {
            if (!available && isSelected) {
              indicator.className =
                'h-3.5 w-3.5 shrink-0 rounded-full border-2 border-solid border-error bg-transparent';
            } else if (!available) {
              indicator.className =
                'h-3.5 w-3.5 shrink-0 rounded-full border border-dashed border-borderStrong bg-transparent';
            } else if (isSelected) {
              indicator.className =
                'h-3.5 w-3.5 shrink-0 rounded-full border-4 border-solid border-brand bg-surface';
            } else {
              indicator.className =
                'h-3.5 w-3.5 shrink-0 rounded-full border border-solid border-borderStrong bg-surface';
            }
          }

          if (!available) {
            item.label.className = isSelected
              ? 'flex min-h-[40px] cursor-not-allowed items-center justify-center gap-1.5 rounded-[10px] border border-solid border-error bg-errorBg px-2.5 py-2 text-center text-sm font-semibold text-error'
              : 'flex min-h-[40px] cursor-not-allowed items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-borderStrong bg-recessed px-2.5 py-2 text-center text-sm font-medium text-muted';
            if (evaluation?.disabledReason) {
              if (!(rangeValid && isSelected)) {
                nonSelectedDisabledLabels.push(evaluation.preset.label);
                nonSelectedDisabledReasons.push(evaluation.disabledReason);
                nonSelectedExceedingKeys.add(evaluation.exceedingPages.join(','));
              }
            }
          } else {
            item.label.className = isSelected
              ? 'focus-ring-label flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-solid border-brand bg-brandSoft px-2.5 py-2 text-center text-sm font-semibold text-ink'
              : 'focus-ring-label flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-solid border-borderStrong bg-surface px-2.5 py-2 text-center text-sm font-medium text-ink transition-colors hover:bg-recessed';
          }
        }

        if (nonSelectedDisabledReasons.length > 0) {
          presetReasonsEl.hidden = false;
          presetFieldset.setAttribute('aria-describedby', presetReasonsEl.id);
          if (nonSelectedDisabledLabels.length >= 2 && nonSelectedExceedingKeys.size === 1) {
            const singleKey = Array.from(nonSelectedExceedingKeys)[0] ?? '';
            const pageCount = singleKey ? singleKey.split(',').length : 0;
            const pageLabel =
              pageCount === 1
                ? `page ${singleKey}`
                : pageCount > 1
                  ? `pages ${singleKey}`
                  : 'this PDF';
            const li = document.createElement('li');
            li.textContent = `${nonSelectedDisabledLabels.join(' and ')} exceed this device's limit for ${pageLabel}.`;
            presetReasonsEl.appendChild(li);
          } else {
            for (const reason of nonSelectedDisabledReasons) {
              const li = document.createElement('li');
              li.textContent = reason;
              presetReasonsEl.appendChild(li);
            }
          }
        } else {
          presetReasonsEl.hidden = true;
          presetFieldset.removeAttribute('aria-describedby');
        }

        if (rangeValid) {
          const summaryText = formatPdfOutputDimensionsSummary(preflight.selected);
          outputSizeValue.textContent = summaryText;
          outputSizeLive.textContent = `Output size ${summaryText}`;
        } else {
          outputSizeValue.textContent = '—';
        }

        if (rangeValid && !preflight.selected.available) {
          const unavailableAlert = createInlineAlert(
            preflight.selected.disabledReason ??
              `This PDF is too large for ${preflight.selected.preset.label} on this device.`,
            'error'
          );
          if (preflight.highestWorkingPresetId) {
            const fallbackPreset = getPdfImagePreset(preflight.highestWorkingPresetId);
            const contentCol = unavailableAlert.querySelector('span');
            if (contentCol) {
              contentCol.className = 'flex flex-col items-start gap-2';
              const msgText = document.createElement('span');
              msgText.textContent = contentCol.textContent ?? '';
              contentCol.textContent = '';

              const fallbackBtn = document.createElement('button');
              fallbackBtn.type = 'button';
              fallbackBtn.setAttribute('data-pdf-to-images-use-fallback', '');
              fallbackBtn.className = SECONDARY_COMPACT_BTN_CLASS;
              fallbackBtn.textContent = `Use ${fallbackPreset.label}`;
              fallbackBtn.addEventListener('click', () => {
                presetId = fallbackPreset.id;
                clearRuntimeError();
                syncUI();
              });
              contentCol.append(msgText, fallbackBtn);
            }
          }
          unavailableSlot.appendChild(unavailableAlert);
        }

        if (splitBatchNotice) {
          splitNoticeSlot.appendChild(createInlineAlert(splitBatchNotice, 'info'));
        }

        if (rangeValid && preflight.exceedsTotalWarning) {
          batchWarningSlot.appendChild(
            createInlineAlert(
              `This export renders ${formatCount(targetPages.length, 'page')} totaling about ${Math.round(preflight.totalMegapixels)} megapixels (above the 200 MP safe batch guideline).`,
              'warning'
            )
          );
          const btnRow = document.createElement('div');
          btnRow.className = 'flex flex-wrap gap-2';

          const fastEval = preflight.presets.find((entry) => entry.preset.id === 'fast');
          if (presetId !== 'fast' && fastEval?.available) {
            const fastBtn = document.createElement('button');
            fastBtn.type = 'button';
            fastBtn.setAttribute('data-pdf-to-images-use-fast', '');
            fastBtn.className = SECONDARY_COMPACT_BTN_CLASS;
            fastBtn.textContent = 'Use Fast & small';
            fastBtn.addEventListener('click', () => {
              presetId = 'fast';
              clearRuntimeError();
              syncUI();
            });
            btnRow.appendChild(fastBtn);
          }

          if (targetPages.length > 1) {
            const splitBtn = document.createElement('button');
            splitBtn.type = 'button';
            splitBtn.setAttribute('data-pdf-to-images-split-batch', '');
            splitBtn.className = SECONDARY_COMPACT_BTN_CLASS;
            splitBtn.textContent = 'Split batch (page range)';
            const fallbackMid =
              targetPages[Math.max(0, Math.floor(targetPages.length / 2) - 1)] ??
              targetPages[0] ??
              1;
            const suggestedEnd = preflight.recommendedSplitBatchEndPage ?? fallbackMid;
            splitBtn.addEventListener('click', () => applySplitBatch(suggestedEnd, targetPages));
            btnRow.appendChild(splitBtn);
          }

          if (btnRow.childElementCount > 0) {
            batchWarningSlot.appendChild(btnRow);
          }
        }

        if (lastRuntimeError) {
          errorSlot.appendChild(createInlineAlert(lastRuntimeError.message, 'error'));
          const recoveryRow = document.createElement('div');
          recoveryRow.setAttribute('data-pdf-to-images-recovery', '');
          recoveryRow.className = 'flex flex-wrap gap-2';

          if (lastRuntimeError.lowerPresetId) {
            const lowerPreset = getPdfImagePreset(lastRuntimeError.lowerPresetId);
            const lowerBtn = document.createElement('button');
            lowerBtn.type = 'button';
            lowerBtn.setAttribute('data-pdf-to-images-recovery-lower', '');
            lowerBtn.className = SECONDARY_COMPACT_BTN_CLASS;
            lowerBtn.textContent = `Use ${lowerPreset.label}`;
            lowerBtn.addEventListener('click', () => {
              presetId = lowerPreset.id;
              clearRuntimeError();
              syncUI();
            });
            recoveryRow.appendChild(lowerBtn);
          }

          if (lastRuntimeError.canSplitBatch && targetPages.length > 1) {
            const splitBtn = document.createElement('button');
            splitBtn.type = 'button';
            splitBtn.setAttribute('data-pdf-to-images-recovery-split', '');
            splitBtn.className = SECONDARY_COMPACT_BTN_CLASS;
            splitBtn.textContent = 'Split batch (page range)';
            const suggestedEnd =
              targetPages[Math.max(0, Math.floor(targetPages.length / 2) - 1)] ??
              targetPages[0] ??
              1;
            splitBtn.addEventListener('click', () => applySplitBatch(suggestedEnd, targetPages));
            recoveryRow.appendChild(splitBtn);
          }

          if (recoveryRow.childElementCount > 0) {
            errorSlot.appendChild(recoveryRow);
          }
        }

        const isValid = rangeValid && preflight.selected.available;
        submitBtn.disabled = !isValid;
        submitBtn.removeAttribute('aria-busy');

        if (!rangeValid) {
          disabledHint.textContent = 'Enter a valid page range to export.';
          disabledHint.hidden = false;
          submitBtn.setAttribute('aria-describedby', disabledHint.id);
        } else if (!preflight.selected.available) {
          if (preflight.highestWorkingPresetId) {
            const fallbackLabel = getPdfImagePreset(preflight.highestWorkingPresetId).label;
            disabledHint.textContent =
              targetPages.length > 1
                ? `Choose ${fallbackLabel} or a smaller page range to export.`
                : `Choose ${fallbackLabel} to export.`;
          } else {
            disabledHint.textContent =
              targetPages.length > 1
                ? 'Choose a smaller page range to export.'
                : 'No preset fits this page on this device.';
          }
          disabledHint.hidden = false;
          submitBtn.setAttribute('aria-describedby', disabledHint.id);
        } else {
          disabledHint.textContent = '';
          disabledHint.hidden = true;
          submitBtn.removeAttribute('aria-describedby');
        }

        if (!rangeValid) {
          submitBtn.textContent = 'Export images';
        } else {
          const exportCount = targetPages.length;
          submitBtn.textContent =
            exportCount === 1
              ? `Export ${formatCount(1, 'image')}`
              : `Export ${formatCount(exportCount, 'image')} (ZIP)`;
        }
      };

      submitBtn.addEventListener('click', () => {
        if (pageScope === 'range') {
          const parsed = parsePageRanges(rangeExpression, totalPages);
          if (!parsed.ok) return;
        }

        clearRuntimeError();
        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Rendering pages…';

        let caughtError: PdfToImagesError | null = null;

        void controller
          .run(
            {
              file,
              format,
              quality: qualityPercent / 100,
              presetId,
              rangeExpression: pageScope === 'range' ? rangeExpression : undefined,
            },
            async (payload, ctx) => {
              try {
                return await renderPdfToImages(payload, ctx);
              } catch (err: unknown) {
                if (err instanceof PdfToImagesError) {
                  caughtError = err;
                }
                throw err;
              }
            }
          )
          .then((result) => {
            if (!result) {
              const snap = controller.getSnapshot();
              if (snap.state === 'error' && snap.error) {
                if (caughtError) {
                  lastRuntimeError = {
                    message: caughtError.message,
                    lowerPresetId: caughtError.lowerPresetId,
                    canSplitBatch: caughtError.canSplitBatch,
                  };
                } else {
                  lastRuntimeError = {
                    message: snap.error,
                    lowerPresetId: null,
                    canSplitBatch: totalPages > 1,
                  };
                }
              }
              syncUI();
              return;
            }
            lastRuntimeError = null;
            latestResult = result;
            revokeOutputUrl();
            if (!result.isZip) {
              outputPreviewUrl = URL.createObjectURL(result.blob);
              previewImg.src = outputPreviewUrl;
              previewCaption.textContent = 'Exported image preview';
            } else {
              previewCaption.textContent = `Page 1 of original PDF (download ZIP for all ${result.pageCount} images)`;
            }
            renderResultPanel(result);
          });
      });

      actions.append(disabledHint, submitBtn);
      rightCol.append(
        formatGroup,
        qualityControl.element,
        presetFieldset,
        unavailableSlot,
        scopeControl.element,
        rangeGroup,
        splitNoticeSlot,
        batchWarningSlot,
        errorSlot,
        actions,
        changeFileBtn
      );

      syncUI();
    };

    const renderResultPanel = (result: PdfToImagesResult): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-pdf-to-images-result', '');

      const outputFile = new File([result.blob], result.filename, {
        type: result.isZip ? 'application/zip' : result.format,
        lastModified: Date.now(),
      });
      const extLabel = getFormatDisplayLabel(result.format);

      rightCol.appendChild(
        createPdfResultCard({
          title: `Exported ${formatCount(result.pageCount, 'image')}`,
          summaryText: result.isZip
            ? `${formatCount(result.pageCount, `${extLabel} image`)} in ZIP`
            : formatCount(result.pageCount, `${extLabel} image`),
          sizeComparison: `PDF ${formatFileSize(result.originalBytes)} → ${result.isZip ? 'ZIP' : extLabel} ${formatFileSize(result.outputBytes)}`,
          downloadLabel: result.isZip ? 'Download ZIP' : `Download ${extLabel}`,
          outputFile,
          currentToolId: 'pdf-to-images',
          enablePdfHandoff: false,
          enableImageHandoff: !result.isZip,
          onDownload: () => triggerBlobDownload(result.blob, result.filename),
          onEditAgain: () => {
            revokeOutputUrl();
            latestResult = null;
            if (previewThumbUrl) {
              previewImg.src = previewThumbUrl;
              previewCaption.textContent =
                totalPages === 1 ? 'Page 1 preview' : `Page 1 of ${totalPages} preview`;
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
    label: 'Drop PDF anywhere to export images',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'PDF to Images', 'PDF');
      if (picked) {
        void acceptPdfFile(picked);
      }
    },
  });

  renderEmptyState();

  void consumeFileFromHandoff().then((handoffFile) => {
    if (handoffFile) {
      void acceptPdfFile(handoffFile);
    }
  });

  window.addEventListener(
    'pagehide',
    () => {
      cleanupGlobalDrop();
      cleanupWorkbench();
      revokeThumbUrl();
      revokeOutputUrl();
    },
    { once: true }
  );
}
