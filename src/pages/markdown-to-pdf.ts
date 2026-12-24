import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import type { PDFDocumentProxy } from 'pdfjs-dist';
import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import { createCloseIcon, createPlusIcon } from '../components/icons.ts';
import {
  createBackgroundColorControl,
  createInlineAlert,
  createPanelActionBar,
  createSegmentedControl,
} from '../components/image-workbench.ts';
import {
  createMarkdownDropzone,
  createMarkdownResultCard,
  type MarkdownDropzoneHandle,
} from '../components/markdown-workbench.ts';
import {
  mountOperationAnimation,
  type OperationAnimationHandle,
} from '../components/operation-animation.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import { convertMarkdownToPdf } from '../operations/markdown/markdown-to-pdf.ts';
import type {
  MarkdownToPdfInput,
  MarkdownToPdfOptions,
  MarkdownToPdfResult,
  PdfFontScale,
  PdfMarginPreset,
  PdfPageSize,
} from '../operations/markdown/markdown-types.ts';
import {
  buildMarkdownOutputFilename,
  computeTextStats,
  isSafePreviewImageUrl,
  normalizeHexColor,
  readTextFileSafely,
} from '../operations/markdown/markdown-utils.ts';
import {
  destroyPdfJsDocument,
  openPdfJsDocument,
  renderPdfPageToCanvas,
} from '../operations/pdf/pdfjs-client.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';

type ViewMode = 'preview' | 'edit';

const MAX_INITIAL_PREVIEW_PAGES = 12;
const MAX_LOCAL_IMAGE_BYTES = 20 * 1024 * 1024;
const ALLOWED_LOCAL_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'] as const;
const ALLOWED_LOCAL_IMAGE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
] as const;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Could not read ${file.name}.`));
      }
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function isSupportedLocalImageFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (ALLOWED_LOCAL_IMAGE_MIMES.some((m) => m === type)) return true;
  const lowerName = file.name.toLowerCase();
  return ALLOWED_LOCAL_IMAGE_EXTS.some((ext) => lowerName.endsWith(ext));
}

const PAGE_SIZE_OPTIONS: ReadonlyArray<{ value: PdfPageSize; label: string }> = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
];

const MARGIN_OPTIONS: ReadonlyArray<{ value: PdfMarginPreset; label: string }> = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'normal', label: 'Normal' },
  { value: 'wide', label: 'Wide' },
];

const SCALE_OPTIONS: ReadonlyArray<{ value: PdfFontScale; label: string }> = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'large', label: 'Large' },
];

const PAGE_SIZE_PT_LABELS: Readonly<Record<PdfPageSize, string>> = {
  a4: 'A4 (595 × 842 pt)',
  letter: 'Letter (612 × 792 pt)',
};

function rgbChannelsToHex(r: number, g: number, b: number): string {
  const toHex = (n: number): string => n.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

const PAPER_COLOR_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: 'White', value: rgbChannelsToHex(255, 255, 255) },
  { label: 'Warm', value: rgbChannelsToHex(251, 248, 241) },
  { label: 'Cream', value: rgbChannelsToHex(253, 246, 227) },
  { label: 'Dark', value: rgbChannelsToHex(28, 26, 23) },
];

function filenameStem(rawName: string | undefined): string {
  return buildMarkdownOutputFilename(rawName, 'document', 'pdf').replace(/\.pdf$/i, '');
}

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-markdown-to-pdf-app]');
if (appRoot) {
  mountMarkdownToPdfApp(appRoot);
}

function mountMarkdownToPdfApp(root: HTMLElement): void {
  const controller = new OperationController<MarkdownToPdfInput, MarkdownToPdfResult>();

  let loadToken = 0;
  let previewToken = 0;
  let previewAbort: AbortController | null = null;
  let previewDebounceTimer: number | null = null;
  let sourceName: string | undefined;
  let outputStem = 'document';
  let markdownText = '';
  let viewMode: ViewMode = 'preview';
  let pageSize: PdfPageSize = 'a4';
  let margins: PdfMarginPreset = 'normal';
  let fontScale: PdfFontScale = 'standard';
  let includePageNumbers = true;
  let backgroundColor = rgbChannelsToHex(255, 255, 255);
  let showAllPreviewPages = false;
  let previewPageCount = 0;
  const attachedImages = new Map<string, string>();
  let latestResult: MarkdownToPdfResult | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: MarkdownDropzoneHandle | null = null;
  let activePreviewDoc: PDFDocumentProxy | null = null;
  let activePreviewCanvases: HTMLCanvasElement[] = [];

  const getLocalImagesRecord = (): Record<string, string> | undefined =>
    attachedImages.size > 0 ? Object.fromEntries(attachedImages) : undefined;

  const clearPreviewCanvasesAndDoc = (): void => {
    for (const canvas of activePreviewCanvases) {
      canvas.width = 0;
      canvas.height = 0;
    }
    activePreviewCanvases = [];

    if (activePreviewDoc) {
      const stale = activePreviewDoc;
      activePreviewDoc = null;
      void destroyPdfJsDocument(stale);
    }
  };

  const cleanupWorkbench = (): void => {
    if (previewDebounceTimer !== null) {
      window.clearTimeout(previewDebounceTimer);
      previewDebounceTimer = null;
    }
    if (previewAbort) {
      previewAbort.abort();
      previewAbort = null;
    }
    clearPreviewCanvasesAndDoc();
    if (animHandle) {
      animHandle.dispose();
      animHandle = null;
    }
  };

  window.addEventListener('pagehide', cleanupWorkbench);

  const renderEmptyState = (errorMessage?: string): void => {
    cleanupWorkbench();
    sourceName = undefined;
    outputStem = 'document';
    markdownText = '';
    showAllPreviewPages = false;
    previewPageCount = 0;
    attachedImages.clear();
    latestResult = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createMarkdownDropzone({
      heading: 'Drop a Markdown file here',
      ctaLabel: 'Choose a .md file',
      formatsText: 'Markdown (.md, .markdown) up to 5 MB',
      accept: '.md,.markdown,text/markdown,text/x-markdown',
      pasteButtonLabel: 'Paste or type Markdown',
      errorMessage,
      onFile(file) {
        void acceptMarkdownFile(file);
      },
      onPasteMode() {
        sourceName = 'document.md';
        outputStem = 'document';
        markdownText = '# Notes\n\nWrite or paste Markdown here, then choose **Convert to PDF**.';
        viewMode = 'edit';
        showAllPreviewPages = false;
        latestResult = null;
        controller.reset();
        renderWorkbench(true);
      },
    });
    dropzoneHandle = dropzone;
    root.appendChild(dropzone.element);
  };

  const acceptMarkdownFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const token = ++loadToken;
    try {
      const content = await readTextFileSafely(file, 'Markdown');
      if (token !== loadToken) return;
      cleanupWorkbench();
      sourceName = file.name;
      outputStem = filenameStem(file.name);
      markdownText = content;
      viewMode = 'preview';
      showAllPreviewPages = false;
      latestResult = null;
      controller.reset();
      renderWorkbench(false);
    } catch (error: unknown) {
      if (token !== loadToken) return;
      const msg =
        error instanceof Error && error.message
          ? error.message
          : "This file couldn't be read. It may be damaged or not really a Markdown file. Try exporting it again.";
      renderEmptyState(msg);
    }
  };

  const renderWorkbench = (focusTextarea: boolean): void => {
    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const mat = document.createElement('section');
    mat.className =
      'flex min-h-[60vh] flex-col rounded-[14px] border border-borderSubtle bg-recessed p-4 sm:p-5';

    const matHeader = document.createElement('div');
    matHeader.className = 'mb-3 flex flex-wrap items-center justify-between gap-3';

    const fileMeta = document.createElement('div');
    fileMeta.className = 'min-w-0';

    const fileLabel = document.createElement('p');
    fileLabel.className = 'm-0 truncate text-sm font-semibold text-ink';

    const statsLine = document.createElement('p');
    statsLine.className = 'm-0 font-mono text-[0.8125rem] tabular-nums text-muted';

    const updateHeaderMeta = (): void => {
      const resolvedPdfName = buildMarkdownOutputFilename(
        outputStem.trim() || sourceName,
        'document',
        'pdf'
      );
      fileLabel.textContent = resolvedPdfName;
      fileLabel.title = resolvedPdfName;

      const stats = computeTextStats(markdownText);
      const nf = new Intl.NumberFormat('en-US');
      const parts = [
        `${nf.format(stats.words)} words`,
        formatFileSize(stats.bytes),
      ];
      if (previewPageCount > 0) {
        parts.push(
          `${nf.format(previewPageCount)} ${previewPageCount === 1 ? 'page' : 'pages'}`
        );
      }
      statsLine.textContent = parts.join(', ');
    };
    updateHeaderMeta();

    fileMeta.append(fileLabel, statsLine);

    const headerRight = document.createElement('div');
    headerRight.className = 'flex flex-wrap items-center gap-2';

    const updatingPill = document.createElement('span');
    updatingPill.setAttribute('data-md-pdf-preview-updating', '');
    updatingPill.className =
      'rounded-full border border-borderSubtle bg-surface px-2.5 py-1 text-xs font-medium text-muted';
    updatingPill.textContent = 'Updating preview…';
    updatingPill.hidden = true;

    const viewSwitch = createSegmentedControl<ViewMode>({
      legend: 'View mode',
      name: 'md-pdf-view',
      options: [
        { value: 'edit', label: 'Markdown' },
        { value: 'preview', label: 'Preview' },
      ],
      value: viewMode,
      onChange(next) {
        viewMode = next;
        syncPaneVisibility();
      },
    });
    const legendEl = viewSwitch.element.querySelector('legend');
    if (legendEl) {
      legendEl.className = 'sr-only';
    }
    viewSwitch.element.className = 'w-44 shrink-0 border-0 p-0 m-0';

    headerRight.append(updatingPill, viewSwitch.element);
    matHeader.append(fileMeta, headerRight);

    const sourceArea = document.createElement('textarea');
    sourceArea.setAttribute('data-md-pdf-source', '');
    sourceArea.setAttribute('aria-label', 'Markdown source text');
    sourceArea.spellcheck = false;
    sourceArea.value = markdownText;
    sourceArea.placeholder = 'Write or paste Markdown here…';
    sourceArea.className =
      'min-h-[54vh] w-full flex-1 resize-y rounded-[10px] border border-borderStrong bg-surface p-4 font-mono text-[0.875rem] leading-[1.6] text-ink';

    const previewPane = document.createElement('div');
    previewPane.setAttribute('data-md-pdf-preview', '');
    previewPane.className = 'flex min-h-[54vh] w-full flex-1 flex-col gap-4';

    const statusAnnouncement = document.createElement('p');
    statusAnnouncement.className = 'sr-only';
    statusAnnouncement.setAttribute('aria-live', 'polite');

    const buildCurrentOptions = (): MarkdownToPdfOptions => ({
      pageSize,
      margins,
      fontScale,
      includePageNumbers,
      backgroundColor,
      outputFilename: outputStem.trim() || undefined,
    });

    const renderPaginatedPdfPreview = async (): Promise<void> => {
      const token = ++previewToken;
      if (previewAbort) {
        previewAbort.abort();
      }
      const ac = new AbortController();
      previewAbort = ac;

      if (!markdownText.trim()) {
        updatingPill.hidden = true;
        clearPreviewCanvasesAndDoc();
        previewPageCount = 0;
        updateHeaderMeta();
        previewPane.textContent = '';
        const emptyCard = document.createElement('div');
        emptyCard.className =
          'rounded-[10px] border border-borderSubtle bg-surface p-5 text-sm text-muted';
        emptyCard.textContent =
          'Switch to the Markdown tab to write or paste content.';
        previewPane.appendChild(emptyCard);
        return;
      }

      updatingPill.hidden = false;

      let nextDoc: PDFDocumentProxy | null = null;
      const nextCanvases: HTMLCanvasElement[] = [];

      try {
        const res = await convertMarkdownToPdf(
          {
            markdown: markdownText,
            sourceName,
            options: buildCurrentOptions(),
            localImages: getLocalImagesRecord(),
          },
          {
            signal: ac.signal,
            reportProgress() {},
          }
        );
        if (token !== previewToken || ac.signal.aborted) return;

        const pdfBytes = new Uint8Array(await res.blob.arrayBuffer());
        if (token !== previewToken || ac.signal.aborted) return;

        nextDoc = await openPdfJsDocument(pdfBytes);
        if (token !== previewToken || ac.signal.aborted) {
          await destroyPdfJsDocument(nextDoc);
          return;
        }

        const totalPages = nextDoc.numPages;
        const limit = showAllPreviewPages
          ? totalPages
          : Math.min(MAX_INITIAL_PREVIEW_PAGES, totalPages);

        const nextChildren: HTMLElement[] = [];

        if (
          res.skippedExternalImageCount > 0 ||
          res.mermaidFallbackCount > 0 ||
          res.substitutedGlyphCount > 0
        ) {
          const notes: string[] = [];
          if (res.skippedExternalImageCount > 0) {
            notes.push(
              'External or unattached image links were replaced with placeholders so PDF generation stays offline.'
            );
          }
          if (res.mermaidFallbackCount > 0) {
            notes.push(
              'Some Mermaid diagrams could not be rendered and were exported as code blocks.'
            );
          }
          if (res.substitutedGlyphCount > 0) {
            notes.push(
              'PDF export uses built-in standard Latin fonts; characters outside Latin-1 were replaced so the document builds cleanly.'
            );
          }
          nextChildren.push(createInlineAlert(notes.join(' '), 'warning'));
        }

        const nf = new Intl.NumberFormat('en-US');
        for (let p = 1; p <= limit; p += 1) {
          if (token !== previewToken || ac.signal.aborted) {
            for (const c of nextCanvases) {
              c.width = 0;
              c.height = 0;
            }
            await destroyPdfJsDocument(nextDoc);
            return;
          }

          const rendered = await renderPdfPageToCanvas(nextDoc, p, {
            maxEdge: 900,
            backgroundColor,
          });
          if (token !== previewToken || ac.signal.aborted) {
            rendered.canvas.width = 0;
            rendered.canvas.height = 0;
            for (const c of nextCanvases) {
              c.width = 0;
              c.height = 0;
            }
            await destroyPdfJsDocument(nextDoc);
            return;
          }

          rendered.canvas.className =
            'mx-auto block h-auto w-full max-w-[680px] rounded-[6px] border border-borderStrong';
          nextCanvases.push(rendered.canvas);

          const figure = document.createElement('figure');
          figure.setAttribute('data-pdf-preview-page', String(p));
          figure.className =
            'm-0 flex flex-col gap-3 rounded-[10px] border border-borderSubtle bg-surface p-3 sm:p-4';

          const caption = document.createElement('figcaption');
          caption.className =
            'flex flex-wrap items-center justify-between gap-2 text-xs';

          const pageNumEl = document.createElement('span');
          pageNumEl.className =
            'font-mono text-[0.8125rem] font-medium tabular-nums text-ink';
          pageNumEl.textContent = `Page ${nf.format(p)} of ${nf.format(totalPages)}`;

          const dimsEl = document.createElement('span');
          dimsEl.className = 'font-mono text-[0.8125rem] tabular-nums text-muted';
          dimsEl.textContent = PAGE_SIZE_PT_LABELS[pageSize];

          caption.append(pageNumEl, dimsEl);
          figure.append(caption, rendered.canvas);
          nextChildren.push(figure);
        }

        if (totalPages > MAX_INITIAL_PREVIEW_PAGES && !showAllPreviewPages) {
          const expandBtn = document.createElement('button');
          expandBtn.type = 'button';
          expandBtn.setAttribute('data-pdf-preview-show-all', '');
          expandBtn.className =
            'h-10 self-center cursor-pointer rounded-[10px] border border-solid border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed';
          expandBtn.textContent = `Show all ${nf.format(totalPages)} pages`;
          expandBtn.addEventListener('click', () => {
            showAllPreviewPages = true;
            void renderPaginatedPdfPreview();
          });
          nextChildren.push(expandBtn);
        }

        clearPreviewCanvasesAndDoc();
        activePreviewDoc = nextDoc;
        activePreviewCanvases = nextCanvases;
        previewPageCount = totalPages;
        updateHeaderMeta();
        previewPane.replaceChildren(...nextChildren);
        updatingPill.hidden = true;
        statusAnnouncement.textContent = `Preview updated: ${nf.format(totalPages)} ${totalPages === 1 ? 'page' : 'pages'}.`;
      } catch (error: unknown) {
        if (nextDoc) {
          await destroyPdfJsDocument(nextDoc);
        }
        for (const c of nextCanvases) {
          c.width = 0;
          c.height = 0;
        }
        if (token !== previewToken || ac.signal.aborted) return;
        updatingPill.hidden = true;
        const msg =
          error instanceof Error && error.message
            ? error.message
            : "Couldn't render the live PDF preview.";
        previewPane.replaceChildren(createInlineAlert(msg, 'error'));
      }
    };

    const schedulePreviewRender = (delayMs = 0): void => {
      if (previewDebounceTimer !== null) {
        window.clearTimeout(previewDebounceTimer);
        previewDebounceTimer = null;
      }
      if (viewMode !== 'preview') {
        return;
      }
      if (delayMs <= 0) {
        void renderPaginatedPdfPreview();
        return;
      }
      previewDebounceTimer = window.setTimeout(() => {
        previewDebounceTimer = null;
        void renderPaginatedPdfPreview();
      }, delayMs);
    };

    const syncPaneVisibility = (): void => {
      const showEdit = viewMode === 'edit';
      sourceArea.hidden = !showEdit;
      previewPane.hidden = showEdit;
      if (!showEdit) {
        schedulePreviewRender(0);
      } else {
        updatingPill.hidden = true;
      }
    };

    mat.append(matHeader, sourceArea, previewPane);

    const stageHost = document.createElement('div');
    animHandle = mountOperationAnimation(stageHost, {
      controller,
      force2D: true,
      hideWhenIdle: true,
    });

    leftCol.append(mat, stageHost);

    const panel = document.createElement('aside');
    panel.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5';

    const errorSlot = document.createElement('div');
    errorSlot.setAttribute('data-md-pdf-error', '');

    const settingsBody = document.createElement('div');
    settingsBody.className = 'flex flex-col gap-5';

    const resultSlot = document.createElement('div');
    resultSlot.setAttribute('data-md-pdf-result', '');
    resultSlot.className = 'flex flex-col gap-3';
    resultSlot.hidden = true;

    const filenameFieldWrap = document.createElement('div');
    filenameFieldWrap.className = 'flex flex-col gap-1.5';
    const filenameLabel = document.createElement('label');
    filenameLabel.htmlFor = 'md-pdf-filename';
    filenameLabel.className = 'text-sm font-medium text-ink';
    filenameLabel.textContent = 'Output filename';

    const filenameRow = document.createElement('div');
    filenameRow.className = 'flex items-center gap-1.5';
    const filenameInput = document.createElement('input');
    filenameInput.id = 'md-pdf-filename';
    filenameInput.type = 'text';
    filenameInput.setAttribute('data-md-pdf-filename-input', '');
    filenameInput.placeholder = 'document';
    filenameInput.value = outputStem;
    filenameInput.className =
      'h-10 min-w-0 flex-1 rounded-[6px] border border-borderStrong bg-ground px-3 text-sm text-ink';

    const filenameExt = document.createElement('span');
    filenameExt.className = 'font-mono text-[0.8125rem] text-muted';
    filenameExt.textContent = '.pdf';

    const filenameHelp = document.createElement('p');
    filenameHelp.id = 'md-pdf-filename-help';
    filenameHelp.className = 'm-0 text-sm text-muted';
    filenameHelp.textContent =
      'Sets the downloaded .pdf filename and PDF metadata title.';
    filenameInput.setAttribute('aria-describedby', filenameHelp.id);

    filenameInput.addEventListener('input', () => {
      outputStem = filenameInput.value;
      latestResult = null;
      updateHeaderMeta();
    });
    filenameRow.append(filenameInput, filenameExt);
    filenameFieldWrap.append(filenameLabel, filenameRow, filenameHelp);

    const onSettingChanged = (delayMs = 0): void => {
      latestResult = null;
      showAllPreviewPages = false;
      if (viewMode !== 'preview') {
        viewMode = 'preview';
        viewSwitch.setValue('preview');
        sourceArea.hidden = true;
        previewPane.hidden = false;
      }
      schedulePreviewRender(delayMs);
    };

    const pageSizeControl = createSegmentedControl<PdfPageSize>({
      legend: 'Page size',
      name: 'md-pdf-page-size',
      options: PAGE_SIZE_OPTIONS,
      value: pageSize,
      onChange(next) {
        pageSize = next;
        onSettingChanged(0);
      },
    });

    const marginControl = createSegmentedControl<PdfMarginPreset>({
      legend: 'Margins',
      name: 'md-pdf-margins',
      options: MARGIN_OPTIONS,
      value: margins,
      onChange(next) {
        margins = next;
        onSettingChanged(0);
      },
    });

    const scaleControl = createSegmentedControl<PdfFontScale>({
      legend: 'Text size',
      name: 'md-pdf-scale',
      options: SCALE_OPTIONS,
      value: fontScale,
      onChange(next) {
        fontScale = next;
        onSettingChanged(0);
      },
    });

    const bgWrap = document.createElement('div');
    bgWrap.className = 'flex flex-col gap-2.5';

    const presetRow = document.createElement('div');
    presetRow.setAttribute('data-md-pdf-bg-presets', '');
    presetRow.className = 'flex flex-wrap items-center gap-1.5';

    const presetButtons: Array<{ btn: HTMLButtonElement; value: string }> = [];
    const syncPresetPressed = (): void => {
      const normalized = normalizeHexColor(backgroundColor);
      for (const item of presetButtons) {
        const active = item.value === normalized;
        item.btn.setAttribute('aria-pressed', String(active));
        item.btn.className = active
          ? 'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-solid border-brand bg-brandSoft px-2.5 text-xs font-semibold text-ink'
          : 'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-solid border-borderStrong bg-ground px-2.5 text-xs font-medium text-ink transition-colors hover:bg-recessed';
      }
    };

    const bgControl = createBackgroundColorControl({
      id: 'md-pdf-bg-color',
      value: backgroundColor,
      label: 'Page background',
      helpText: 'Adjusts PDF paper color and automatically balances text contrast.',
      onChange(hex, commit) {
        backgroundColor = normalizeHexColor(hex);
        syncPresetPressed();
        onSettingChanged(commit ? 0 : 180);
      },
    });

    for (const preset of PAPER_COLOR_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-md-pdf-bg-preset', preset.value);
      const swatch = document.createElement('span');
      swatch.setAttribute('aria-hidden', 'true');
      swatch.className = 'h-3 w-3 shrink-0 rounded-full border border-borderStrong';
      swatch.style.backgroundColor = preset.value;
      btn.append(swatch, document.createTextNode(preset.label));
      btn.addEventListener('click', () => {
        backgroundColor = preset.value;
        bgControl.setValue(preset.value);
        syncPresetPressed();
        onSettingChanged(0);
      });
      presetButtons.push({ btn, value: preset.value });
      presetRow.appendChild(btn);
    }
    syncPresetPressed();
    bgWrap.append(bgControl.element, presetRow);

    const localImagesWrap = document.createElement('div');
    localImagesWrap.setAttribute('data-md-pdf-local-images', '');
    localImagesWrap.className = 'flex flex-col gap-2';

    const localImagesHeader = document.createElement('div');
    localImagesHeader.className = 'flex items-center justify-between gap-2';

    const localImagesLabel = document.createElement('span');
    localImagesLabel.className = 'text-sm font-medium text-ink';
    localImagesLabel.textContent = 'Local images';

    const localImagesCount = document.createElement('span');
    localImagesCount.className = 'font-mono text-[0.8125rem] tabular-nums text-muted';
    localImagesCount.hidden = true;

    localImagesHeader.append(localImagesLabel, localImagesCount);

    const attachLabel = document.createElement('label');
    attachLabel.className =
      'inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-solid border-borderStrong bg-surface px-3 text-sm font-medium text-ink transition-colors hover:bg-recessed focus-within:outline focus-within:outline-2 focus-within:outline-brand focus-within:outline-offset-2';

    const attachInput = document.createElement('input');
    attachInput.type = 'file';
    attachInput.multiple = true;
    attachInput.accept = 'image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif';
    attachInput.setAttribute('data-md-pdf-local-images-input', '');
    attachInput.className = 'sr-only';

    const localImagesHelp = document.createElement('p');
    localImagesHelp.id = 'md-pdf-local-images-help';
    localImagesHelp.className = 'm-0 text-sm text-muted';
    localImagesHelp.textContent =
      'Match relative paths like ./diagram.png in your Markdown. External links stay offline.';
    attachInput.setAttribute('aria-describedby', localImagesHelp.id);

    attachLabel.append(
      attachInput,
      createPlusIcon({ size: 20, className: 'h-4 w-4 shrink-0' }),
      document.createTextNode('Attach local images')
    );

    const chipList = document.createElement('ul');
    chipList.setAttribute('data-md-pdf-local-images-list', '');
    chipList.className = 'm-0 flex list-none flex-wrap gap-1.5 p-0';
    chipList.hidden = true;

    const renderLocalImageChips = (): void => {
      const count = attachedImages.size;
      localImagesCount.hidden = count === 0;
      localImagesCount.textContent = `${count}`;
      chipList.hidden = count === 0;
      chipList.textContent = '';

      for (const name of attachedImages.keys()) {
        const li = document.createElement('li');
        li.setAttribute('data-md-pdf-local-image-chip', '');
        li.className =
          'inline-flex max-w-full items-center gap-1 rounded-[6px] border border-solid border-borderSubtle bg-recessed pl-2.5 pr-1 text-xs font-medium text-ink';

        const nameEl = document.createElement('span');
        nameEl.className = 'max-w-[180px] truncate';
        nameEl.textContent = name;
        nameEl.title = name;

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.setAttribute('data-md-pdf-local-image-remove', name);
        removeBtn.setAttribute('aria-label', `Remove ${name}`);
        removeBtn.className =
          'inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-muted transition-colors hover:bg-surface hover:text-ink';
        removeBtn.appendChild(createCloseIcon({ size: 20, className: 'h-3.5 w-3.5' }));
        removeBtn.addEventListener('click', () => {
          attachedImages.delete(name);
          latestResult = null;
          renderLocalImageChips();
          statusAnnouncement.textContent = `Removed ${name}.`;
          schedulePreviewRender(0);
        });

        li.append(nameEl, removeBtn);
        chipList.appendChild(li);
      }
    };

    attachInput.addEventListener('change', () => {
      const files = Array.from(attachInput.files ?? []);
      attachInput.value = '';
      if (files.length === 0) return;

      void (async () => {
        const rejected: string[] = [];
        let addedCount = 0;
        for (const file of files) {
          if (!isSupportedLocalImageFile(file)) {
            rejected.push(`${file.name} (use PNG, JPG, WebP, or GIF)`);
            continue;
          }
          if (file.size > MAX_LOCAL_IMAGE_BYTES) {
            rejected.push(`${file.name} (larger than 20 MB)`);
            continue;
          }
          try {
            const dataUrl = await readFileAsDataUrl(file);
            if (!isSafePreviewImageUrl(dataUrl)) {
              rejected.push(`${file.name} (unreadable image data)`);
              continue;
            }
            attachedImages.set(file.name, dataUrl);
            addedCount += 1;
          } catch {
            rejected.push(`${file.name} (could not be read)`);
          }
        }

        errorSlot.textContent = '';
        if (rejected.length > 0) {
          errorSlot.appendChild(
            createInlineAlert(
              `Skipped ${rejected.join(', ')}.`,
              'error'
            )
          );
        }

        if (addedCount > 0) {
          latestResult = null;
          renderLocalImageChips();
          statusAnnouncement.textContent = `Attached ${addedCount} local ${addedCount === 1 ? 'image' : 'images'}.`;
          schedulePreviewRender(0);
        }
      })();
    });

    renderLocalImageChips();
    localImagesWrap.append(localImagesHeader, attachLabel, localImagesHelp, chipList);

    const pageNumbersWrap = document.createElement('label');
    pageNumbersWrap.className =
      'flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink';
    const pageNumbersCheck = document.createElement('input');
    pageNumbersCheck.type = 'checkbox';
    pageNumbersCheck.setAttribute('data-md-pdf-page-numbers', '');
    pageNumbersCheck.checked = includePageNumbers;
    pageNumbersCheck.className = 'h-4 w-4 accent-brand';
    pageNumbersCheck.addEventListener('change', () => {
      includePageNumbers = pageNumbersCheck.checked;
      onSettingChanged(0);
    });
    pageNumbersWrap.append(
      pageNumbersCheck,
      document.createTextNode('Show page numbers in footer')
    );

    const emptyHint = document.createElement('p');
    emptyHint.className = 'm-0 text-sm text-muted';
    emptyHint.textContent = 'Enter Markdown text before creating a PDF.';

    const actionBar = createPanelActionBar();
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-md-pdf-submit', '');
    submitBtn.className =
      'h-10 w-full cursor-pointer rounded-[10px] border-0 bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';
    submitBtn.textContent = 'Convert to PDF';

    const syncSubmitAvailability = (): void => {
      const hasContent = markdownText.trim().length > 0;
      submitBtn.disabled = !hasContent;
      emptyHint.hidden = hasContent;
    };

    sourceArea.addEventListener('input', () => {
      markdownText = sourceArea.value;
      latestResult = null;
      showAllPreviewPages = false;
      updateHeaderMeta();
      syncSubmitAvailability();
    });

    const runConversion = async (): Promise<void> => {
      if (!markdownText.trim()) return;
      errorSlot.textContent = '';
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.textContent = 'Building PDF…';

      const res = await controller.run(
        {
          markdown: markdownText,
          sourceName,
          options: buildCurrentOptions(),
          localImages: getLocalImagesRecord(),
        },
        convertMarkdownToPdf
      );

      submitBtn.removeAttribute('aria-busy');
      submitBtn.textContent = 'Convert to PDF';
      syncSubmitAvailability();

      const snap = controller.getSnapshot();
      if (snap.state === 'error' && snap.error) {
        errorSlot.appendChild(createInlineAlert(snap.error, 'error'));
        return;
      }

      if (!res) return;

      latestResult = res;
      const warnings: string[] = [];
      if (res.substitutedGlyphCount > 0) {
        warnings.push(
          'PDF export uses built-in standard Latin fonts; characters outside Latin-1 were replaced so the document builds cleanly.'
        );
      }
      if (res.skippedExternalImageCount > 0) {
        warnings.push(
          'External or unattached image links were replaced with placeholders so PDF generation stays offline.'
        );
      }
      if (res.mermaidFallbackCount > 0) {
        warnings.push(
          'Some Mermaid diagrams could not be rendered and were exported as code blocks.'
        );
      }

      const outputFile = new File([res.blob], res.filename, {
        type: 'application/pdf',
      });
      const nf = new Intl.NumberFormat('en-US');

      resultSlot.textContent = '';
      resultSlot.appendChild(
        createMarkdownResultCard({
          title: 'Converted to PDF',
          summaryText: `${nf.format(res.pageCount)} ${res.pageCount === 1 ? 'page' : 'pages'}`,
          sizeComparison: `${formatFileSize(res.inputBytes)} → ${formatFileSize(res.outputBytes)}`,
          downloadLabel: 'Download PDF',
          outputFile,
          currentToolId: 'markdown-to-pdf',
          handoffToolIds: [
            'merge-pdf',
            'split-pdf',
            'reorder-pdf',
            'pdf-to-images',
          ],
          warningNote: warnings.length > 0 ? warnings.join(' ') : undefined,
          onDownload() {
            triggerBlobDownload(res.blob, res.filename);
          },
          onEditAgain() {
            latestResult = null;
            resultSlot.hidden = true;
            settingsBody.hidden = false;
            viewMode = 'edit';
            viewSwitch.setValue('edit');
            syncPaneVisibility();
            sourceArea.focus();
          },
          onStartOver() {
            renderEmptyState();
          },
        })
      );

      settingsBody.hidden = true;
      resultSlot.hidden = false;
      statusAnnouncement.textContent = `Converted ${res.filename} with ${res.pageCount} pages.`;
      resultSlot.querySelector<HTMLButtonElement>('[data-result-download]')?.focus();
    };

    submitBtn.addEventListener('click', () => {
      void runConversion();
    });

    actionBar.append(emptyHint, submitBtn);
    settingsBody.append(
      pageSizeControl.element,
      marginControl.element,
      scaleControl.element,
      bgWrap,
      filenameFieldWrap,
      localImagesWrap,
      pageNumbersWrap,
      actionBar
    );

    panel.append(errorSlot, settingsBody, resultSlot, statusAnnouncement);
    grid.append(leftCol, panel);
    root.appendChild(grid);

    syncPaneVisibility();
    syncSubmitAvailability();
    if (latestResult) {
      settingsBody.hidden = true;
      resultSlot.hidden = false;
    }
    if (focusTextarea) {
      sourceArea.focus();
    }
  };

  mountGlobalFileDrop({
    label: 'Drop a Markdown file to convert',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Markdown to PDF', 'Markdown file');
      if (picked) {
        void acceptMarkdownFile(picked);
      }
    },
  });

  renderEmptyState();
  void consumeFileFromHandoff().then((handoffFile) => {
    if (handoffFile) {
      void acceptMarkdownFile(handoffFile);
    }
  });
}
