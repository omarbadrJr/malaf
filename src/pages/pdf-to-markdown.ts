import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import {
  mountGlobalFileDrop,
  selectSingleDroppedFile,
} from '../components/global-drop.ts';
import {
  createMarkdownResultCard,
  type MarkdownResultCardOptions,
} from '../components/markdown-workbench.ts';
import {
  mountOperationAnimation,
  type OperationAnimationHandle,
} from '../components/operation-animation.ts';
import { createPdfDropzone, type PdfDropzoneHandle } from '../components/pdf-workbench.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import {
  convertPdfToMarkdown,
  type PdfToMarkdownInput,
  type PdfToMarkdownResult,
} from '../operations/pdf/pdf-to-markdown.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff, stageFileForToolHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-pdf-to-markdown-app]');
if (appRoot) {
  mountPdfToMarkdownApp(appRoot);
}

function formatCount(count: number, singular: string): string {
  const formatted = new Intl.NumberFormat('en-US').format(count);
  return `${formatted} ${singular}${count === 1 ? '' : 's'}`;
}

function mountPdfToMarkdownApp(root: HTMLElement): void {
  const controller = new OperationController<PdfToMarkdownInput, PdfToMarkdownResult>();
  let loadToken = 0;
  let selectedFile: File | null = null;
  let latestResult: PdfToMarkdownResult | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: PdfDropzoneHandle | null = null;

  const cleanupWorkbench = (): void => {
    animHandle?.dispose();
    animHandle = null;
  };

  const renderEmptyState = (errorMessage?: string, failedFile?: File): void => {
    cleanupWorkbench();
    selectedFile = null;
    latestResult = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createPdfDropzone({
      heading: 'Drop a PDF here',
      ctaLabel: failedFile ? 'Choose a different PDF' : 'Choose a PDF',
      formatsText: 'PDF document (.pdf)',
      accept: '.pdf,application/pdf',
      multiple: false,
      errorMessage,
      selectedFileName: failedFile?.name,
      retryLabel: failedFile ? 'Try this PDF again' : undefined,
      onRetry: failedFile ? () => void acceptPdfFile(failedFile) : undefined,
      onFiles(files) {
        const file = files[0];
        if (file) void acceptPdfFile(file);
      },
    });
    dropzoneHandle = dropzone;
    root.appendChild(dropzone.element);
  };

  const renderWorkbench = (): void => {
    if (!selectedFile || !latestResult) return;
    const file = selectedFile;
    const result = latestResult;
    const outputFile = new File([result.blob], result.filename, {
      type: 'text/markdown;charset=utf-8',
    });

    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const outputSection = document.createElement('section');
    outputSection.setAttribute('data-pdf-to-markdown-output', '');
    outputSection.setAttribute('aria-labelledby', 'pdf-to-markdown-output-heading');
    outputSection.className =
      'flex min-h-[60vh] min-w-0 flex-col rounded-[14px] border border-solid border-borderSubtle bg-recessed p-4 sm:p-5';

    const outputHeader = document.createElement('div');
    outputHeader.className = 'mb-4 flex flex-wrap items-start justify-between gap-3';

    const fileMeta = document.createElement('div');
    fileMeta.className = 'min-w-0';

    const fileName = document.createElement('p');
    fileName.className = 'm-0 max-w-full truncate text-sm font-semibold text-ink';
    fileName.textContent = file.name;
    fileName.title = file.name;

    const fileStats = document.createElement('p');
    fileStats.className = 'm-0 mt-1 font-mono text-[0.8125rem] tabular-nums text-muted';
    fileStats.textContent = `${formatCount(result.pageCount, 'page')}, ${formatFileSize(file.size)}`;
    fileMeta.append(fileName, fileStats);

    const outputHeading = document.createElement('h2');
    outputHeading.id = 'pdf-to-markdown-output-heading';
    outputHeading.className =
      'm-0 shrink-0 font-display text-base font-semibold leading-[1.25] text-ink';
    outputHeading.textContent = 'Markdown output';

    outputHeader.append(fileMeta, outputHeading);

    const markdownPre = document.createElement('pre');
    markdownPre.setAttribute('data-pdf-to-markdown-output-text', '');
    markdownPre.className =
      'm-0 min-h-0 max-h-[45vh] flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-[10px] border border-solid border-borderSubtle bg-surface p-4 font-mono text-[0.875rem] leading-[1.6] text-ink sm:max-h-[50vh]';
    markdownPre.textContent = result.markdown;

    const limitationNote = document.createElement('p');
    limitationNote.className = 'mb-0 mt-4 text-sm leading-relaxed text-muted';
    limitationNote.textContent =
      'Only selectable text is included. Scanned pages are images and need text recognition (OCR) in a PDF app before conversion; visual layout is not preserved.';

    outputSection.append(outputHeader, markdownPre, limitationNote);

    const resultPanel = document.createElement('aside');
    resultPanel.setAttribute('data-pdf-to-markdown-result', '');
    resultPanel.className =
      'flex flex-col gap-4 rounded-[10px] border border-solid border-borderSubtle bg-surface p-5 lg:min-h-[60vh]';

    const summaryText = `${formatCount(result.pageCount, 'page')}, ${formatCount(result.lineCount, 'line')}`;
    const sizeSummary = `PDF file ${formatFileSize(result.originalBytes)}; Markdown file ${formatFileSize(result.outputBytes)}`;
    const warningNote =
      result.pageCount > 100
        ? `This PDF has ${formatCount(result.pageCount, 'page')}. Processing runs in your browser and may take a moment.`
        : undefined;

    const resultOptions: MarkdownResultCardOptions = {
      title: 'Converted to Markdown',
      summaryText,
      sizeComparison: sizeSummary,
      downloadLabel: 'Download .md',
      outputFile,
      currentToolId: 'pdf-to-markdown',
      handoffToolIds: ['markdown-to-pdf'],
      copyConfig: {
        label: 'Copy Markdown',
        text: result.markdown,
        toastMessage: 'Copied Markdown to clipboard',
      },
      warningNote,
      onDownload() {
        triggerBlobDownload(result.blob, result.filename);
      },
      onEditAgain() {
        void stageFileForToolHandoff(outputFile).finally(() => {
          window.location.href = '/markdown-editor';
        });
      },
      onStartOver() {
        renderEmptyState();
      },
    };
    resultPanel.appendChild(createMarkdownResultCard(resultOptions));

    grid.append(outputSection, resultPanel);
    root.appendChild(grid);
  };

  const acceptPdfFile = async (file: File): Promise<void> => {
    const token = ++loadToken;
    dropzoneHandle = null;
    cleanupWorkbench();
    selectedFile = file;
    latestResult = null;
    controller.reset();
    root.textContent = '';

    const progressHost = document.createElement('div');
    progressHost.setAttribute('data-pdf-to-markdown-progress', '');
    root.appendChild(progressHost);
    animHandle = mountOperationAnimation(progressHost, {
      controller,
      force2D: true,
      hideWhenIdle: true,
    });

    const result = await controller.run({ file }, convertPdfToMarkdown);
    if (token !== loadToken) return;

    if (result) {
      latestResult = result;
      renderWorkbench();
      return;
    }

    const snapshot = controller.getSnapshot();
    const failedFile = snapshot.state === 'error' ? file : undefined;
    renderEmptyState(snapshot.state === 'error' ? snapshot.error : undefined, failedFile);
  };

  renderEmptyState();

  const disposeGlobalDrop = mountGlobalFileDrop({
    label: 'Drop PDF anywhere to convert to Markdown',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const file = selectSingleDroppedFile(files, 'PDF to Markdown', 'PDF');
      if (file) void acceptPdfFile(file);
    },
  });

  const onPageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) return;
    window.removeEventListener('pagehide', onPageHide);
    disposeGlobalDrop();
    controller.cancel();
    cleanupWorkbench();
  };
  window.addEventListener('pagehide', onPageHide);

  void consumeFileFromHandoff().then((file) => {
    if (file) void acceptPdfFile(file);
  });
}
