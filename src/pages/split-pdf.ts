import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import {
  createInlineAlert,
  createPanelActionBar,
  createSegmentedControl,
} from '../components/image-workbench.ts';
import {
  mountOperationAnimation,
  type OperationAnimationHandle,
} from '../components/operation-animation.ts';
import {
  mountPdfPageGrid,
  type PdfPageGridHandle,
  type PdfPageItem,
} from '../components/pdf-page-grid.ts';
import {
  createPdfDropzone,
  createPdfResultCard,
  type PdfDropzoneHandle,
} from '../components/pdf-workbench.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import { inspectPdfMetadata } from '../operations/pdf/pdf-lib-client.ts';
import { formatPageRanges, parsePageRanges } from '../operations/pdf/pdf-math.ts';
import {
  splitPdf,
  type SplitPdfInput,
  type SplitPdfMode,
  type SplitPdfResult,
} from '../operations/pdf/split.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';
import { formatCount } from '../utils/pluralize.ts';

const MODE_OPTIONS: ReadonlyArray<{ value: SplitPdfMode; label: string }> = [
  { value: 'single', label: 'One PDF' },
  { value: 'separate-ranges', label: 'Separate' },
  { value: 'every-page', label: 'Every page' },
];

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-split-pdf-app]');
if (appRoot) {
  mountSplitPdfApp(appRoot);
}

function mountSplitPdfApp(root: HTMLElement): void {
  const controller = new OperationController<SplitPdfInput, SplitPdfResult>();

  let loadToken = 0;
  let selectedFile: File | null = null;
  let pdfBytes: Uint8Array | null = null;
  let totalPages = 0;
  let mode: SplitPdfMode = 'single';
  let rangeExpression = '1';
  let selectedIds = new Set<string>();
  let latestResult: SplitPdfResult | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let gridHandle: PdfPageGridHandle | null = null;
  let dropzoneHandle: PdfDropzoneHandle | null = null;

  const cleanupWorkbench = (): void => {
    if (gridHandle) {
      gridHandle.dispose();
      gridHandle = null;
    }
    if (animHandle) {
      animHandle.dispose();
      animHandle = null;
    }
  };

  const renderEmptyState = (errorMessage?: string): void => {
    cleanupWorkbench();
    selectedFile = null;
    pdfBytes = null;
    totalPages = 0;
    mode = 'single';
    rangeExpression = '1';
    selectedIds = new Set();
    latestResult = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createPdfDropzone({
      heading: 'Drop a PDF here',
      ctaLabel: 'Choose a PDF',
      formatsText: 'PDF document',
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

      cleanupWorkbench();
      selectedFile = file;
      pdfBytes = meta.bytes;
      totalPages = meta.pageCount;
      mode = meta.pageCount > 1 ? 'separate-ranges' : 'single';
      rangeExpression = meta.pageCount > 1 ? `1-${meta.pageCount}` : '1';
      selectedIds = new Set(
        Array.from({ length: meta.pageCount }, (_, idx) => `p-${idx + 1}`)
      );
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
    if (!selectedFile || !pdfBytes || totalPages < 1) return;
    const file = selectedFile;
    const bytes = pdfBytes;

    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const stageHost = document.createElement('div');
    stageHost.setAttribute('data-split-stage-host', '');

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
    statsEl.setAttribute('data-split-stats', '');
    statsEl.className =
      'flex items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const pagesEl = document.createElement('span');
    pagesEl.textContent = formatCount(totalPages, 'page');

    const sizeEl = document.createElement('span');
    sizeEl.textContent = formatFileSize(file.size);

    statsEl.append(pagesEl, sizeEl);
    metaRow.append(fileNameEl, statsEl);

    const gridNoticeSlot = document.createElement('div');
    if (totalPages > 100) {
      gridNoticeSlot.appendChild(
        createInlineAlert(
          `This PDF has ${formatCount(totalPages, 'page')}. Processing runs in your browser and may take a moment.`,
          'warning'
        )
      );
    }

    const thumbErrorSlot = document.createElement('div');
    thumbErrorSlot.setAttribute('data-split-thumb-error', '');

    const pageGridHost = document.createElement('div');
    const pageItems: PdfPageItem[] = Array.from({ length: totalPages }, (_, index) => ({
      id: `p-${index + 1}`,
      sourcePageNumber: index + 1,
      rotationDelta: 0,
    }));

    let syncFromRangeChange: () => void = () => {};

    gridHandle = mountPdfPageGrid(pageGridHost, {
      pdfBytes: bytes,
      items: pageItems,
      selectedIds,
      reorderable: false,
      onSelectChange(nextSelected) {
        selectedIds = nextSelected;
        const selectedNumbers = Array.from(nextSelected)
          .map((id) => Number(id.replace('p-', '')))
          .filter((n) => Number.isInteger(n) && n >= 1);
        rangeExpression = formatPageRanges(selectedNumbers);
        gridHandle?.update(pageItems, selectedIds);
        syncFromRangeChange();
      },
      onLoadError(message) {
        thumbErrorSlot.textContent = '';
        thumbErrorSlot.appendChild(createInlineAlert(message, 'error'));
      },
      onLoadErrorClear() {
        thumbErrorSlot.textContent = '';
      },
    });

    mat.append(metaRow, gridNoticeSlot, thumbErrorSlot, pageGridHost);
    leftCol.append(stageHost, mat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-split-panel', '');
    rightCol.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-split-result');
      pageGridHost.hidden = false;

      const modeControl = createSegmentedControl<SplitPdfMode>({
        legend: 'Split mode',
        name: 'split-mode',
        options: MODE_OPTIONS,
        value: mode,
        onChange(nextMode) {
          mode = nextMode;
          syncFromRangeChange();
        },
      });

      const rangeGroup = document.createElement('div');
      rangeGroup.className = 'flex flex-col gap-2';

      const rangeLabel = document.createElement('label');
      rangeLabel.htmlFor = 'split-range-input';
      rangeLabel.className = 'text-sm font-medium text-ink';
      rangeLabel.textContent = 'Page ranges';

      const rangeInput = document.createElement('input');
      rangeInput.id = 'split-range-input';
      rangeInput.type = 'text';
      rangeInput.value = rangeExpression;
      rangeInput.placeholder = '1-3, 5';
      rangeInput.setAttribute('data-split-range-input', '');
      rangeInput.className =
        'w-full rounded-[6px] border border-borderStrong bg-ground px-3 py-2 font-mono text-[0.8125rem] text-ink';

      const rangeHelp = document.createElement('p');
      rangeHelp.id = 'split-range-help';
      rangeHelp.className = 'text-sm text-muted';
      rangeHelp.textContent =
        'Example: 1-3, 5. Click pages on the left or type ranges separated by commas.';
      rangeInput.setAttribute('aria-describedby', rangeHelp.id);

      const errorSlot = document.createElement('div');
      errorSlot.setAttribute('data-split-error', '');

      rangeGroup.append(rangeLabel, rangeInput, rangeHelp);

      const actions = createPanelActionBar();

      const disabledHint = document.createElement('p');
      disabledHint.className = 'text-xs text-error';
      disabledHint.hidden = true;

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-split-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';

      const changeFileBtn = document.createElement('button');
      changeFileBtn.type = 'button';
      changeFileBtn.setAttribute('data-split-change-file', '');
      changeFileBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      changeFileBtn.textContent = 'Choose a different file';
      changeFileBtn.addEventListener('click', () => renderEmptyState());

      const validateAndSync = (syncGridSelection: boolean): void => {
        rangeGroup.hidden = mode === 'every-page';
        if (rangeInput.value !== rangeExpression) {
          rangeInput.value = rangeExpression;
        }
        errorSlot.textContent = '';

        if (mode === 'every-page') {
          submitBtn.disabled = false;
          submitBtn.removeAttribute('aria-busy');
          submitBtn.textContent = totalPages > 1 ? 'Split into ZIP' : 'Split PDF';
          disabledHint.hidden = true;
          return;
        }

        const parsed = parsePageRanges(rangeExpression, totalPages);
        if (!parsed.ok) {
          errorSlot.appendChild(createInlineAlert(parsed.message, 'error'));
          submitBtn.disabled = true;
          disabledHint.textContent = 'Enter a valid page range to continue.';
          disabledHint.hidden = false;
        } else {
          submitBtn.disabled = false;
          submitBtn.removeAttribute('aria-busy');
          submitBtn.textContent =
            mode === 'single'
              ? 'Extract pages'
              : parsed.groups.length > 1
                ? 'Split into ZIP'
                : 'Extract pages';
          disabledHint.hidden = true;

          if (syncGridSelection) {
            selectedIds = new Set(parsed.flatPages.map((p) => `p-${p}`));
            gridHandle?.update(pageItems, selectedIds);
          }
        }
      };

      syncFromRangeChange = (): void => {
        validateAndSync(false);
      };

      rangeInput.addEventListener('input', () => {
        rangeExpression = rangeInput.value;
        validateAndSync(true);
      });

      submitBtn.addEventListener('click', () => {
        if (mode !== 'every-page') {
          const parsed = parsePageRanges(rangeExpression, totalPages);
          if (!parsed.ok) return;
        }

        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Splitting…';

        void controller
          .run(
            {
              file,
              mode,
              rangeExpression,
            },
            splitPdf
          )
          .then((result) => {
            if (!result) {
              validateAndSync(false);
              return;
            }
            latestResult = result;
            renderResultPanel(result);
          });
      });

      actions.append(disabledHint, submitBtn, changeFileBtn);
      rightCol.append(modeControl.element, rangeGroup, errorSlot, actions);
      validateAndSync(false);
    };

    const renderResultPanel = (result: SplitPdfResult): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-split-result', '');
      pageGridHost.hidden = true;

      const outputFile = new File([result.blob], result.filename, {
        type: result.isZip ? 'application/zip' : 'application/pdf',
        lastModified: Date.now(),
      });

      const summaryText = result.isZip
        ? `${formatCount(result.outputCount, 'PDF')} in ZIP (${formatCount(result.totalExtractedPages, 'page')})`
        : formatCount(result.totalExtractedPages, 'page');

      rightCol.appendChild(
        createPdfResultCard({
          title: 'Split PDF',
          summaryText,
          sizeComparison: `${formatFileSize(result.originalBytes)} → ${formatFileSize(result.outputBytes)}`,
          downloadLabel: result.isZip ? 'Download ZIP' : 'Download PDF',
          outputFile,
          currentToolId: 'split-pdf',
          enablePdfHandoff: !result.isZip,
          onDownload: () => triggerBlobDownload(result.blob, result.filename),
          onEditAgain: () => {
            latestResult = null;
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
    label: 'Drop PDF anywhere to split',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Split PDF', 'PDF');
      if (picked) {
        void acceptPdfFile(picked);
      }
    },
  });

  renderEmptyState();

  void consumeFileFromHandoff().then((handoffFile) => {
    if (handoffFile) {
      void acceptPdfFilesSafe(handoffFile);
    }
  });

  async function acceptPdfFilesSafe(file: File): Promise<void> {
    await acceptPdfFile(file);
  }

  window.addEventListener(
    'pagehide',
    () => {
      cleanupGlobalDrop();
      cleanupWorkbench();
    },
    { once: true }
  );
}
