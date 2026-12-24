import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountFileList, type FileListHandle, type FileListItem } from '../components/file-list.ts';
import { mountGlobalFileDrop } from '../components/global-drop.ts';
import { createPlusIcon } from '../components/icons.ts';
import { createInlineAlert, createPanelActionBar } from '../components/image-workbench.ts';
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
import {
  mergePdfs,
  type MergePdfInput,
  type MergePdfResult,
} from '../operations/pdf/merge.ts';
import { inspectPdfMetadata } from '../operations/pdf/pdf-lib-client.ts';
import { reorderItems } from '../operations/pdf/pdf-math.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFilesFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';
import { formatCount } from '../utils/pluralize.ts';

interface MergeFileEntry {
  id: string;
  file: File;
  pageCount: number;
}

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-merge-pdf-app]');
if (appRoot) {
  mountMergePdfApp(appRoot);
}

function mountMergePdfApp(root: HTMLElement): void {
  const controller = new OperationController<MergePdfInput, MergePdfResult>();

  let nextId = 1;
  let loadToken = 0;
  let entries: MergeFileEntry[] = [];
  let latestResult: MergePdfResult | null = null;
  let inlineErrorMessage: string | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: PdfDropzoneHandle | null = null;
  let fileListHandle: FileListHandle | null = null;

  const cleanupWorkbench = (): void => {
    if (animHandle) {
      animHandle.dispose();
      animHandle = null;
    }
    fileListHandle = null;
  };

  const renderEmptyState = (errorMessage?: string): void => {
    cleanupWorkbench();
    entries = [];
    latestResult = null;
    inlineErrorMessage = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createPdfDropzone({
      heading: 'Drop PDF files here',
      ctaLabel: 'Choose PDFs',
      formatsText: 'PDF files (2 or more to merge)',
      accept: '.pdf,application/pdf',
      multiple: true,
      errorMessage,
      onFiles(files) {
        void acceptPdfFiles(files);
      },
    });
    dropzoneHandle = dropzone;
    root.appendChild(dropzone.element);
  };

  const acceptPdfFiles = async (incoming: File[]): Promise<void> => {
    if (incoming.length === 0) return;

    const token = ++loadToken;
    const added: MergeFileEntry[] = [];
    let firstError: string | null = null;

    for (const file of incoming) {
      try {
        const meta = await inspectPdfMetadata(file);
        if (token !== loadToken) return;
        added.push({
          id: `pdf-${nextId++}`,
          file,
          pageCount: meta.pageCount,
        });
      } catch (error: unknown) {
        if (token !== loadToken) return;
        if (!firstError) {
          firstError =
            error instanceof Error && error.message
              ? error.message
              : "This file couldn't be read. It may be damaged or not really a PDF file. Try exporting it again.";
        }
      }
    }

    if (token !== loadToken) return;

    if (added.length === 0 && entries.length === 0) {
      renderEmptyState(firstError ?? undefined);
      return;
    }

    entries = [...entries, ...added];
    latestResult = null;
    inlineErrorMessage = firstError;
    controller.reset();
    renderWorkbench();
  };

  const renderWorkbench = (): void => {
    if (entries.length === 0) {
      renderEmptyState();
      return;
    }

    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const stageHost = document.createElement('div');
    stageHost.setAttribute('data-merge-stage-host', '');

    const mat = document.createElement('div');
    mat.className =
      'flex flex-col gap-3 rounded-[10px] border border-borderSubtle bg-recessed p-4';

    const headerRow = document.createElement('div');
    headerRow.className = 'flex flex-wrap items-center justify-between gap-2';

    const statsEl = document.createElement('div');
    statsEl.setAttribute('data-merge-stats', '');
    statsEl.className =
      'flex flex-wrap items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const countSpan = document.createElement('span');
    const pagesSpan = document.createElement('span');
    const sizeSpan = document.createElement('span');
    statsEl.append(countSpan, pagesSpan, sizeSpan);

    const addMoreLabel = document.createElement('label');
    addMoreLabel.setAttribute('data-merge-add-more', '');
    addMoreLabel.className =
      'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-borderStrong bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-ground focus-within:outline focus-within:outline-2 focus-within:outline-brand';

    const addMoreInput = document.createElement('input');
    addMoreInput.type = 'file';
    addMoreInput.accept = '.pdf,application/pdf';
    addMoreInput.multiple = true;
    addMoreInput.className = 'sr-only';
    addMoreInput.addEventListener('change', () => {
      const files = addMoreInput.files ? Array.from(addMoreInput.files) : [];
      if (files.length > 0) {
        void acceptPdfFiles(files);
      }
      addMoreInput.value = '';
    });

    addMoreLabel.append(
      addMoreInput,
      createPlusIcon({ size: 20, className: 'h-4 w-4 shrink-0' }),
      document.createTextNode('Add more PDFs')
    );

    headerRow.append(statsEl, addMoreLabel);

    const errorSlot = document.createElement('div');
    errorSlot.setAttribute('data-merge-error-slot', '');

    const listHost = document.createElement('div');

    mat.append(headerRow, errorSlot, listHost);
    leftCol.append(stageHost, mat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-merge-panel', '');
    rightCol.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    let syncSummary: () => void = () => {};

    const toFileListItems = (): FileListItem[] =>
      entries.map((entry) => ({
        id: entry.id,
        file: entry.file,
        kind: 'pdf',
        metaText: formatCount(entry.pageCount, 'page'),
      }));

    fileListHandle = mountFileList(listHost, {
      items: toFileListItems(),
      onReorder(fromIndex, toIndex) {
        entries = reorderItems(entries, fromIndex, toIndex);
        latestResult = null;
        fileListHandle?.update(toFileListItems());
        syncSummary();
      },
      onRemove(id) {
        entries = entries.filter((entry) => entry.id !== id);
        latestResult = null;
        if (entries.length === 0) {
          renderEmptyState();
          return;
        }
        fileListHandle?.update(toFileListItems());
        syncSummary();
      },
    });

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-merge-result');
      addMoreLabel.hidden = false;

      const summaryTitle = document.createElement('h2');
      summaryTitle.className =
        'font-display text-[1.125rem] font-semibold leading-[1.25] text-ink';
      summaryTitle.textContent = 'Merge order';

      const summaryHelp = document.createElement('p');
      summaryHelp.className = 'text-sm text-muted';
      summaryHelp.textContent =
        'Drag files or press Alt + Up/Down arrows on a row to set the page order.';

      const actions = createPanelActionBar();

      const disabledHint = document.createElement('p');
      disabledHint.setAttribute('data-merge-min-hint', '');
      disabledHint.className = 'text-xs text-muted';

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-merge-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';

      const startOverBtn = document.createElement('button');
      startOverBtn.type = 'button';
      startOverBtn.setAttribute('data-merge-start-over', '');
      startOverBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      startOverBtn.textContent = 'Start over';
      startOverBtn.addEventListener('click', () => renderEmptyState());

      submitBtn.addEventListener('click', () => {
        if (entries.length < 2) return;
        inlineErrorMessage = null;
        errorSlot.textContent = '';

        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Merging…';

        void controller
          .run({ files: entries.map((entry) => entry.file) }, mergePdfs)
          .then((result) => {
            if (!result) {
              syncSummary();
              return;
            }
            latestResult = result;
            renderResultPanel(result);
          });
      });

      actions.append(disabledHint, submitBtn, startOverBtn);
      rightCol.append(summaryTitle, summaryHelp, actions);

      syncSummary = (): void => {
        const totalPages = entries.reduce((sum, entry) => sum + entry.pageCount, 0);
        const totalBytes = entries.reduce((sum, entry) => sum + entry.file.size, 0);

        countSpan.textContent = formatCount(entries.length, 'PDF');
        pagesSpan.textContent = formatCount(totalPages, 'page');
        sizeSpan.textContent = formatFileSize(totalBytes);

        errorSlot.textContent = '';
        if (inlineErrorMessage) {
          errorSlot.appendChild(createInlineAlert(inlineErrorMessage, 'error'));
        }

        const needsMore = entries.length < 2;
        submitBtn.disabled = needsMore;
        submitBtn.removeAttribute('aria-busy');
        submitBtn.textContent = `Merge ${formatCount(entries.length, 'PDF')}`;
        disabledHint.textContent = needsMore ? 'Add at least 2 PDFs to merge.' : '';
        disabledHint.hidden = !needsMore;
      };

      syncSummary();
    };

    const renderResultPanel = (result: MergePdfResult): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-merge-result', '');
      addMoreLabel.hidden = true;

      const outputFile = new File([result.blob], result.filename, {
        type: 'application/pdf',
        lastModified: Date.now(),
      });

      rightCol.appendChild(
        createPdfResultCard({
          title: `Merged ${formatCount(result.fileCount, 'PDF')}`,
          summaryText: formatCount(result.totalPages, 'page'),
          sizeComparison: `${formatFileSize(result.totalInputBytes)} → ${formatFileSize(result.outputBytes)}`,
          downloadLabel: 'Download PDF',
          outputFile,
          currentToolId: 'merge-pdf',
          enablePdfHandoff: true,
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
    label: 'Drop PDFs anywhere to add',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      void acceptPdfFiles(files);
    },
  });

  renderEmptyState();

  void consumeFilesFromHandoff().then((handoffFiles) => {
    if (handoffFiles.length > 0) {
      void acceptPdfFiles(handoffFiles);
    }
  });

  window.addEventListener(
    'pagehide',
    () => {
      cleanupGlobalDrop();
      cleanupWorkbench();
    },
    { once: true }
  );
}
