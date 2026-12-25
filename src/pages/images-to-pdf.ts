import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountFileList, type FileListHandle, type FileListItem } from '../components/file-list.ts';
import { mountGlobalFileDrop } from '../components/global-drop.ts';
import { createPlusIcon } from '../components/icons.ts';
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
  createPdfDropzone,
  createPdfResultCard,
  type PdfDropzoneHandle,
} from '../components/pdf-workbench.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import { isJpegBytes, stripJpegMetadata } from '../operations/image/jpeg-metadata.ts';
import {
  ALLOWED_IMAGE_EXTS,
  ALLOWED_IMAGE_MIMES,
  decodeImageBitmap,
} from '../operations/image/shared.ts';
import {
  imagesToPdf,
  type ImagesToPdfInput,
  type ImagesToPdfResult,
} from '../operations/pdf/images-to-pdf.ts';
import {
  reorderItems,
  type ImageToPdfPagePreset,
} from '../operations/pdf/pdf-math.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { checkCanvasPixelLimit, validateFileType } from '../operations/shared/file-validation.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFilesFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';
import { formatCount } from '../utils/pluralize.ts';

interface ImageEntry {
  id: string;
  file: File;
  width: number;
  height: number;
  thumbnailUrl: string;
}

type MarginPreset = '0' | '24' | '48';

const PAGE_SIZE_OPTIONS: ReadonlyArray<{ value: ImageToPdfPagePreset; label: string }> = [
  { value: 'fit', label: 'Fit image' },
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
];

const MARGIN_OPTIONS: ReadonlyArray<{ value: MarginPreset; label: string }> = [
  { value: '0', label: 'None' },
  { value: '24', label: 'Small' },
  { value: '48', label: 'Medium' },
];

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-images-to-pdf-app]');
if (appRoot) {
  mountImagesToPdfApp(appRoot);
}

function mountImagesToPdfApp(root: HTMLElement): void {
  const controller = new OperationController<ImagesToPdfInput, ImagesToPdfResult>();

  let nextId = 1;
  let loadToken = 0;
  let entries: ImageEntry[] = [];
  let pageSize: ImageToPdfPagePreset = 'fit';
  let marginPreset: MarginPreset = '24';
  let latestResult: ImagesToPdfResult | null = null;
  let inlineErrorMessage: string | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: PdfDropzoneHandle | null = null;
  let fileListHandle: FileListHandle | null = null;

  const revokeEntryThumbnails = (items: readonly ImageEntry[]): void => {
    for (const entry of items) {
      URL.revokeObjectURL(entry.thumbnailUrl);
    }
  };

  const cleanupWorkbench = (): void => {
    if (animHandle) {
      animHandle.dispose();
      animHandle = null;
    }
    fileListHandle = null;
  };

  const renderEmptyState = (errorMessage?: string): void => {
    loadToken += 1;
    cleanupWorkbench();
    revokeEntryThumbnails(entries);
    entries = [];
    latestResult = null;
    inlineErrorMessage = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createPdfDropzone({
      heading: 'Drop images here',
      ctaLabel: 'Choose images',
      formatsText: 'JPG, PNG, or WebP',
      accept: '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp',
      multiple: true,
      errorMessage,
      onFiles(files) {
        void acceptImageFiles(files);
      },
    });
    dropzoneHandle = dropzone;
    root.appendChild(dropzone.element);
  };

  const acceptImageFiles = async (incoming: File[]): Promise<void> => {
    if (incoming.length === 0) return;

    const token = ++loadToken;
    const candidates: Array<{ id: string; file: File; width: number; height: number }> = [];
    let firstError: string | null = null;

    for (const file of incoming) {
      const typeCheck = validateFileType(file, ALLOWED_IMAGE_MIMES, ALLOWED_IMAGE_EXTS);
      if (!typeCheck.ok) {
        if (!firstError) firstError = typeCheck.message;
        continue;
      }

      const rawBytes = new Uint8Array(await file.arrayBuffer());
      if (token !== loadToken) return;

      if (isJpegBytes(rawBytes)) {
        const stripped = stripJpegMetadata(rawBytes, { keepOrientationExif: false });
        if (stripped) {
          candidates.push({
            id: `img-${nextId++}`,
            file,
            width: stripped.uprightWidth,
            height: stripped.uprightHeight,
          });
          continue;
        }
      }

      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await decodeImageBitmap(file);
        if (token !== loadToken) return;

        const pixelCheck = checkCanvasPixelLimit(bitmap.width, bitmap.height);
        if (!pixelCheck.ok) {
          if (!firstError) firstError = pixelCheck.message;
          continue;
        }

        candidates.push({
          id: `img-${nextId++}`,
          file,
          width: bitmap.width,
          height: bitmap.height,
        });
      } catch (error: unknown) {
        if (token !== loadToken) return;
        if (!firstError) {
          firstError =
            error instanceof Error && error.message
              ? error.message
              : "This file couldn't be read. It may be damaged or not really an image file. Try exporting it again.";
        }
      } finally {
        bitmap?.close();
      }
    }

    if (token !== loadToken) return;

    if (candidates.length === 0 && entries.length === 0) {
      renderEmptyState(firstError ?? undefined);
      return;
    }

    const added: ImageEntry[] = candidates.map((candidate) => ({
      ...candidate,
      thumbnailUrl: URL.createObjectURL(candidate.file),
    }));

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
    stageHost.setAttribute('data-images-to-pdf-stage-host', '');

    const mat = document.createElement('div');
    mat.className =
      'flex flex-col gap-3 rounded-[10px] border border-borderSubtle bg-recessed p-4';

    const headerRow = document.createElement('div');
    headerRow.className = 'flex flex-wrap items-center justify-between gap-2';

    const statsEl = document.createElement('div');
    statsEl.setAttribute('data-images-to-pdf-stats', '');
    statsEl.className =
      'flex flex-wrap items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

    const countSpan = document.createElement('span');
    const sizeSpan = document.createElement('span');
    statsEl.append(countSpan, sizeSpan);

    const addMoreLabel = document.createElement('label');
    addMoreLabel.setAttribute('data-images-to-pdf-add-more', '');
    addMoreLabel.className =
      'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-borderStrong bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-ground focus-within:outline focus-within:outline-2 focus-within:outline-brand';

    const addMoreInput = document.createElement('input');
    addMoreInput.type = 'file';
    addMoreInput.accept = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';
    addMoreInput.multiple = true;
    addMoreInput.className = 'sr-only';
    addMoreInput.addEventListener('change', () => {
      const files = addMoreInput.files ? Array.from(addMoreInput.files) : [];
      if (files.length > 0) {
        void acceptImageFiles(files);
      }
      addMoreInput.value = '';
    });

    addMoreLabel.append(
      addMoreInput,
      createPlusIcon({ size: 20, className: 'h-4 w-4 shrink-0' }),
      document.createTextNode('Add more images')
    );

    headerRow.append(statsEl, addMoreLabel);

    const errorSlot = document.createElement('div');
    errorSlot.setAttribute('data-images-to-pdf-error', '');

    const listHost = document.createElement('div');

    mat.append(headerRow, errorSlot, listHost);
    leftCol.append(stageHost, mat);

    const rightCol = document.createElement('aside');
    rightCol.setAttribute('data-images-to-pdf-panel', '');
    rightCol.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    let syncStats: () => void = () => {};

    const toFileListItems = (): FileListItem[] =>
      entries.map((entry) => ({
        id: entry.id,
        file: entry.file,
        kind: 'image',
        metaText: `${entry.width} × ${entry.height}`,
        thumbnailUrl: entry.thumbnailUrl,
      }));

    fileListHandle = mountFileList(listHost, {
      items: toFileListItems(),
      onReorder(fromIndex, toIndex) {
        entries = reorderItems(entries, fromIndex, toIndex);
        latestResult = null;
        fileListHandle?.update(toFileListItems());
        syncStats();
      },
      onRemove(id) {
        const removed = entries.find((entry) => entry.id === id);
        if (removed) {
          URL.revokeObjectURL(removed.thumbnailUrl);
        }
        entries = entries.filter((entry) => entry.id !== id);
        latestResult = null;
        if (entries.length === 0) {
          renderEmptyState();
          return;
        }
        fileListHandle?.update(toFileListItems());
        syncStats();
      },
    });

    const renderSettingsPanel = (): void => {
      rightCol.textContent = '';
      rightCol.removeAttribute('data-images-to-pdf-result');
      addMoreLabel.hidden = false;

      const pageControl = createSegmentedControl<ImageToPdfPagePreset>({
        legend: 'Page size',
        name: 'images-pdf-page-size',
        options: PAGE_SIZE_OPTIONS,
        value: pageSize,
        onChange(nextSize) {
          pageSize = nextSize;
          syncUI();
        },
      });

      const marginControl = createSegmentedControl<MarginPreset>({
        legend: 'Page margin',
        name: 'images-pdf-margin',
        options: MARGIN_OPTIONS,
        value: marginPreset,
        onChange(nextMargin) {
          marginPreset = nextMargin;
        },
      });

      const orderNote = document.createElement('p');
      orderNote.className = 'text-sm text-muted';
      orderNote.textContent =
        'Portrait and landscape photos keep their upright orientation automatically.';

      const actions = createPanelActionBar();

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.setAttribute('data-images-to-pdf-submit', '');
      submitBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';
      submitBtn.textContent = 'Create PDF';

      const startOverBtn = document.createElement('button');
      startOverBtn.type = 'button';
      startOverBtn.setAttribute('data-images-to-pdf-start-over', '');
      startOverBtn.className =
        'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      startOverBtn.textContent = 'Start over';
      startOverBtn.addEventListener('click', () => renderEmptyState());

      const syncUI = (): void => {
        marginControl.element.hidden = pageSize === 'fit';
        submitBtn.disabled = entries.length < 1;
        submitBtn.removeAttribute('aria-busy');
        submitBtn.textContent = 'Create PDF';
      };

      submitBtn.addEventListener('click', () => {
        if (entries.length < 1) return;
        inlineErrorMessage = null;
        errorSlot.textContent = '';

        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Building PDF…';

        void controller
          .run(
            {
              files: entries.map((entry) => entry.file),
              pageSize,
              marginPt: pageSize === 'fit' ? 0 : Number(marginPreset),
            },
            imagesToPdf
          )
          .then((result) => {
            if (!result) {
              syncUI();
              return;
            }
            latestResult = result;
            renderResultPanel(result);
          });
      });

      actions.append(submitBtn, startOverBtn);
      rightCol.append(pageControl.element, marginControl.element, orderNote, actions);
      syncUI();
    };

    const renderResultPanel = (result: ImagesToPdfResult): void => {
      rightCol.textContent = '';
      rightCol.setAttribute('data-images-to-pdf-result', '');
      addMoreLabel.hidden = true;

      const outputFile = new File([result.blob], result.filename, {
        type: 'application/pdf',
        lastModified: Date.now(),
      });

      rightCol.appendChild(
        createPdfResultCard({
          title: 'Created PDF',
          summaryText: formatCount(result.pageCount, 'page'),
          sizeComparison: `${formatFileSize(result.totalInputBytes)} → ${formatFileSize(result.outputBytes)}`,
          downloadLabel: 'Download PDF',
          outputFile,
          currentToolId: 'images-to-pdf',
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

    syncStats = (): void => {
      const totalBytes = entries.reduce((sum, entry) => sum + entry.file.size, 0);
      countSpan.textContent = formatCount(entries.length, 'image');
      sizeSpan.textContent = formatFileSize(totalBytes);
      errorSlot.textContent = '';
      if (inlineErrorMessage) {
        errorSlot.appendChild(createInlineAlert(inlineErrorMessage, 'error'));
      }
    };

    syncStats();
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
    label: 'Drop images anywhere to add',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      void acceptImageFiles(files);
    },
  });

  renderEmptyState();

  void consumeFilesFromHandoff().then((handoffFiles) => {
    if (handoffFiles.length > 0) {
      void acceptImageFiles(handoffFiles);
    }
  });

  window.addEventListener(
    'pagehide',
    () => {
      loadToken += 1;
      cleanupGlobalDrop();
      cleanupWorkbench();
      revokeEntryThumbnails(entries);
      entries = [];
    },
    { once: true }
  );
}
