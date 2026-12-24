import { prefersReducedMotion } from '../animations/animation-config.ts';
import { clearFileHandoff, stageFileForToolHandoff } from '../utils/file-handoff.ts';
import { openStartOverDialog } from './dialog.ts';
import { createCopyIcon, createDropzoneIcon } from './icons.ts';
import { createInlineAlert } from './image-workbench.ts';
import { showToast } from './toast.ts';
import { TOOLS, getStartOverNewFileLabel, renderToolRow } from './tools.ts';

export interface MarkdownDropzoneOptions {
  heading: string;
  ctaLabel: string;
  formatsText: string;
  accept: string;
  pasteButtonLabel: string;
  errorMessage?: string;
  onFile: (file: File) => void;
  onPasteMode: () => void;
}

export interface MarkdownDropzoneHandle {
  element: HTMLDivElement;
  dropLabel: HTMLLabelElement;
  setDragActive: (active: boolean) => void;
}

export function createMarkdownDropzone(
  options: MarkdownDropzoneOptions
): MarkdownDropzoneHandle {
  const {
    heading,
    ctaLabel,
    formatsText,
    accept,
    pasteButtonLabel,
    errorMessage,
    onFile,
    onPasteMode,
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

  const footerRow = document.createElement('div');
  footerRow.className = 'mt-3 flex flex-wrap items-center justify-between gap-3';

  const privacy = document.createElement('p');
  privacy.className = 'm-0 text-sm text-muted';
  privacy.textContent = 'Processed on your device. Never uploaded.';

  const pasteBtn = document.createElement('button');
  pasteBtn.type = 'button';
  pasteBtn.setAttribute('data-markdown-paste-trigger', '');
  pasteBtn.className =
    'inline-flex h-10 cursor-pointer items-center rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
  pasteBtn.textContent = pasteButtonLabel;
  pasteBtn.addEventListener('click', onPasteMode);

  footerRow.append(privacy, pasteBtn);
  wrap.append(stage, footerRow);

  if (errorMessage) {
    const alert = createInlineAlert(errorMessage, 'error');
    alert.classList.add('mt-3');
    wrap.appendChild(alert);
  }

  input.addEventListener('change', () => {
    const selected = input.files?.[0];
    if (selected) {
      onFile(selected);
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

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    textarea.remove();
  }
  return ok;
}

export interface MarkdownResultCardOptions {
  title: string;
  summaryText: string;
  sizeComparison: string;
  downloadLabel: string;
  outputFile: File;
  currentToolId: string;
  handoffToolIds: readonly string[];
  copyConfig?: {
    label: string;
    text: string;
    toastMessage: string;
  };
  warningNote?: string;
  onDownload: () => void;
  onEditAgain: () => void;
  onStartOver: () => void;
}

export function createMarkdownResultCard(
  options: MarkdownResultCardOptions
): DocumentFragment {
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

  frag.append(title, summary, sizeReadout);

  if (options.warningNote) {
    const warn = createInlineAlert(options.warningNote, 'warning');
    frag.appendChild(warn);
  }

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
  actions.appendChild(downloadBtn);

  if (options.copyConfig) {
    const copyCfg = options.copyConfig;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-result-copy', '');
    copyBtn.className =
      'inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
    copyBtn.append(
      createCopyIcon({ size: 20, className: 'h-4 w-4' }),
      document.createTextNode(copyCfg.label)
    );
    let copyError: HTMLDivElement | null = null;
    copyBtn.addEventListener('click', () => {
      void copyTextToClipboard(copyCfg.text).then((copied) => {
        if (copied) {
          copyError?.remove();
          copyError = null;
          showToast(copyCfg.toastMessage);
        } else if (!copyError) {
          copyError = createInlineAlert(
            "Couldn't access the clipboard. Select the output text and copy it manually.",
            'error'
          );
          copyError.setAttribute('data-result-copy-error', '');
          copyError.classList.add('mt-2');
          copyBtn.after(copyError);
        }
      });
    });
    actions.appendChild(copyBtn);
  }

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

  actions.append(editAgainBtn, startOverBtn);
  frag.appendChild(actions);

  const handoffTools = options.handoffToolIds
    .map((id) => TOOLS.find((t) => t.id === id))
    .filter((tool): tool is NonNullable<typeof tool> => Boolean(tool && tool.href));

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
