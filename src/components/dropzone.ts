import { prefersReducedMotion } from '../animations/animation-config.ts';
import { animateDropzoneTransition } from '../animations/scroll-reveals.ts';
import { clearFileHandoff, stageFilesForToolHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';
import { formatCount } from '../utils/pluralize.ts';
import { mountGlobalFileDrop } from './global-drop.ts';
import {
  createAlertIcon,
  createCloseIcon,
  createDropzoneIcon,
  createFileImageIcon,
  createFileMarkdownIcon,
  createFilePdfIcon,
  createPlusIcon,
} from './icons.ts';
import { getToolsForFileKind, renderToolRow, type DroppedFileKind } from './tools.ts';

const SUPPORTED_MIME: Readonly<Record<string, DroppedFileKind>> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'application/pdf': 'pdf',
  'text/markdown': 'markdown',
  'text/x-markdown': 'markdown',
  'text/html': 'html',
};

const SUPPORTED_EXT: Readonly<Record<string, DroppedFileKind>> = {
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  pdf: 'pdf',
  md: 'markdown',
  markdown: 'markdown',
  html: 'html',
  htm: 'html',
};

const MIXED_KIND_ERROR =
  'Drop files of the same type (multiple PDFs or multiple images) to open them together.';

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) {
    return '';
  }
  return filename.slice(dot + 1).toLowerCase();
}

function detectFileKind(file: File): DroppedFileKind | null {
  const byMime = SUPPORTED_MIME[file.type.toLowerCase()];
  if (byMime) {
    return byMime;
  }
  const ext = getExtension(file.name);
  return SUPPORTED_EXT[ext] ?? null;
}

function getKindSummaryLabel(kind: DroppedFileKind, count: number): string {
  if (kind === 'pdf') {
    return count === 1 ? 'PDF' : formatCount(count, 'PDF');
  }
  if (kind === 'image') {
    return count === 1 ? 'Image' : formatCount(count, 'image');
  }
  if (kind === 'html') {
    return count === 1 ? 'HTML' : formatCount(count, 'HTML file');
  }
  return count === 1 ? 'Markdown' : formatCount(count, 'Markdown file');
}

function getAcceptForKind(kind: DroppedFileKind): string {
  if (kind === 'pdf') {
    return '.pdf,application/pdf';
  }
  if (kind === 'image') {
    return 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
  }
  if (kind === 'html') {
    return 'text/html,.html,.htm';
  }
  return 'text/markdown,text/x-markdown,.md,.markdown';
}

function getMultiFileHelperText(kind: DroppedFileKind): string {
  if (kind === 'pdf') {
    return 'Split, reorder, PDF to Images, and PDF to Markdown work on one PDF at a time. Remove extra files to open them.';
  }
  if (kind === 'image') {
    return 'Crop, resize, convert, and compress edit one image at a time. Remove extra files to open them.';
  }
  return 'Markdown and HTML tools open one file at a time. Remove extra files to open them.';
}

export function mountHomepageDropzone(container: HTMLElement): () => void {
  container.textContent = '';
  void clearFileHandoff();

  const wrapper = document.createElement('div');
  wrapper.className = 'space-y-4';

  const stack = document.createElement('div');
  stack.className = 'dropzone-stage';

  const statusRegion = document.createElement('p');
  statusRegion.className = 'sr-only';
  statusRegion.setAttribute('aria-live', 'polite');

  const alertSlot = document.createElement('div');

  const privacyNote = document.createElement('p');
  privacyNote.className = 'text-center text-sm text-muted';
  privacyNote.textContent = 'Processed on your device. Never uploaded.';

  let activeLabel: HTMLLabelElement | null = null;
  let hasEmptyError = false;
  let selectedFiles: File[] = [];
  let selectedKind: DroppedFileKind | null = null;

  function clearAlert(): void {
    alertSlot.textContent = '';
  }

  function showAlert(message: string, variant: 'error' | 'warning'): void {
    alertSlot.textContent = '';
    const box = document.createElement('div');
    box.setAttribute('role', variant === 'error' ? 'alert' : 'status');
    box.setAttribute('data-inline-alert', variant);
    box.className =
      variant === 'error'
        ? 'flex items-start gap-2.5 rounded-[10px] bg-errorBg p-3 text-sm text-error'
        : 'flex items-start gap-2.5 rounded-[10px] bg-warningBg p-3 text-sm text-warning';

    const icon = createAlertIcon({ size: 20, className: 'mt-0.5 shrink-0' });
    const text = document.createElement('span');
    text.textContent = message;

    box.append(icon, text);
    alertSlot.appendChild(box);
  }

  function renderEmptyState(hasError = false): void {
    stack.textContent = '';
    stack.removeAttribute('data-drag-over');
    stack.removeAttribute('data-dropped');
    hasEmptyError = hasError;
    selectedFiles = [];
    selectedKind = null;

    const label = document.createElement('label');
    activeLabel = label;
    if (hasError) {
      label.setAttribute('data-error', 'true');
    }
    label.className = [
      'dropzone-surface flex min-h-[240px] sm:min-h-[300px] w-full cursor-pointer flex-col items-center justify-center rounded-[18px] border-2 border-dashed bg-surface px-6 py-10 sm:px-10 sm:py-12 text-center',
      hasError ? 'border-error' : 'border-borderStrong',
    ].join(' ');

    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept =
      'image/jpeg,image/png,image/webp,application/pdf,text/markdown,text/html,.jpg,.jpeg,.png,.webp,.pdf,.md,.markdown,.html,.htm';
    input.className = 'sr-only';

    const glyph = createDropzoneIcon({ size: 24, className: 'mb-4 text-brand' });

    const title = document.createElement('span');
    title.className = 'font-display text-xl sm:text-2xl font-bold tracking-[-0.02em] text-ink';
    title.textContent = 'Drop an image, PDF, or Markdown';

    const cta = document.createElement('span');
    cta.setAttribute('data-anim', 'hero-cta');
    cta.setAttribute('data-magnetic', '');
    cta.className =
      'mt-5 inline-flex h-11 items-center justify-center rounded-[10px] bg-brand px-6 font-sans text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px';
    cta.textContent = 'Choose files';

    const formats = document.createElement('div');
    formats.className = 'mt-6 flex flex-wrap items-center justify-center gap-2';

    const formatChips: Array<{ text: string; classes: string }> = [
      {
        text: 'JPG, PNG, WebP',
        classes: 'rounded-full bg-imageBg px-3 py-1 text-xs font-semibold text-image',
      },
      {
        text: 'PDF',
        classes: 'rounded-full bg-pdfBg px-3 py-1 text-xs font-semibold text-pdf',
      },
      {
        text: 'MD, HTML',
        classes: 'rounded-full bg-markdownBg px-3 py-1 text-xs font-semibold text-markdown',
      },
    ];

    for (const chip of formatChips) {
      const span = document.createElement('span');
      span.setAttribute('data-anim', 'hero-chip');
      span.className = chip.classes;
      span.textContent = chip.text;
      formats.appendChild(span);
    }

    input.addEventListener('change', () => {
      const selected = input.files ? Array.from(input.files) : [];
      if (selected.length > 0) {
        handleFiles(selected, false);
      }
      input.value = '';
    });

    label.append(input, glyph, title, cta, formats);
    stack.appendChild(label);
  }

  function renderMatchedState(warningMessage?: string): void {
    const files = selectedFiles;
    const kind = selectedKind;
    if (files.length === 0 || !kind) {
      renderEmptyState(false);
      return;
    }

    stack.textContent = '';
    stack.removeAttribute('data-drag-over');
    stack.removeAttribute('data-dropped');
    activeLabel = null;
    if (warningMessage) {
      showAlert(warningMessage, 'warning');
    } else {
      clearAlert();
    }

    const panel = document.createElement('div');
    panel.className =
      'dropzone-surface rounded-[18px] border border-borderSubtle bg-surface p-6 text-left';

    const fileHeader = document.createElement('div');
    fileHeader.className = 'flex items-center gap-3 border-b border-borderSubtle pb-3.5';

    const kindBadge = document.createElement('span');
    kindBadge.className =
      kind === 'image'
        ? 'shrink-0 text-image'
        : kind === 'pdf'
          ? 'shrink-0 text-pdf'
          : 'shrink-0 text-markdown';
    kindBadge.appendChild(
      kind === 'image'
        ? createFileImageIcon({ size: 24 })
        : kind === 'pdf'
          ? createFilePdfIcon({ size: 24 })
          : createFileMarkdownIcon({ size: 24 }),
    );

    const fileMeta = document.createElement('div');
    fileMeta.className = 'min-w-0 flex-1';

    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    const firstFile = files[0];

    const headerTitle = document.createElement('p');
    headerTitle.className = 'm-0 truncate text-sm font-semibold text-ink';
    if (files.length === 1 && firstFile) {
      headerTitle.title = firstFile.name;
      headerTitle.textContent = firstFile.name;
    } else {
      headerTitle.textContent = `${getKindSummaryLabel(kind, files.length)} selected`;
    }

    const fileDetails = document.createElement('p');
    fileDetails.className = 'm-0 mt-0.5 flex items-center gap-2 text-xs text-muted';

    const kindText = document.createElement('span');
    kindText.textContent =
      files.length === 1 ? getKindSummaryLabel(kind, 1) : formatCount(files.length, 'file');

    const sizeText = document.createElement('span');
    sizeText.className = 'font-mono tabular-nums';
    sizeText.textContent = formatFileSize(totalBytes);

    fileDetails.append(kindText, sizeText);
    fileMeta.append(headerTitle, fileDetails);
    fileHeader.append(kindBadge, fileMeta);
    panel.appendChild(fileHeader);

    if (files.length > 1) {
      const fileListEl = document.createElement('ul');
      fileListEl.setAttribute('data-homepage-file-list', '');
      fileListEl.className =
        'mt-3 max-h-40 list-none space-y-1.5 overflow-y-auto p-0 border-b border-borderSubtle pb-3';

      files.forEach((file, index) => {
        const li = document.createElement('li');
        li.setAttribute('data-homepage-file-item', '');
        li.setAttribute('data-file-name', file.name);
        li.className =
          'flex items-center gap-2 rounded-[6px] bg-recessed px-2.5 py-1.5 text-xs';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'min-w-0 flex-1 truncate font-medium text-ink';
        nameSpan.title = file.name;
        nameSpan.textContent = file.name;

        const itemSize = document.createElement('span');
        itemSize.className = 'shrink-0 font-mono tabular-nums text-muted';
        itemSize.textContent = formatFileSize(file.size);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.setAttribute('data-homepage-file-remove', '');
        removeBtn.setAttribute('aria-label', `Remove ${file.name}`);
        removeBtn.className =
          'inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-muted transition-colors hover:bg-surface hover:text-error';
        removeBtn.appendChild(createCloseIcon({ size: 20, className: 'h-4 w-4' }));
        removeBtn.addEventListener('click', () => {
          selectedFiles = selectedFiles.filter((_, idx) => idx !== index);
          if (selectedFiles.length === 0) {
            void clearFileHandoff();
            renderEmptyState(false);
            statusRegion.textContent = 'All files removed. Ready to choose files.';
            stack.querySelector<HTMLInputElement>('input[type="file"]')?.focus();
            return;
          }
          clearAlert();
          renderMatchedState();
          statusRegion.textContent = `${file.name} removed. ${formatCount(selectedFiles.length, 'file')} selected.`;
        });

        li.append(nameSpan, itemSize, removeBtn);
        fileListEl.appendChild(li);
      });

      panel.appendChild(fileListEl);
    }

    const matchingTools = getToolsForFileKind(kind, files.length);

    const toolsHeading = document.createElement('p');
    toolsHeading.className = 'm-0 mt-3.5 text-sm font-medium text-ink';
    toolsHeading.textContent =
      kind === 'image'
        ? 'Matching image tools'
        : kind === 'pdf'
          ? 'Matching PDF tools'
          : 'Matching Markdown tools';

    const list = document.createElement('div');
    list.className = 'mt-2 flex flex-col gap-1';

    for (const tool of matchingTools) {
      const row = renderToolRow(tool, true);
      if (row instanceof HTMLAnchorElement && tool.href) {
        const targetHref = tool.href;
        row.addEventListener('click', (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
            return;
          }
          event.preventDefault();
          void stageFilesForToolHandoff(selectedFiles).finally(() => {
            window.location.href = targetHref;
          });
        });
      }
      list.appendChild(row);
    }

    panel.append(toolsHeading, list);

    if (files.length > 1) {
      const singleNote = document.createElement('p');
      singleNote.setAttribute('data-homepage-multi-note', '');
      singleNote.className = 'm-0 mt-2.5 text-xs text-muted';
      singleNote.textContent = getMultiFileHelperText(kind);
      panel.appendChild(singleNote);
    }

    const actions = document.createElement('div');
    actions.className = 'mt-4 flex flex-wrap items-center gap-2 border-t border-borderSubtle pt-3';

    if (kind === 'pdf' || kind === 'image') {
      const addMoreLabel = document.createElement('label');
      addMoreLabel.setAttribute('data-homepage-add-more', '');
      addMoreLabel.className =
        'inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-borderStrong bg-recessed px-4 font-sans text-sm font-semibold text-ink transition-colors hover:bg-surface focus-within:outline focus-within:outline-2 focus-within:outline-brand';

      const addMoreInput = document.createElement('input');
      addMoreInput.type = 'file';
      addMoreInput.accept = getAcceptForKind(kind);
      addMoreInput.multiple = true;
      addMoreInput.className = 'sr-only';
      addMoreInput.addEventListener('change', () => {
        const added = addMoreInput.files ? Array.from(addMoreInput.files) : [];
        if (added.length > 0) {
          handleFiles(added, true);
        }
        addMoreInput.value = '';
      });

      addMoreLabel.append(
        addMoreInput,
        createPlusIcon({ size: 20, className: 'h-4 w-4' }),
        document.createTextNode('Add more files'),
      );
      actions.appendChild(addMoreLabel);
    }

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className =
      'inline-flex h-10 cursor-pointer items-center justify-center rounded-[10px] border border-borderStrong bg-surface px-4 font-sans text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
    resetBtn.textContent = files.length > 1 ? 'Choose different files' : 'Choose a different file';
    resetBtn.addEventListener('click', () => {
      void clearFileHandoff();
      clearAlert();
      renderEmptyState(false);
      statusRegion.textContent = 'Files cleared. Ready to choose files.';
      stack.querySelector<HTMLInputElement>('input[type="file"]')?.focus();
    });

    actions.appendChild(resetBtn);
    panel.appendChild(actions);
    stack.appendChild(panel);
    animateDropzoneTransition(panel);

    const summaryTarget =
      files.length === 1 && firstFile
        ? firstFile.name
        : getKindSummaryLabel(kind, files.length);
    statusRegion.textContent = `${summaryTarget} selected. Showing ${formatCount(matchingTools.length, 'matching tool')}.`;
  }

  function handleFiles(incoming: File[], append: boolean): void {
    if (incoming.length === 0) return;

    const validEntries: Array<{ file: File; kind: DroppedFileKind }> = [];
    const unsupported: File[] = [];

    for (const file of incoming) {
      const kind = detectFileKind(file);
      if (kind) {
        validEntries.push({ file, kind });
      } else {
        unsupported.push(file);
      }
    }

    if (validEntries.length === 0) {
      const sample = unsupported[0];
      const ext = sample ? getExtension(sample.name) : '';
      const extLabel = ext ? `.${ext}` : 'these';
      const msg = `Vite-File doesn't open ${extLabel} files yet. Supported formats: JPG, PNG, WebP, PDF, MD and HTML.`;
      if (!append || selectedFiles.length === 0) {
        renderEmptyState(true);
      }
      showAlert(msg, 'error');
      return;
    }

    const kinds = new Set(validEntries.map((entry) => entry.kind));
    if (append && selectedKind) {
      kinds.add(selectedKind);
    }

    if (kinds.size > 1) {
      if (!append || selectedFiles.length === 0) {
        renderEmptyState(true);
      }
      showAlert(MIXED_KIND_ERROR, 'error');
      return;
    }

    const nextKind = Array.from(kinds)[0];
    if (!nextKind) return;

    const validFiles = validEntries.map((entry) => entry.file);
    selectedFiles = append ? [...selectedFiles, ...validFiles] : validFiles;
    selectedKind = nextKind;

    const warningMessage =
      unsupported.length > 0
        ? `Skipped ${formatCount(unsupported.length, 'unsupported file')}.`
        : undefined;
    renderMatchedState(warningMessage);
  }

  const cleanupGlobalDrop = mountGlobalFileDrop({
    label: 'Drop anywhere to open files',
    onDragChange(active) {
      if (active) {
        stack.setAttribute('data-drag-over', 'true');
        if (activeLabel) {
          activeLabel.setAttribute('data-drag-active', 'true');
          activeLabel.classList.remove(
            'border-dashed',
            'border-borderStrong',
            'border-error',
            'bg-surface',
          );
          activeLabel.classList.add('border-solid', 'border-brand', 'bg-brandSoft');
        }
      } else {
        stack.removeAttribute('data-drag-over');
        if (activeLabel) {
          activeLabel.removeAttribute('data-drag-active');
          activeLabel.classList.remove('border-solid', 'border-brand', 'bg-brandSoft');
          activeLabel.classList.add(
            'border-dashed',
            hasEmptyError ? 'border-error' : 'border-borderStrong',
            'bg-surface',
          );
        }
      }
    },
    onDropFiles(dropped) {
      const rect = container.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        container.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'center',
        });
      }

      if (activeLabel) {
        stack.setAttribute('data-dropped', 'true');
        window.setTimeout(() => {
          stack.removeAttribute('data-dropped');
          handleFiles(dropped, false);
        }, 120);
      } else {
        handleFiles(dropped, false);
      }
    },
  });

  renderEmptyState(false);
  wrapper.append(stack, alertSlot, privacyNote, statusRegion);
  container.appendChild(wrapper);

  return cleanupGlobalDrop;
}
