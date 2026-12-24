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
import { parsePageRanges } from '../operations/pdf/pdf-math.ts';
import {
  renderPdfToImages,
  type PdfImageExportFormat,
  type PdfToImagesInput,
  type PdfToImagesResult,
} from '../operations/pdf/pdf-to-images.ts';
import {
  destroyPdfJsDocument,
  openPdfJsDocument,
  renderPdfPageThumbnailUrl,
} from '../operations/pdf/pdfjs-client.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';
import { formatCount } from '../utils/pluralize.ts';

type PageScope = 'all' | 'range';
type ScaleOption = '1' | '1.5' | '2';

const FORMAT_OPTIONS: ReadonlyArray<{ value: PdfImageExportFormat; label: string }> = [
  { value: 'image/png', label: 'PNG' },
  { value: 'image/jpeg', label: 'JPEG' },
];

const SCALE_OPTIONS: ReadonlyArray<{ value: ScaleOption; label: string }> = [
  { value: '1', label: '1×' },
  { value: '1.5', label: '1.5×' },
  { value: '2', label: '2×' },
];

const SCOPE_OPTIONS: ReadonlyArray<{ value: PageScope; label: string }> = [
  { value: 'all', label: 'All pages' },
  { value: 'range', label: 'Page range' },
];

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
  let previewThumbUrl: string | null = null;
  let outputPreviewUrl: string | null = null;
  let format: PdfImageExportFormat = 'image/png';
  let qualityPercent = 90;
  let scaleOption: ScaleOption = '1.5';
  let pageScope: PageScope = 'all';
  let rangeExpression = '1';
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
      try {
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
      previewThumbUrl = firstThumbUrl;
      rangeExpression = meta.pageCount > 1 ? `1-${meta.pageCount}` : '1';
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
      'flex flex-col gap-3 rounded-[10px] border border-borderSubtle bg-recessed p-4';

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
    previewImg.className = 'max-h-[360px] max-w-full object-contain';

    const previewCaption = document.createElement('p');
    previewCaption.className = 'text-xs text-muted';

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
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-pdf-to-images-result');

      const formatControl = createSegmentedControl<PdfImageExportFormat>({
        legend: 'Image format',
        name: 'pdf-images-format',
        options: FORMAT_OPTIONS,
        value: format,
        onChange(nextFormat) {
          format = nextFormat;
          syncUI();
        },
      });

      const qualityControl = createQualityControl({
        id: 'pdf-images-quality',
        value: qualityPercent,
        helpText: 'Applies to JPEG exports. Higher quality yields sharper text.',
        onChange(pct) {
          qualityPercent = pct;
        },
      });

      const pngNote = createInlineAlert(
        'PNG export preserves sharp text and diagrams without lossy compression.',
        'info'
      );

      const scaleControl = createSegmentedControl<ScaleOption>({
        legend: 'Resolution scale',
        name: 'pdf-images-scale',
        options: SCALE_OPTIONS,
        value: scaleOption,
        onChange(nextScale) {
          scaleOption = nextScale;
        },
      });

      const scopeControl = createSegmentedControl<PageScope>({
        legend: 'Pages',
        name: 'pdf-images-scope',
        options: SCOPE_OPTIONS,
        value: pageScope,
        onChange(nextScope) {
          pageScope = nextScope;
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
        'w-full rounded-[6px] border border-borderStrong bg-ground px-3 py-2 font-mono text-[0.8125rem] text-ink';
      rangeInput.addEventListener('input', () => {
        rangeExpression = rangeInput.value;
        syncUI();
      });

      rangeGroup.append(rangeLabel, rangeInput);

      const errorSlot = document.createElement('div');
      errorSlot.setAttribute('data-pdf-to-images-error', '');

      const actions = createPanelActionBar();

      const disabledHint = document.createElement('p');
      disabledHint.className = 'text-xs text-error';
      disabledHint.hidden = true;

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-pdf-to-images-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';

      const changeFileBtn = document.createElement('button');
      changeFileBtn.type = 'button';
      changeFileBtn.setAttribute('data-pdf-to-images-change-file', '');
      changeFileBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      changeFileBtn.textContent = 'Choose a different file';
      changeFileBtn.addEventListener('click', () => renderEmptyState());

      const syncUI = (): void => {
        const isPng = format === 'image/png';
        qualityControl.element.hidden = isPng;
        pngNote.hidden = !isPng;
        rangeGroup.hidden = pageScope !== 'range';
        errorSlot.textContent = '';

        let exportCount = totalPages;
        let isValid = true;
        if (pageScope === 'range') {
          const parsed = parsePageRanges(rangeExpression, totalPages);
          if (!parsed.ok) {
            isValid = false;
            errorSlot.appendChild(createInlineAlert(parsed.message, 'error'));
          } else {
            exportCount = new Set(parsed.flatPages).size;
          }
        }

        submitBtn.disabled = !isValid;
        submitBtn.removeAttribute('aria-busy');
        disabledHint.textContent = isValid ? '' : 'Enter a valid page range to export.';
        disabledHint.hidden = isValid;
        submitBtn.textContent =
          exportCount === 1
            ? `Export ${formatCount(1, 'image')}`
            : `Export ${formatCount(exportCount, 'image')} (ZIP)`;
      };

      submitBtn.addEventListener('click', () => {
        if (pageScope === 'range') {
          const parsed = parsePageRanges(rangeExpression, totalPages);
          if (!parsed.ok) return;
        }

        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Rendering pages…';

        void controller
          .run(
            {
              file,
              format,
              quality: qualityPercent / 100,
              scale: Number(scaleOption),
              rangeExpression: pageScope === 'range' ? rangeExpression : undefined,
            },
            renderPdfToImages
          )
          .then((result) => {
            if (!result) {
              syncUI();
              return;
            }
            latestResult = result;
            revokeOutputUrl();
            if (!result.isZip) {
              outputPreviewUrl = URL.createObjectURL(result.blob);
              previewImg.src = outputPreviewUrl;
              previewCaption.textContent = 'Exported image preview';
            }
            renderResultPanel(result);
          });
      });

      actions.append(disabledHint, submitBtn, changeFileBtn);
      rightCol.append(
        formatControl.element,
        qualityControl.element,
        pngNote,
        scaleControl.element,
        scopeControl.element,
        rangeGroup,
        errorSlot,
        actions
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
          sizeComparison: `${formatFileSize(result.originalBytes)} → ${formatFileSize(result.outputBytes)}`,
          downloadLabel: result.isZip ? 'Download ZIP' : `Download ${extLabel}`,
          outputFile,
          currentToolId: 'pdf-to-images',
          enablePdfHandoff: false,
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
