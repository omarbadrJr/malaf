import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { openConfirmDialog } from '../components/dialog.ts';
import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import {
  createExtractIcon,
  createRotateLeftIcon,
  createRotateRightIcon,
  createTrashIcon,
} from '../components/icons.ts';
import {
  bindHistoryShortcuts,
  createHistoryToolbar,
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
import { showToast } from '../components/toast.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import { HistoryStack } from '../operations/image/image-math.ts';
import { inspectPdfMetadata } from '../operations/pdf/pdf-lib-client.ts';
import { normalizeRotation, reorderItems } from '../operations/pdf/pdf-math.ts';
import {
  buildReorderedPdf,
  extractSelectedPagesPdf,
  type ReorderPdfInput,
  type ReorderPdfResult,
} from '../operations/pdf/reorder.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';
import { formatCount } from '../utils/pluralize.ts';

function pagesEqual(a: readonly PdfPageItem[], b: readonly PdfPageItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const itemA = a[i];
    const itemB = b[i];
    if (
      !itemA ||
      !itemB ||
      itemA.id !== itemB.id ||
      itemA.sourcePageNumber !== itemB.sourcePageNumber ||
      itemA.rotationDelta !== itemB.rotationDelta
    ) {
      return false;
    }
  }
  return true;
}

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-reorder-pdf-app]');
if (appRoot) {
  mountReorderPdfApp(appRoot);
}

function mountReorderPdfApp(root: HTMLElement): void {
  const controller = new OperationController<ReorderPdfInput, ReorderPdfResult>();

  let loadToken = 0;
  let selectedFile: File | null = null;
  let pdfBytes: Uint8Array | null = null;
  let originalPageCount = 0;
  let history: HistoryStack<PdfPageItem[]> | null = null;
  let currentPages: PdfPageItem[] = [];
  let selectedIds = new Set<string>();
  let latestResult: ReorderPdfResult | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let gridHandle: PdfPageGridHandle | null = null;
  let dropzoneHandle: PdfDropzoneHandle | null = null;
  let unbindShortcuts: (() => void) | null = null;

  const cleanupWorkbench = (): void => {
    if (gridHandle) {
      gridHandle.dispose();
      gridHandle = null;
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
    selectedFile = null;
    pdfBytes = null;
    originalPageCount = 0;
    history = null;
    currentPages = [];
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

      const initialPages: PdfPageItem[] = Array.from(
        { length: meta.pageCount },
        (_, index) => ({
          id: `p-${index + 1}`,
          sourcePageNumber: index + 1,
          rotationDelta: 0,
        })
      );

      cleanupWorkbench();
      selectedFile = file;
      pdfBytes = meta.bytes;
      originalPageCount = meta.pageCount;
      history = new HistoryStack(initialPages);
      currentPages = structuredClone(initialPages);
      selectedIds = new Set();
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
    if (!selectedFile || !pdfBytes || !history) return;
    const file = selectedFile;
    const bytes = pdfBytes;
    const historyStack = history;

    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const stageHost = document.createElement('div');
    stageHost.setAttribute('data-reorder-stage-host', '');

    // Unified sticky organizer bar hosting session history and selection actions
    const stickyBar = document.createElement('div');
    stickyBar.setAttribute('data-reorder-sticky-bar', '');
    stickyBar.className =
      'sticky top-14 z-10 flex flex-col gap-2 rounded-[10px] border border-solid border-borderSubtle bg-surface p-2.5';
    stickyBar.style.boxShadow = 'var(--shadow-float)';

    // Selection action row shown inside the sticky bar while pages are selected
    const selectionToolbar = document.createElement('div');
    selectionToolbar.setAttribute('data-reorder-toolbar', '');
    selectionToolbar.className =
      'flex flex-wrap items-center justify-between gap-2 border-t border-0 border-solid border-borderSubtle pt-2';
    selectionToolbar.hidden = true;

    const selectedCountEl = document.createElement('span');
    selectedCountEl.setAttribute('data-reorder-selected-count', '');
    selectedCountEl.className =
      'px-1.5 font-mono text-[0.8125rem] font-semibold tabular-nums text-ink';

    const toolbarBtns = document.createElement('div');
    toolbarBtns.className = 'flex flex-wrap items-center gap-1.5';

    const compactBtnClass =
      'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-solid border-borderStrong bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-recessed';

    const rotLeftBtn = document.createElement('button');
    rotLeftBtn.type = 'button';
    rotLeftBtn.setAttribute('data-reorder-op', 'rotate-left');
    rotLeftBtn.className = compactBtnClass;
    rotLeftBtn.append(
      createRotateLeftIcon({ size: 20, className: 'h-4 w-4' }),
      document.createTextNode('Rotate left')
    );

    const rotRightBtn = document.createElement('button');
    rotRightBtn.type = 'button';
    rotRightBtn.setAttribute('data-reorder-op', 'rotate-right');
    rotRightBtn.className = compactBtnClass;
    rotRightBtn.append(
      createRotateRightIcon({ size: 20, className: 'h-4 w-4' }),
      document.createTextNode('Rotate right')
    );

    const extractBtn = document.createElement('button');
    extractBtn.type = 'button';
    extractBtn.setAttribute('data-reorder-op', 'extract');
    extractBtn.className = compactBtnClass;
    extractBtn.append(
      createExtractIcon({ size: 20, className: 'h-4 w-4' }),
      document.createTextNode('Extract')
    );

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.setAttribute('data-reorder-op', 'delete');
    deleteBtn.className =
      'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-solid border-error bg-surface px-3 text-xs font-semibold text-error transition-colors hover:bg-errorBg';
    deleteBtn.append(
      createTrashIcon({ size: 20, className: 'h-4 w-4' }),
      document.createTextNode('Delete')
    );

    const clearSelBtn = document.createElement('button');
    clearSelBtn.type = 'button';
    clearSelBtn.setAttribute('data-reorder-op', 'clear');
    clearSelBtn.className =
      'inline-flex h-8 cursor-pointer items-center rounded-[6px] border-0 bg-transparent px-2.5 text-xs font-medium text-muted transition-colors hover:bg-recessed hover:text-ink';
    clearSelBtn.textContent = 'Clear';

    toolbarBtns.append(rotLeftBtn, rotRightBtn, extractBtn, deleteBtn, clearSelBtn);
    selectionToolbar.append(selectedCountEl, toolbarBtns);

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
    statsEl.setAttribute('data-reorder-stats', '');
    statsEl.className =
      'flex items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const pagesEl = document.createElement('span');
    const sizeEl = document.createElement('span');
    sizeEl.textContent = formatFileSize(file.size);
    statsEl.append(pagesEl, sizeEl);
    metaRow.append(fileNameEl, statsEl);

    const alertSlot = document.createElement('div');
    alertSlot.setAttribute('data-reorder-alert', '');
    if (originalPageCount > 100) {
      alertSlot.appendChild(
        createInlineAlert(
          `This PDF has ${formatCount(originalPageCount, 'page')}. Processing runs in your browser and may take a moment.`,
          'warning'
        )
      );
    }

    let syncAllUI: () => void = () => {};

    const commitPages = (nextPages: PdfPageItem[], announcement?: string): void => {
      currentPages = nextPages;
      if (!pagesEqual(historyStack.current, nextPages)) {
        historyStack.push(nextPages);
      }
      // Keep only IDs that still exist
      const validIds = new Set(nextPages.map((p) => p.id));
      selectedIds = new Set(Array.from(selectedIds).filter((id) => validIds.has(id)));
      gridHandle?.update(currentPages, selectedIds);
      syncAllUI();
      if (announcement) {
        historyToolbar.announce(announcement);
      }
    };

    const applyHistoryAction = (kind: 'undo' | 'redo' | 'revert'): void => {
      if (latestResult) return;
      const next =
        kind === 'undo'
          ? historyStack.undo()
          : kind === 'redo'
            ? historyStack.redo()
            : historyStack.revert();
      if (!next) return;
      currentPages = next;
      const validIds = new Set(next.map((p) => p.id));
      selectedIds = new Set(Array.from(selectedIds).filter((id) => validIds.has(id)));
      gridHandle?.update(currentPages, selectedIds);
      syncAllUI();
      historyToolbar.announce(
        kind === 'undo'
          ? 'Undid last page change.'
          : kind === 'redo'
            ? 'Redid page change.'
            : 'Reverted to original page order.'
      );
    };

    const historyToolbar = createHistoryToolbar({
      onUndo: () => applyHistoryAction('undo'),
      onRedo: () => applyHistoryAction('redo'),
      onRevert: () => applyHistoryAction('revert'),
    });
    historyToolbar.element.classList.remove('border-t', 'border-borderSubtle', 'pt-2.5');
    for (const btn of historyToolbar.element.querySelectorAll<HTMLButtonElement>(
      '[data-history-undo], [data-history-redo]'
    )) {
      btn.classList.add('border-solid');
    }
    const revertBtn = historyToolbar.element.querySelector<HTMLButtonElement>(
      '[data-history-revert]'
    );
    if (revertBtn) {
      revertBtn.classList.add('border-0', 'bg-transparent');
    }

    unbindShortcuts = bindHistoryShortcuts({
      onUndo: () => applyHistoryAction('undo'),
      onRedo: () => applyHistoryAction('redo'),
    });

    const pageGridHost = document.createElement('div');
    gridHandle = mountPdfPageGrid(pageGridHost, {
      pdfBytes: bytes,
      items: currentPages,
      selectedIds,
      reorderable: true,
      onSelectChange(nextSelected) {
        selectedIds = nextSelected;
        alertSlot.textContent = '';
        gridHandle?.update(currentPages, selectedIds);
        syncAllUI();
      },
      onReorder(fromIndex, toIndex) {
        commitPages(reorderItems(currentPages, fromIndex, toIndex));
      },
      onLoadError(message) {
        alertSlot.textContent = '';
        alertSlot.appendChild(createInlineAlert(message, 'error'));
      },
    });

    const rotateSelected = (delta: 90 | -90): void => {
      if (selectedIds.size === 0) return;
      alertSlot.textContent = '';
      const next = currentPages.map((item) =>
        selectedIds.has(item.id)
          ? { ...item, rotationDelta: normalizeRotation(item.rotationDelta, delta) }
          : item
      );
      commitPages(
        next,
        `Rotated ${formatCount(selectedIds.size, 'page')}.`
      );
    };

    rotLeftBtn.addEventListener('click', () => rotateSelected(-90));
    rotRightBtn.addEventListener('click', () => rotateSelected(90));
    clearSelBtn.addEventListener('click', () => {
      selectedIds = new Set();
      gridHandle?.update(currentPages, selectedIds);
      syncAllUI();
    });

    extractBtn.addEventListener('click', () => {
      if (selectedIds.size === 0) return;
      const selectedSpecs = currentPages
        .filter((item) => selectedIds.has(item.id))
        .map((item) => ({
          sourcePageNumber: item.sourcePageNumber,
          rotationDelta: item.rotationDelta,
        }));
      if (selectedSpecs.length === 0) return;

      extractBtn.disabled = true;
      void controller
        .run({ file, pages: selectedSpecs }, extractSelectedPagesPdf)
        .then((res) => {
          extractBtn.disabled = false;
          if (!res) return;
          triggerBlobDownload(res.blob, res.filename);
          showToast(`Downloaded ${res.filename}`);
          controller.reset();
        });
    });

    deleteBtn.addEventListener('click', () => {
      if (selectedIds.size === 0) return;
      const remaining = currentPages.length - selectedIds.size;
      if (remaining < 1) {
        alertSlot.textContent = '';
        alertSlot.appendChild(createInlineAlert('A PDF must keep at least one page.', 'error'));
        return;
      }

      const count = selectedIds.size;
      void openConfirmDialog({
        title: 'Delete selected pages?',
        message: `Delete ${formatCount(count, 'page')}? This can't be undone.`,
        confirmLabel: 'Delete pages',
        cancelLabel: 'Cancel',
        destructive: true,
      }).then((confirmed) => {
        if (!confirmed) return;
        const next = currentPages.filter((item) => !selectedIds.has(item.id));
        selectedIds = new Set();
        commitPages(next, `Deleted ${formatCount(count, 'page')}.`);
      });
    });

    stickyBar.append(historyToolbar.element, selectionToolbar);
    mat.append(metaRow, alertSlot, pageGridHost);
    leftCol.append(stageHost, stickyBar, mat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-reorder-panel', '');
    rightCol.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    let syncPanelSummary: () => void = () => {};

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-reorder-result');
      pageGridHost.hidden = false;
      stickyBar.hidden = false;
      historyToolbar.element.hidden = false;

      const title = document.createElement('h2');
      title.className = 'font-display text-[1.125rem] font-semibold text-ink';
      title.textContent = 'Page organizer';

      const help = document.createElement('p');
      help.className = 'text-sm text-muted';
      help.textContent =
        'Click pages or press Space to select for rotation, extraction, or deletion. Drag or use Alt + Arrow keys to reorder.';

      const changeSummary = document.createElement('p');
      changeSummary.setAttribute('data-reorder-change-summary', '');
      changeSummary.className = 'font-mono text-[0.8125rem] tabular-nums text-ink';

      const actions = createPanelActionBar();

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-reorder-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';
      submitBtn.textContent = 'Save PDF';

      const changeFileBtn = document.createElement('button');
      changeFileBtn.type = 'button';
      changeFileBtn.setAttribute('data-reorder-change-file', '');
      changeFileBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      changeFileBtn.textContent = 'Choose a different file';
      changeFileBtn.addEventListener('click', () => renderEmptyState());

      submitBtn.addEventListener('click', () => {
        if (currentPages.length < 1) return;
        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Saving PDF…';

        void controller
          .run(
            {
              file,
              pages: currentPages.map((item) => ({
                sourcePageNumber: item.sourcePageNumber,
                rotationDelta: item.rotationDelta,
              })),
            },
            buildReorderedPdf
          )
          .then((result) => {
            if (!result) {
              submitBtn.disabled = false;
              submitBtn.removeAttribute('aria-busy');
              submitBtn.textContent = 'Save PDF';
              return;
            }
            latestResult = result;
            renderResultPanel(result);
          });
      });

      actions.append(submitBtn, changeFileBtn);
      rightCol.append(title, help, changeSummary, actions);

      syncPanelSummary = (): void => {
        const rotatedCount = currentPages.filter((p) => p.rotationDelta !== 0).length;
        const deletedCount = Math.max(0, originalPageCount - currentPages.length);
        changeSummary.textContent = `${formatCount(currentPages.length, 'page')} kept (${rotatedCount} rotated, ${deletedCount} deleted)`;
      };

      syncPanelSummary();
    };

    const renderResultPanel = (result: ReorderPdfResult): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-reorder-result', '');
      stickyBar.hidden = true;
      selectionToolbar.hidden = true;
      historyToolbar.element.hidden = true;
      pageGridHost.hidden = true;

      const outputFile = new File([result.blob], result.filename, {
        type: 'application/pdf',
        lastModified: Date.now(),
      });

      rightCol.appendChild(
        createPdfResultCard({
          title: 'Updated PDF',
          summaryText: `${result.originalPageCount} → ${formatCount(result.outputPageCount, 'page')}`,
          sizeComparison: `${formatFileSize(result.originalBytes)} → ${formatFileSize(result.outputBytes)}`,
          downloadLabel: 'Download PDF',
          outputFile,
          currentToolId: 'reorder-pdf',
          enablePdfHandoff: true,
          onDownload: () => triggerBlobDownload(result.blob, result.filename),
          onEditAgain: () => {
            latestResult = null;
            controller.reset();
            renderSettingsPanel();
            syncAllUI();
          },
          onStartOver: () => renderEmptyState(),
        })
      );
    };

    syncAllUI = (): void => {
      pagesEl.textContent =
        currentPages.length === originalPageCount
          ? formatCount(currentPages.length, 'page')
          : `${originalPageCount} → ${formatCount(currentPages.length, 'page')}`;

      historyToolbar.update({
        canUndo: historyStack.canUndo,
        canRedo: historyStack.canRedo,
        canRevert: historyStack.canRevert,
      });

      selectionToolbar.hidden = Boolean(latestResult) || selectedIds.size === 0;
      selectedCountEl.textContent = `${selectedIds.size} selected`;
      syncPanelSummary();
    };

    if (latestResult) {
      renderResultPanel(latestResult);
    } else {
      renderSettingsPanel();
      syncAllUI();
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
    label: 'Drop PDF anywhere to organize pages',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Reorder & Rotate', 'PDF');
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
    },
    { once: true }
  );
}
