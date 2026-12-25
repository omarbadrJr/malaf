import { clearFileHandoff, stageFileForToolHandoff } from '../utils/file-handoff.ts';
import { openStartOverDialog } from './dialog.ts';
import { showToast } from './toast.ts';
import { createToolDropzone, type ToolDropzoneHandle } from './tool-dropzone.ts';
import { TOOLS, getStartOverNewFileLabel, renderToolRow } from './tools.ts';

export interface PdfDropzoneOptions {
  heading: string;
  ctaLabel: string;
  formatsText: string;
  accept: string;
  multiple?: boolean;
  errorMessage?: string;
  selectedFileName?: string;
  retryLabel?: string;
  onRetry?: () => void;
  onFiles: (files: File[]) => void;
}

export type PdfDropzoneHandle = ToolDropzoneHandle;

export function createPdfDropzone(options: PdfDropzoneOptions): PdfDropzoneHandle {
  const { selectedFileName, retryLabel, onRetry, ...toolOptions } = options;
  const handle = createToolDropzone(toolOptions);
  if (selectedFileName) {
    const recovery = document.createElement('div');
    recovery.className = 'mt-3 flex flex-col gap-2 sm:flex-row sm:items-center';

    const selectedFile = document.createElement('p');
    selectedFile.setAttribute('data-pdf-dropzone-selected-file', '');
    selectedFile.className = 'm-0 min-w-0 break-words text-sm text-muted';
    selectedFile.textContent = `Selected file: ${selectedFileName}`;
    selectedFile.title = selectedFileName;
    recovery.appendChild(selectedFile);

    if (retryLabel && onRetry) {
      const retryButton = document.createElement('button');
      retryButton.type = 'button';
      retryButton.setAttribute('data-pdf-dropzone-retry', '');
      retryButton.className =
        'inline-flex h-10 shrink-0 cursor-pointer items-center rounded-[10px] border border-solid border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
      retryButton.textContent = retryLabel;
      retryButton.addEventListener('click', onRetry);
      recovery.appendChild(retryButton);
    }

    handle.element.appendChild(recovery);
  }
  return handle;
}

export interface PdfResultCardOptions {
  title: string;
  summaryText: string;
  sizeComparison: string;
  downloadLabel: string;
  outputFile: File;
  currentToolId: string;
  enablePdfHandoff: boolean;
  enableImageHandoff?: boolean;
  onDownload: () => void;
  onEditAgain: () => void;
  onStartOver: () => void;
}

export function createPdfResultCard(options: PdfResultCardOptions): DocumentFragment {
  const frag = document.createDocumentFragment();

  const title = document.createElement('h2');
  title.className =
    'font-display text-[1.375rem] font-semibold leading-[1.25] tracking-[-0.015em] text-ink';
  title.textContent = options.title;

  const summary = document.createElement('p');
  summary.setAttribute('data-result-summary', '');
  summary.className = 'font-mono text-[0.8125rem] tabular-nums text-muted';
  summary.textContent = options.summaryText;

  const sizeReadout = document.createElement('p');
  sizeReadout.setAttribute('data-result-size-comparison', '');
  sizeReadout.className = 'font-mono text-[0.8125rem] tabular-nums text-ink';
  sizeReadout.textContent = options.sizeComparison;

  const actions = document.createElement('div');
  actions.className = 'flex flex-col gap-2 pt-2';

  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.setAttribute('data-result-download', '');
  downloadBtn.className =
    'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px';
  downloadBtn.textContent = options.downloadLabel;
  downloadBtn.addEventListener('click', () => {
    options.onDownload();
    showToast(`Downloaded ${options.outputFile.name}`);
  });

  const editAgainBtn = document.createElement('button');
  editAgainBtn.type = 'button';
  editAgainBtn.setAttribute('data-result-edit-again', '');
  editAgainBtn.className =
    'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
  editAgainBtn.textContent = 'Edit again';
  editAgainBtn.addEventListener('click', options.onEditAgain);

  const startOverBtn = document.createElement('button');
  startOverBtn.type = 'button';
  startOverBtn.setAttribute('data-result-start-over', '');
  startOverBtn.className =
    'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-recessed px-4 text-sm font-semibold text-ink transition-colors hover:bg-surface active:translate-y-px';
  startOverBtn.textContent = 'Start over';
  startOverBtn.addEventListener('click', () => {
    const choiceConfig = getStartOverNewFileLabel(options.currentToolId);
    void openStartOverDialog({
      newFileLabel: choiceConfig.label,
      plural: choiceConfig.plural,
    }).then((choice) => {
      if (choice === 'new-file') {
        options.onStartOver();
      } else if (choice === 'home') {
        void clearFileHandoff().finally(() => {
          window.location.href = '/';
        });
      }
    });
  });

  actions.append(downloadBtn, editAgainBtn, startOverBtn);
  frag.append(title, summary, sizeReadout, actions);

  const handoffTools = options.enableImageHandoff
    ? TOOLS.filter(
        (tool) =>
          tool.category === 'image' &&
          tool.href !== null &&
          tool.id !== options.currentToolId
      )
    : options.enablePdfHandoff
      ? TOOLS.filter(
          (tool) =>
            tool.category === 'pdf' &&
            tool.id !== 'images-to-pdf' &&
            tool.href !== null &&
            tool.id !== options.currentToolId
        )
      : [];

  if (handoffTools.length > 0) {
    const nextSection = document.createElement('div');
    nextSection.setAttribute('data-result-handoff-list', '');
    nextSection.className = 'flex flex-col gap-1.5 border-t border-borderSubtle pt-4';

    const nextHeading = document.createElement('h3');
    nextHeading.className = 'font-display text-sm font-semibold text-ink';
    nextHeading.textContent = 'Use in another tool';
    nextSection.appendChild(nextHeading);

    for (const tool of handoffTools) {
      const row = renderToolRow(tool, true);
      if (row instanceof HTMLAnchorElement && tool.href) {
        const targetHref = tool.href;
        row.setAttribute('data-handoff-tool', tool.id);
        row.addEventListener('click', (event) => {
          if (
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            event.button !== 0
          ) {
            return;
          }
          event.preventDefault();
          void stageFileForToolHandoff(options.outputFile).finally(() => {
            window.location.href = targetHref;
          });
        });
      }
      nextSection.appendChild(row);
    }

    frag.appendChild(nextSection);
  }

  return frag;
}
