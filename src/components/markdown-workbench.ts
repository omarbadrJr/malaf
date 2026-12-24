import { clearFileHandoff, stageFileForToolHandoff } from '../utils/file-handoff.ts';
import { openStartOverDialog } from './dialog.ts';
import { createCopyIcon } from './icons.ts';
import { createInlineAlert } from './image-workbench.ts';
import { showToast } from './toast.ts';
import { createToolDropzone, type ToolDropzoneHandle } from './tool-dropzone.ts';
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

export type MarkdownDropzoneHandle = ToolDropzoneHandle;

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

  const pasteBtn = document.createElement('button');
  pasteBtn.type = 'button';
  pasteBtn.setAttribute('data-markdown-paste-trigger', '');
  pasteBtn.className =
    'inline-flex h-10 cursor-pointer items-center rounded-[10px] border border-solid border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
  pasteBtn.textContent = pasteButtonLabel;
  pasteBtn.addEventListener('click', onPasteMode);

  return createToolDropzone({
    heading,
    ctaLabel,
    formatsText,
    accept,
    multiple: false,
    errorMessage,
    footerAction: pasteBtn,
    onFiles(files) {
      const selected = files[0];
      if (selected) {
        onFile(selected);
      }
    },
  });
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
