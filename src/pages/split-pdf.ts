import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import { createAlertIcon } from '../components/icons.ts';
import {
  createInlineAlert,
  createPanelActionBar,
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

interface SplitModeOption {
  value: SplitPdfMode;
  title: string;
  description: string;
}

const MODE_OPTIONS: ReadonlyArray<SplitModeOption> = [
  {
    value: 'every-page',
    title: 'One PDF per page',
    description: 'Exports each page as its own PDF inside one ZIP.',
  },
  {
    value: 'single',
    title: 'Extract into one PDF',
    description: 'Combines selected pages into a single PDF file.',
  },
  {
    value: 'separate-ranges',
    title: 'Split by ranges',
    description: 'Creates one PDF per comma-separated range (e.g. 1-2, 3-4).',
  },
];

interface SplitModeCardsHandle {
  element: HTMLFieldSetElement;
  setValue: (next: SplitPdfMode) => void;
}

function createSplitModeCards(options: {
  value: SplitPdfMode;
  onChange: (next: SplitPdfMode) => void;
}): SplitModeCardsHandle {
  let currentValue = options.value;

  const fieldset = document.createElement('fieldset');
  fieldset.className = 'm-0 border-0 p-0';

  const legend = document.createElement('legend');
  legend.className = 'mb-2 text-sm font-medium text-ink';
  legend.textContent = 'Split mode';

  const list = document.createElement('div');
  list.className = 'flex flex-col gap-2';

  const labels: HTMLLabelElement[] = [];
  const radios: HTMLInputElement[] = [];
  const rings: HTMLSpanElement[] = [];
  const dots: HTMLSpanElement[] = [];

  const syncUI = (): void => {
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i];
      const radio = radios[i];
      const ring = rings[i];
      const dot = dots[i];
      if (!label || !radio || !ring || !dot) continue;

      const isSelected = radio.value === currentValue;
      radio.checked = isSelected;
      label.setAttribute('data-selected', String(isSelected));
      label.className = isSelected
        ? 'flex min-h-[44px] cursor-pointer items-start gap-3 rounded-[10px] border border-solid border-brand bg-brandSoft px-3 py-2.5 text-left transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-brand focus-within:outline-offset-2'
        : 'flex min-h-[44px] cursor-pointer items-start gap-3 rounded-[10px] border border-solid border-borderSubtle bg-surface px-3 py-2.5 text-left transition-colors hover:border-borderStrong hover:bg-recessed focus-within:outline focus-within:outline-2 focus-within:outline-brand focus-within:outline-offset-2';
      ring.className = isSelected
        ? 'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 border-solid border-brand bg-surface'
        : 'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 border-solid border-borderStrong bg-surface';
      dot.hidden = !isSelected;
    }
  };

  for (const opt of MODE_OPTIONS) {
    const label = document.createElement('label');
    label.setAttribute('data-segment-value', opt.value);

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'split-mode';
    radio.value = opt.value;
    radio.checked = opt.value === currentValue;
    radio.className = 'sr-only';
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      currentValue = opt.value;
      syncUI();
      options.onChange(opt.value);
    });

    const ring = document.createElement('span');
    ring.setAttribute('aria-hidden', 'true');

    const dot = document.createElement('span');
    dot.className = 'h-2 w-2 rounded-full bg-brand';
    ring.appendChild(dot);

    const textStack = document.createElement('span');
    textStack.className = 'flex min-w-0 flex-col gap-0.5';

    const title = document.createElement('span');
    title.className = 'text-sm font-semibold leading-[1.35] text-ink';
    title.textContent = opt.title;

    const description = document.createElement('span');
    description.className = 'text-xs leading-[1.45] text-muted';
    description.textContent = opt.description;

    textStack.append(title, description);
    label.append(radio, ring, textStack);

    labels.push(label);
    radios.push(radio);
    rings.push(ring);
    dots.push(dot);
    list.appendChild(label);
  }

  fieldset.append(legend, list);
  syncUI();

  return {
    element: fieldset,
    setValue(next: SplitPdfMode): void {
      currentValue = next;
      syncUI();
    },
  };
}

const numberFormatter = new Intl.NumberFormat('en-US');

function createMonoCount(count: number): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'font-mono text-[0.8125rem] font-medium tabular-nums text-ink';
  span.textContent = numberFormatter.format(count);
  return span;
}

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
      mode = meta.pageCount > 1 ? 'every-page' : 'single';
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
      'flex flex-col gap-3 rounded-[10px] border border-solid border-borderSubtle bg-recessed p-4';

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

    let syncModeControl: () => void = () => {};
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
        if (mode === 'every-page') {
          mode = 'single';
          syncModeControl();
        }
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
      'flex flex-col gap-4 rounded-[10px] border border-solid border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-split-result');
      pageGridHost.hidden = false;

      const modeControl = createSplitModeCards({
        value: mode,
        onChange(nextMode) {
          mode = nextMode;
          if (nextMode === 'every-page') {
            selectedIds = new Set(pageItems.map((item) => item.id));
            gridHandle?.update(pageItems, selectedIds);
            validateAndSync(false);
          } else {
            validateAndSync(true);
          }
        },
      });
      syncModeControl = (): void => {
        modeControl.setValue(mode);
      };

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
        'w-full rounded-[6px] border border-solid border-borderStrong bg-ground px-3 py-2 font-mono text-[0.8125rem] text-ink';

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

      const outputPreview = document.createElement('div');
      outputPreview.setAttribute('data-split-output-preview', '');
      outputPreview.setAttribute('aria-live', 'polite');
      outputPreview.setAttribute('role', 'status');

      const disabledHint = document.createElement('p');
      disabledHint.className = 'text-xs text-error';
      disabledHint.hidden = true;

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-split-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border-0 bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';

      const changeFileBtn = document.createElement('button');
      changeFileBtn.type = 'button';
      changeFileBtn.setAttribute('data-split-change-file', '');
      changeFileBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-solid border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      changeFileBtn.textContent = 'Choose a different file';
      changeFileBtn.addEventListener('click', () => renderEmptyState());

      const validateAndSync = (syncGridSelection: boolean): void => {
        rangeGroup.hidden = mode === 'every-page';
        rangeHelp.textContent =
          mode === 'separate-ranges'
            ? 'Each comma-separated range becomes its own PDF (e.g. 1-2, 3-4 creates 2 PDFs).'
            : 'Example: 1-3, 5. Click pages on the left or type ranges separated by commas.';
        if (rangeInput.value !== rangeExpression) {
          rangeInput.value = rangeExpression;
        }
        errorSlot.textContent = '';
        outputPreview.textContent = '';

        if (mode === 'every-page') {
          outputPreview.className = 'rounded-[6px] bg-recessed px-3 py-2 text-sm text-muted';
          outputPreview.hidden = false;
          if (totalPages > 1) {
            outputPreview.append(
              document.createTextNode('Output: '),
              createMonoCount(totalPages),
              document.createTextNode(' separate PDFs in a ZIP')
            );
          } else {
            outputPreview.append(
              document.createTextNode('Output: '),
              createMonoCount(1),
              document.createTextNode(' PDF')
            );
          }
          submitBtn.disabled = false;
          submitBtn.removeAttribute('aria-busy');
          submitBtn.textContent =
            totalPages > 1
              ? `Split into ${numberFormatter.format(totalPages)} PDFs (ZIP)`
              : 'Extract 1 page';
          disabledHint.hidden = true;
          return;
        }

        const parsed = parsePageRanges(rangeExpression, totalPages);
        if (!parsed.ok) {
          outputPreview.hidden = true;
          errorSlot.appendChild(createInlineAlert(parsed.message, 'error'));
          submitBtn.disabled = true;
          disabledHint.textContent = 'Enter a valid page range to continue.';
          disabledHint.hidden = false;
          if (syncGridSelection && selectedIds.size > 0) {
            selectedIds = new Set();
            gridHandle?.update(pageItems, selectedIds);
          }
        } else {
          const count = parsed.flatPages.length;
          if (mode === 'single') {
            outputPreview.className = 'rounded-[6px] bg-recessed px-3 py-2 text-sm text-muted';
            outputPreview.hidden = false;
            outputPreview.append(
              document.createTextNode('Output: '),
              createMonoCount(1),
              document.createTextNode(' PDF with '),
              createMonoCount(count),
              document.createTextNode(` ${count === 1 ? 'page' : 'pages'}`)
            );
            submitBtn.textContent = `Extract ${numberFormatter.format(count)} ${count === 1 ? 'page' : 'pages'} (1 PDF)`;
          } else if (parsed.groups.length > 1) {
            outputPreview.className = 'rounded-[6px] bg-recessed px-3 py-2 text-sm text-muted';
            outputPreview.hidden = false;
            outputPreview.append(
              document.createTextNode('Output: '),
              createMonoCount(parsed.groups.length),
              document.createTextNode(' separate PDFs in a ZIP')
            );
            submitBtn.textContent = `Split into ${numberFormatter.format(parsed.groups.length)} PDFs (ZIP)`;
          } else {
            outputPreview.className =
              'flex items-start gap-2 rounded-[10px] bg-warningBg p-3 text-sm text-warning';
            outputPreview.hidden = false;
            const noticeText = document.createElement('span');
            noticeText.textContent =
              '1 range entered — will create 1 PDF. Use commas (e.g. 1, 2) to split into separate PDFs.';
            outputPreview.append(
              createAlertIcon({ size: 20, className: 'mt-0.5 shrink-0' }),
              noticeText
            );
            submitBtn.textContent = `Extract ${numberFormatter.format(count)} ${count === 1 ? 'page' : 'pages'} (1 PDF)`;
          }

          submitBtn.disabled = false;
          submitBtn.removeAttribute('aria-busy');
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

      actions.append(outputPreview, disabledHint, submitBtn, changeFileBtn);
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
