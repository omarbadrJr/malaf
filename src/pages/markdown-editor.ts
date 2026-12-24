import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { openConfirmDialog } from '../components/dialog.ts';
import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import { createCopyIcon } from '../components/icons.ts';
import {
  createInlineAlert,
  createSegmentedControl,
} from '../components/image-workbench.ts';
import { copyTextToClipboard } from '../components/markdown-workbench.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import { showToast } from '../components/toast.ts';
import { renderMarkdownPreview } from '../operations/markdown/markdown-engine.ts';
import {
  buildMarkdownOutputFilename,
  computeTextStats,
  readTextFileSafely,
} from '../operations/markdown/markdown-utils.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { consumeFileFromHandoff, stageFileForToolHandoff } from '../utils/file-handoff.ts';
import { formatCount } from '../utils/pluralize.ts';

type EditorLayoutMode = 'split' | 'write' | 'preview';

const STARTER_MARKDOWN = `# Project notes

Write Markdown on the left and inspect the **sanitized live preview** on the right.

- Use the toolbar or Ctrl/Cmd+B and Ctrl/Cmd+I for quick formatting
- Drop any .md file onto this page to edit it locally
- Export directly to .md, PDF, or HTML when finished

| Column | Details |
| --- | --- |
| Privacy | Processed locally on your device |
| Fonts | Helvetica & Courier in PDF export |
`;

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-markdown-editor-app]');
if (appRoot) {
  mountMarkdownEditorApp(appRoot);
}

function mountMarkdownEditorApp(root: HTMLElement): void {
  let filename = 'notes.md';
  let markdownText = STARTER_MARKDOWN;
  let dirty = false;
  let previewToken = 0;
  let debounceTimer: number | null = null;
  let layoutMode: EditorLayoutMode =
    typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'split' : 'write';

  root.textContent = '';

  const shell = document.createElement('div');
  shell.className = 'flex flex-col gap-4';

  const errorSlot = document.createElement('div');

  const topBar = document.createElement('div');
  topBar.className =
    'flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-borderSubtle bg-surface p-3 sm:px-4';

  const leftControls = document.createElement('div');
  leftControls.className = 'flex min-w-0 flex-wrap items-center gap-2.5';

  const filenameLabel = document.createElement('label');
  filenameLabel.htmlFor = 'md-editor-filename';
  filenameLabel.className = 'sr-only';
  filenameLabel.textContent = 'Markdown filename';

  const filenameInput = document.createElement('input');
  filenameInput.id = 'md-editor-filename';
  filenameInput.type = 'text';
  filenameInput.setAttribute('data-md-editor-filename', '');
  filenameInput.value = filename;
  filenameInput.className =
    'h-8 w-44 rounded-[6px] border border-borderStrong bg-ground px-2.5 text-sm font-medium text-ink';
  filenameInput.addEventListener('change', () => {
    filename = buildMarkdownOutputFilename(filenameInput.value, 'notes', 'md');
    filenameInput.value = filename;
  });

  const openLabel = document.createElement('label');
  openLabel.className =
    'inline-flex h-8 cursor-pointer items-center rounded-[6px] border border-borderStrong bg-surface px-3 text-sm font-medium text-ink transition-colors hover:bg-recessed focus-within:outline focus-within:outline-2 focus-within:outline-brand';
  const openInput = document.createElement('input');
  openInput.type = 'file';
  openInput.accept = '.md,.markdown,text/markdown,text/x-markdown';
  openInput.setAttribute('data-md-editor-open', '');
  openInput.className = 'sr-only';
  openLabel.append(openInput, document.createTextNode('Open .md'));

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.setAttribute('data-md-editor-clear', '');
  clearBtn.className =
    'inline-flex h-8 cursor-pointer items-center rounded-[6px] border border-error bg-surface px-3 text-sm font-medium text-error transition-colors hover:bg-errorBg';
  clearBtn.textContent = 'Clear';

  leftControls.append(filenameLabel, filenameInput, openLabel, clearBtn);

  const rightControls = document.createElement('div');
  rightControls.className = 'flex flex-wrap items-center gap-2';

  const statsEl = document.createElement('span');
  statsEl.setAttribute('data-md-editor-stats', '');
  statsEl.className = 'font-mono text-[0.8125rem] tabular-nums text-muted px-1';

  const modeSwitch = createSegmentedControl<EditorLayoutMode>({
    legend: 'Editor layout',
    name: 'md-editor-layout',
    options: [
      { value: 'split', label: 'Split' },
      { value: 'write', label: 'Write' },
      { value: 'preview', label: 'Preview' },
    ],
    value: layoutMode,
    onChange(next) {
      layoutMode = next;
      syncLayout();
    },
  });
  const modeLegend = modeSwitch.element.querySelector('legend');
  if (modeLegend) {
    modeLegend.className = 'sr-only';
  }
  modeSwitch.element.className = 'w-52 shrink-0 border-0 p-0 m-0';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.setAttribute('data-md-editor-copy', '');
  copyBtn.className =
    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-borderStrong bg-surface px-3 text-sm font-medium text-ink transition-colors hover:bg-recessed';
  copyBtn.append(
    createCopyIcon({ size: 20, className: 'h-4 w-4' }),
    document.createTextNode('Copy Markdown')
  );

  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.setAttribute('data-md-editor-download', '');
  downloadBtn.className =
    'inline-flex h-8 cursor-pointer items-center rounded-[6px] bg-brand px-3.5 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover';
  downloadBtn.textContent = 'Download .md';

  rightControls.append(statsEl, modeSwitch.element, copyBtn, downloadBtn);
  topBar.append(leftControls, rightControls);

  const formatRow = document.createElement('div');
  formatRow.setAttribute('role', 'toolbar');
  formatRow.setAttribute('aria-label', 'Markdown formatting tools');
  formatRow.className =
    'flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-borderSubtle bg-surface px-3 py-2';

  const fmtButtonsGroup = document.createElement('div');
  fmtButtonsGroup.className = 'flex flex-wrap items-center gap-1.5';

  const exportGroup = document.createElement('div');
  exportGroup.className = 'flex flex-wrap items-center gap-1.5';

  const toPdfBtn = document.createElement('button');
  toPdfBtn.type = 'button';
  toPdfBtn.setAttribute('data-md-editor-to-pdf', '');
  toPdfBtn.className =
    'inline-flex h-8 cursor-pointer items-center rounded-[6px] border border-borderStrong bg-recessed px-3 text-sm font-medium text-ink transition-colors hover:bg-surface';
  toPdfBtn.textContent = 'Export as PDF';

  const toHtmlBtn = document.createElement('button');
  toHtmlBtn.type = 'button';
  toHtmlBtn.setAttribute('data-md-editor-to-html', '');
  toHtmlBtn.className =
    'inline-flex h-8 cursor-pointer items-center rounded-[6px] border border-borderStrong bg-recessed px-3 text-sm font-medium text-ink transition-colors hover:bg-surface';
  toHtmlBtn.textContent = 'Export as HTML';

  exportGroup.append(toPdfBtn, toHtmlBtn);

  const panesGrid = document.createElement('div');

  const writePane = document.createElement('section');
  writePane.className =
    'flex min-w-0 flex-col rounded-[14px] border border-borderSubtle bg-recessed p-3 sm:p-4';
  const writeLabel = document.createElement('label');
  writeLabel.htmlFor = 'md-editor-textarea';
  writeLabel.className = 'mb-2 text-sm font-medium text-ink';
  writeLabel.textContent = 'Markdown';

  const textarea = document.createElement('textarea');
  textarea.id = 'md-editor-textarea';
  textarea.setAttribute('data-md-editor-input', '');
  textarea.spellcheck = false;
  textarea.value = markdownText;
  textarea.placeholder = 'Write Markdown here…';
  textarea.className =
    'min-h-[62vh] w-full flex-1 resize-y rounded-[10px] border border-borderStrong bg-surface p-4 font-mono text-[0.875rem] leading-[1.6] text-ink';
  writePane.append(writeLabel, textarea);

  const previewPane = document.createElement('section');
  previewPane.className =
    'flex min-w-0 flex-col rounded-[14px] border border-borderSubtle bg-recessed p-3 sm:p-4';
  const previewTitle = document.createElement('p');
  previewTitle.className = 'm-0 mb-2 text-sm font-medium text-ink';
  previewTitle.textContent = 'Sanitized preview';

  const previewBody = document.createElement('div');
  previewBody.setAttribute('data-md-editor-preview', '');
  previewBody.className =
    'md-prose min-h-[62vh] w-full flex-1 rounded-[10px] border border-borderSubtle bg-surface p-5 sm:p-6';
  previewPane.append(previewTitle, previewBody);

  panesGrid.append(writePane, previewPane);

  const statusAnnouncement = document.createElement('p');
  statusAnnouncement.className = 'sr-only';
  statusAnnouncement.setAttribute('aria-live', 'polite');

  const updateStats = (): void => {
    const stats = computeTextStats(markdownText);
    statsEl.textContent = `${formatCount(stats.words, 'word')}, ${formatCount(stats.characters, 'char')}`;
  };

  const renderPreviewNow = async (): Promise<void> => {
    const token = ++previewToken;
    if (!markdownText.trim()) {
      previewBody.textContent = '';
      const hint = document.createElement('p');
      hint.className = 'text-sm text-muted';
      hint.textContent = 'Start typing Markdown to preview it here.';
      previewBody.appendChild(hint);
      return;
    }
    await renderMarkdownPreview(markdownText, previewBody);
    if (token !== previewToken) return;
  };

  const schedulePreview = (): void => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      void renderPreviewNow();
    }, 60);
  };

  const syncLayout = (): void => {
    if (layoutMode === 'split') {
      panesGrid.className = 'grid items-stretch gap-4 lg:grid-cols-2';
      writePane.hidden = false;
      previewPane.hidden = false;
      void renderPreviewNow();
    } else if (layoutMode === 'write') {
      panesGrid.className = 'grid grid-cols-1 gap-4';
      writePane.hidden = false;
      previewPane.hidden = true;
    } else {
      panesGrid.className = 'grid grid-cols-1 gap-4';
      writePane.hidden = true;
      previewPane.hidden = false;
      void renderPreviewNow();
    }
  };

  const wrapSelection = (
    prefix: string,
    suffix: string,
    fallbackText: string
  ): void => {
    const start = textarea.selectionStart ?? markdownText.length;
    const end = textarea.selectionEnd ?? markdownText.length;
    const selected = markdownText.slice(start, end) || fallbackText;
    const nextValue =
      markdownText.slice(0, start) + prefix + selected + suffix + markdownText.slice(end);
    markdownText = nextValue;
    textarea.value = nextValue;
    dirty = true;
    textarea.focus();
    const selStart = start + prefix.length;
    textarea.setSelectionRange(selStart, selStart + selected.length);
    updateStats();
    schedulePreview();
  };

  const prefixLine = (prefix: string): void => {
    const pos = textarea.selectionStart ?? 0;
    const lineStart = markdownText.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
    const nextValue =
      markdownText.slice(0, lineStart) + prefix + markdownText.slice(lineStart);
    markdownText = nextValue;
    textarea.value = nextValue;
    dirty = true;
    textarea.focus();
    textarea.setSelectionRange(pos + prefix.length, pos + prefix.length);
    updateStats();
    schedulePreview();
  };

  const insertTableSnippet = (): void => {
    const pos = textarea.selectionStart ?? markdownText.length;
    const snippet = '\n| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |\n';
    markdownText =
      markdownText.slice(0, pos) + snippet + markdownText.slice(pos);
    textarea.value = markdownText;
    dirty = true;
    textarea.focus();
    updateStats();
    schedulePreview();
  };

  const FORMAT_ITEMS: ReadonlyArray<{
    id: string;
    label: string;
    title: string;
    action: () => void;
  }> = [
    {
      id: 'bold',
      label: 'Bold',
      title: 'Bold (Ctrl/Cmd+B)',
      action: () => wrapSelection('**', '**', 'bold text'),
    },
    {
      id: 'italic',
      label: 'Italic',
      title: 'Italic (Ctrl/Cmd+I)',
      action: () => wrapSelection('*', '*', 'italic text'),
    },
    {
      id: 'heading',
      label: 'Heading',
      title: 'Insert heading',
      action: () => prefixLine('## '),
    },
    {
      id: 'link',
      label: 'Link',
      title: 'Insert link',
      action: () => wrapSelection('[', '](https://example.com)', 'link text'),
    },
    {
      id: 'code',
      label: 'Code',
      title: 'Inline code',
      action: () => wrapSelection('`', '`', 'code'),
    },
    {
      id: 'list',
      label: 'List',
      title: 'Bulleted list item',
      action: () => prefixLine('- '),
    },
    {
      id: 'table',
      label: 'Table',
      title: 'Insert table',
      action: () => insertTableSnippet(),
    },
  ];

  for (const item of FORMAT_ITEMS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-md-fmt', item.id);
    btn.title = item.title;
    btn.className =
      'inline-flex h-8 cursor-pointer items-center rounded-[6px] border border-borderSubtle bg-recessed px-2.5 text-sm font-medium text-ink transition-colors hover:border-borderStrong hover:bg-surface';
    btn.textContent = item.label;
    btn.addEventListener('click', item.action);
    fmtButtonsGroup.appendChild(btn);
  }

  formatRow.append(fmtButtonsGroup, exportGroup);

  const openFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    errorSlot.textContent = '';

    if (dirty && markdownText.trim()) {
      const confirmed = await openConfirmDialog({
        title: `Open ${file.name}?`,
        message: 'Opening a new file replaces your current editor text. This cannot be undone.',
        confirmLabel: 'Replace editor text',
        destructive: true,
      });
      if (!confirmed) return;
    }

    try {
      const content = await readTextFileSafely(file, 'Markdown');
      filename = buildMarkdownOutputFilename(file.name, 'notes', 'md');
      filenameInput.value = filename;
      markdownText = content;
      textarea.value = content;
      dirty = false;
      updateStats();
      await renderPreviewNow();
      statusAnnouncement.textContent = `Opened ${filename}.`;
    } catch (error: unknown) {
      const msg =
        error instanceof Error && error.message
          ? error.message
          : "This file couldn't be read. It may be damaged or not really a Markdown file. Try exporting it again.";
      errorSlot.appendChild(createInlineAlert(msg, 'error'));
    }
  };

  openInput.addEventListener('change', () => {
    const selected = openInput.files?.[0];
    openInput.value = '';
    if (selected) {
      void openFile(selected);
    }
  });

  clearBtn.addEventListener('click', () => {
    void openConfirmDialog({
      title: 'Clear editor?',
      message: 'This clears all text currently in the editor. This cannot be undone.',
      confirmLabel: 'Clear editor',
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      markdownText = '';
      textarea.value = '';
      dirty = false;
      updateStats();
      void renderPreviewNow();
      statusAnnouncement.textContent = 'Editor cleared.';
      textarea.focus();
    });
  });

  textarea.addEventListener('input', () => {
    markdownText = textarea.value;
    dirty = true;
    updateStats();
    schedulePreview();
  });

  textarea.addEventListener('keydown', (event) => {
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'b') {
      event.preventDefault();
      wrapSelection('**', '**', 'bold text');
    } else if (key === 'i') {
      event.preventDefault();
      wrapSelection('*', '*', 'italic text');
    }
  });

  copyBtn.addEventListener('click', () => {
    void copyTextToClipboard(markdownText).then((copied) => {
      if (copied) {
        showToast('Copied Markdown to clipboard');
        statusAnnouncement.textContent = 'Copied Markdown to clipboard.';
      } else {
        showToast("Couldn't access clipboard in this browser context.");
      }
    });
  });

  downloadBtn.addEventListener('click', () => {
    const outName = buildMarkdownOutputFilename(filenameInput.value, 'notes', 'md');
    filename = outName;
    filenameInput.value = outName;
    const blob = new Blob([markdownText], { type: 'text/markdown;charset=utf-8' });
    triggerBlobDownload(blob, outName);
    showToast(`Downloaded ${outName}`);
    statusAnnouncement.textContent = `Downloaded ${outName}.`;
  });

  const stageAndNavigate = (targetHref: string): void => {
    const outName = buildMarkdownOutputFilename(filenameInput.value, 'notes', 'md');
    const file = new File([markdownText], outName, { type: 'text/markdown' });
    void stageFileForToolHandoff(file).finally(() => {
      window.location.href = targetHref;
    });
  };

  toPdfBtn.addEventListener('click', () => {
    stageAndNavigate('/markdown-to-pdf');
  });

  toHtmlBtn.addEventListener('click', () => {
    stageAndNavigate('/markdown-to-html');
  });

  shell.append(errorSlot, topBar, formatRow, panesGrid, statusAnnouncement);
  root.appendChild(shell);

  updateStats();
  syncLayout();
  void renderPreviewNow();

  mountGlobalFileDrop({
    label: 'Drop a Markdown file to edit',
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Markdown Editor', 'Markdown file');
      if (picked) {
        void openFile(picked);
      }
    },
  });

  void consumeFileFromHandoff().then((handoffFile) => {
    if (handoffFile) {
      dirty = false;
      void openFile(handoffFile);
    }
  });
}
