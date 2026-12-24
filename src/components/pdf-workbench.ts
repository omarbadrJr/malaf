import { prefersReducedMotion } from '../animations/animation-config.ts';
import { clearFileHandoff, stageFileForToolHandoff } from '../utils/file-handoff.ts';
import { openStartOverDialog } from './dialog.ts';
import { createDropzoneIcon } from './icons.ts';
import { createInlineAlert } from './image-workbench.ts';
import { showToast } from './toast.ts';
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

export interface PdfDropzoneHandle {
  element: HTMLDivElement;
  dropLabel: HTMLLabelElement;
  setDragActive: (active: boolean) => void;
}

export function createPdfDropzone(options: PdfDropzoneOptions): PdfDropzoneHandle {
  const {
    heading,
    ctaLabel,
    formatsText,
    accept,
    multiple = false,
    errorMessage,
    selectedFileName,
    retryLabel,
    onRetry,
    onFiles,
  } = options;
  const reduceMotion = prefersReducedMotion();
  const hasError = Boolean(errorMessage);

  const wrap = document.createElement('div');
  wrap.className = 'max-w-[720px]';

  const stage = document.createElement('div');
  stage.className = 'relative isolate';

  const backSheet = document.createElement('div');
  backSheet.setAttribute('aria-hidden', 'true');
  backSheet.className = reduceMotion
    ? 'pointer-events-none absolute inset-0 -z-10 rounded-[14px] bg-recessed'
    : 'pointer-events-none absolute inset-0 -z-10 rounded-[14px] bg-recessed transition-transform duration-[180ms] -rotate-1 translate-x-1.5 translate-y-1.5';

  const dropLabel = document.createElement('label');
  dropLabel.setAttribute('data-tool-dropzone', '');
  dropLabel.className = [
    'dropzone-surface flex min-h-[180px] sm:min-h-[240px] cursor-pointer flex-col items-center justify-center gap-3 rounded-[14px] border-2 border-dashed bg-surface p-8 text-center transition-colors hover:border-brand focus-within:border-brand focus-within:bg-brandSoft',
    hasError ? 'border-error' : 'border-borderStrong',
  ].join(' ');

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.setAttribute('data-tool-file-input', '');
  input.className = 'sr-only';

  const iconWrap = document.createElement('span');
  iconWrap.className = 'text-brand';
  iconWrap.appendChild(createDropzoneIcon({ size: 24 }));

  const titleEl = document.createElement('p');
  titleEl.className = 'font-display text-lg font-semibold text-ink';
  titleEl.textContent = heading;

  const cta = document.createElement('span');
  cta.className =
    'inline-flex h-10 items-center rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover';
  cta.textContent = ctaLabel;

  const formats = document.createElement('p');
  formats.className = 'text-sm text-muted';
  formats.textContent = formatsText;

  dropLabel.append(input, iconWrap, titleEl, cta, formats);
  stage.append(backSheet, dropLabel);

  const privacy = document.createElement('p');
  privacy.className = 'mt-3 text-sm text-muted';
  privacy.textContent = 'Processed on your device. Never uploaded.';

  wrap.append(stage, privacy);

  if (errorMessage) {
    const alert = createInlineAlert(errorMessage, 'error');
    alert.classList.add('mt-3');
    wrap.appendChild(alert);
  }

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

    wrap.appendChild(recovery);
  }

  input.addEventListener('change', () => {
    const selected = input.files ? Array.from(input.files) : [];
    if (selected.length > 0) {
      onFiles(selected);
    }
    input.value = '';
  });

  const setDragActive = (active: boolean): void => {
    if (active) {
      dropLabel.classList.remove(
        'border-dashed',
        'border-borderStrong',
        'border-error',
        'bg-surface'
      );
      dropLabel.classList.add('border-solid', 'border-brand', 'bg-brandSoft');
      if (!reduceMotion) {
        backSheet.classList.remove('-rotate-1', 'translate-x-1.5', 'translate-y-1.5');
        backSheet.classList.add('-rotate-[4deg]', 'translate-x-2', 'translate-y-2');
      }
    } else {
      dropLabel.classList.remove('border-solid', 'border-brand', 'bg-brandSoft');
      dropLabel.classList.add(
        'border-dashed',
        hasError ? 'border-error' : 'border-borderStrong',
        'bg-surface'
      );
      if (!reduceMotion) {
        backSheet.classList.remove('-rotate-[4deg]', 'translate-x-2', 'translate-y-2');
        backSheet.classList.add('-rotate-1', 'translate-x-1.5', 'translate-y-1.5');
      }
    }
  };

  return { element: wrap, dropLabel, setDragActive };
}

export interface PdfResultCardOptions {
  title: string;
  summaryText: string;
  sizeComparison: string;
  downloadLabel: string;
  outputFile: File;
  currentToolId: string;
  enablePdfHandoff: boolean;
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

  if (options.enablePdfHandoff) {
    const otherPdfTools = TOOLS.filter(
      (tool) =>
        tool.category === 'pdf' &&
        tool.id !== 'images-to-pdf' &&
        tool.href !== null &&
        tool.id !== options.currentToolId
    );

    if (otherPdfTools.length > 0) {
      const nextSection = document.createElement('div');
      nextSection.setAttribute('data-result-handoff-list', '');
      nextSection.className = 'flex flex-col gap-1.5 border-t border-borderSubtle pt-4';

      const nextHeading = document.createElement('h3');
      nextHeading.className = 'font-display text-sm font-semibold text-ink';
      nextHeading.textContent = 'Use in another tool';
      nextSection.appendChild(nextHeading);

      for (const tool of otherPdfTools) {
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
  }

  return frag;
}
