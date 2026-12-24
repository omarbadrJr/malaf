import { formatCount } from '../utils/pluralize.ts';
import { createDropzoneIcon } from './icons.ts';
import { showToast } from './toast.ts';

export function selectSingleDroppedFile(
  files: File[],
  toolName: string,
  kindLabel: string,
): File | null {
  const first = files[0];
  if (!first) return null;
  if (files.length > 1) {
    const extraCount = files.length - 1;
    showToast(
      `${toolName} opens one ${kindLabel} at a time. Opened ${first.name} and skipped ${formatCount(extraCount, 'other file')}.`,
    );
  }
  return first;
}

export interface GlobalFileDropOptions {
  onDrop?: (file: File) => void;
  onDropFiles?: (files: File[]) => void;
  onDragChange?: (active: boolean) => void;
  label?: string;
}

function isFileDrag(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

export function mountGlobalFileDrop(options: GlobalFileDropOptions): () => void {
  const { onDrop, onDropFiles, onDragChange, label = 'Drop anywhere to open file' } = options;

  const overlay = document.createElement('div');
  overlay.setAttribute('data-global-drop-overlay', '');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.className =
    'pointer-events-none fixed inset-3 z-40 hidden items-start justify-center rounded-[18px] border-2 border-dashed border-brand pt-6';
  overlay.hidden = true;

  const pill = document.createElement('div');
  pill.className =
    'inline-flex items-center gap-2 rounded-full border border-brand bg-surface px-4 py-2 text-sm font-semibold text-ink';
  pill.style.boxShadow = 'var(--shadow-float)';

  const icon = createDropzoneIcon({ size: 20, className: 'shrink-0 text-brand' });
  const text = document.createElement('span');
  text.textContent = label;

  pill.append(icon, text);
  overlay.appendChild(pill);
  document.body.appendChild(overlay);

  let dragDepth = 0;
  let isActive = false;

  const setActive = (next: boolean): void => {
    if (isActive === next) return;
    isActive = next;
    overlay.hidden = !next;
    overlay.classList.toggle('hidden', !next);
    overlay.classList.toggle('flex', next);
    onDragChange?.(next);
  };

  const resetDrag = (): void => {
    dragDepth = 0;
    setActive(false);
  };

  const handleDragEnter = (event: DragEvent): void => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth += 1;
    setActive(true);
  };

  const handleDragOver = (event: DragEvent): void => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!isActive) {
      setActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent): void => {
    if (!isActive) return;
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 || event.relatedTarget === null) {
      resetDrag();
    }
  };

  const handleDrop = (event: DragEvent): void => {
    const fileList = event.dataTransfer?.files;
    const files = fileList ? Array.from(fileList) : [];
    const firstFile = files[0];
    if (files.length === 0 && !isFileDrag(event)) return;
    event.preventDefault();
    resetDrag();
    if (files.length > 0 && onDropFiles) {
      onDropFiles(files);
    } else if (firstFile && onDrop) {
      onDrop(firstFile);
    }
  };

  const handleBlur = (): void => {
    resetDrag();
  };

  const handleVisibilityChange = (): void => {
    if (document.hidden) {
      resetDrag();
    }
  };

  window.addEventListener('dragenter', handleDragEnter);
  window.addEventListener('dragover', handleDragOver);
  window.addEventListener('dragleave', handleDragLeave);
  window.addEventListener('drop', handleDrop);
  window.addEventListener('blur', handleBlur);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  return () => {
    window.removeEventListener('dragenter', handleDragEnter);
    window.removeEventListener('dragover', handleDragOver);
    window.removeEventListener('dragleave', handleDragLeave);
    window.removeEventListener('drop', handleDrop);
    window.removeEventListener('blur', handleBlur);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    overlay.remove();
  };
}
