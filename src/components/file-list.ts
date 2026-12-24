import { formatFileSize } from '../utils/format-size.ts';
import {
  createArrowDownIcon,
  createArrowUpIcon,
  createCloseIcon,
  createFileImageIcon,
  createFilePdfIcon,
  createGripIcon,
} from './icons.ts';

export interface FileListItem {
  id: string;
  file: File;
  kind: 'pdf' | 'image';
  metaText?: string;
  thumbnailUrl?: string;
}

export interface FileListOptions {
  items: readonly FileListItem[];
  onReorder: (fromIndex: number, toIndex: number) => void;
  onRemove: (id: string) => void;
}

export interface FileListHandle {
  element: HTMLDivElement;
  update: (items: readonly FileListItem[]) => void;
}

export function mountFileList(
  container: HTMLElement,
  options: FileListOptions
): FileListHandle {
  let currentItems = [...options.items];
  let dragFromIndex: number | null = null;
  let pendingFocusIndex: number | null = null;

  const wrapper = document.createElement('div');
  wrapper.className = 'flex flex-col gap-2';

  const list = document.createElement('ul');
  list.setAttribute('data-file-list', '');
  list.className = 'm-0 flex list-none flex-col gap-2 p-0';

  const liveRegion = document.createElement('span');
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('role', 'status');

  const moveRow = (fromIndex: number, toIndex: number): void => {
    if (toIndex < 0 || toIndex >= currentItems.length || fromIndex === toIndex) return;
    const moved = currentItems[fromIndex];
    pendingFocusIndex = toIndex;
    options.onReorder(fromIndex, toIndex);
    if (moved) {
      liveRegion.textContent = `Moved ${moved.file.name} to position ${toIndex + 1} of ${currentItems.length}.`;
    }
  };

  const render = (): void => {
    list.textContent = '';

    currentItems.forEach((item, index) => {
      const li = document.createElement('li');
      li.setAttribute('data-file-row', '');
      li.setAttribute('data-file-index', String(index));
      li.setAttribute('data-file-name', item.file.name);
      li.tabIndex = 0;
      li.draggable = true;
      li.setAttribute(
        'aria-label',
        `${item.file.name}, item ${index + 1} of ${currentItems.length}. Press Alt plus Up or Down arrows to reorder.`
      );
      li.className =
        'flex flex-wrap items-center gap-2 rounded-[10px] border border-solid border-borderSubtle bg-surface px-3 py-2.5 transition-colors sm:flex-nowrap sm:gap-2.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand';

      const grip = document.createElement('span');
      grip.setAttribute('aria-hidden', 'true');
      grip.className = 'shrink-0 cursor-grab text-muted';
      grip.appendChild(createGripIcon({ size: 20, className: 'h-4 w-4' }));

      let visualEl: HTMLElement;
      if (item.thumbnailUrl) {
        const thumbFrame = document.createElement('span');
        thumbFrame.className =
          'flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-solid border-borderSubtle bg-recessed';

        const img = document.createElement('img');
        img.setAttribute('data-file-thumbnail', '');
        img.alt = '';
        img.width = 44;
        img.height = 44;
        img.decoding = 'async';
        img.draggable = false;
        img.className = 'block h-full w-full object-cover';
        img.addEventListener(
          'error',
          () => {
            const fallback = document.createElement('span');
            fallback.className =
              item.kind === 'pdf'
                ? 'inline-flex shrink-0 items-center justify-center text-pdf'
                : 'inline-flex shrink-0 items-center justify-center text-image';
            fallback.appendChild(
              item.kind === 'pdf'
                ? createFilePdfIcon({ size: 20 })
                : createFileImageIcon({ size: 20 })
            );
            thumbFrame.replaceChildren(fallback);
          },
          { once: true }
        );
        img.src = item.thumbnailUrl;
        thumbFrame.appendChild(img);
        visualEl = thumbFrame;
      } else {
        const kindIcon = document.createElement('span');
        kindIcon.className = item.kind === 'pdf' ? 'shrink-0 text-pdf' : 'shrink-0 text-image';
        kindIcon.appendChild(
          item.kind === 'pdf'
            ? createFilePdfIcon({ size: 20 })
            : createFileImageIcon({ size: 20 })
        );
        visualEl = kindIcon;
      }

      const metaCol = document.createElement('div');
      metaCol.className = 'min-w-0 flex-1';

      const nameEl = document.createElement('p');
      nameEl.className = 'm-0 truncate text-sm font-medium text-ink';
      nameEl.title = item.file.name;
      nameEl.textContent = item.file.name;

      const subRow = document.createElement('div');
      subRow.className =
        'mt-0.5 flex flex-wrap items-center gap-2.5 font-mono text-[0.8125rem] tabular-nums text-muted';

      const sizeEl = document.createElement('span');
      sizeEl.textContent = formatFileSize(item.file.size);
      subRow.appendChild(sizeEl);

      if (item.metaText) {
        const metaEl = document.createElement('span');
        metaEl.textContent = item.metaText;
        subRow.appendChild(metaEl);
      }

      metaCol.append(nameEl, subRow);

      const actions = document.createElement('div');
      actions.className = 'flex w-full shrink-0 items-center justify-end gap-1 sm:w-auto sm:justify-start';

      const iconBtnClass =
        'inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] text-muted transition-colors hover:bg-recessed hover:text-ink disabled:cursor-not-allowed disabled:opacity-40';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.setAttribute('data-file-move-up', '');
      upBtn.setAttribute('aria-label', `Move ${item.file.name} up`);
      upBtn.disabled = index === 0;
      upBtn.className = iconBtnClass;
      upBtn.appendChild(createArrowUpIcon({ size: 20, className: 'h-4 w-4' }));
      upBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        moveRow(index, index - 1);
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.setAttribute('data-file-move-down', '');
      downBtn.setAttribute('aria-label', `Move ${item.file.name} down`);
      downBtn.disabled = index === currentItems.length - 1;
      downBtn.className = iconBtnClass;
      downBtn.appendChild(createArrowDownIcon({ size: 20, className: 'h-4 w-4' }));
      downBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        moveRow(index, index + 1);
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.setAttribute('data-file-remove', '');
      removeBtn.setAttribute('aria-label', `Remove ${item.file.name}`);
      removeBtn.className =
        'inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] text-muted transition-colors hover:bg-errorBg hover:text-error';
      removeBtn.appendChild(createCloseIcon({ size: 20, className: 'h-4 w-4' }));
      removeBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        liveRegion.textContent = `Removed ${item.file.name}.`;
        options.onRemove(item.id);
      });

      actions.append(upBtn, downBtn, removeBtn);
      li.append(grip, visualEl, metaCol, actions);

      li.addEventListener('keydown', (event) => {
        if (event.target !== li || !event.altKey) return;
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          moveRow(index, index - 1);
        } else if (event.key === 'ArrowDown') {
          event.preventDefault();
          moveRow(index, index + 1);
        }
      });

      li.addEventListener('dragstart', (event) => {
        dragFromIndex = index;
        li.style.boxShadow = 'var(--shadow-float)';
        list.classList.add('select-none');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(index));
        }
      });

      li.addEventListener('dragend', () => {
        dragFromIndex = null;
        li.style.boxShadow = '';
        list.classList.remove('select-none');
      });

      li.addEventListener('dragover', (event) => {
        if (dragFromIndex === null) return;
        event.preventDefault();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = 'move';
        }
      });

      li.addEventListener('drop', (event) => {
        if (dragFromIndex === null) return;
        event.preventDefault();
        event.stopPropagation();
        const from = dragFromIndex;
        dragFromIndex = null;
        li.style.boxShadow = '';
        list.classList.remove('select-none');
        moveRow(from, index);
      });

      list.appendChild(li);
    });

    if (pendingFocusIndex !== null) {
      const targetRow = list.children.item(pendingFocusIndex);
      pendingFocusIndex = null;
      if (targetRow instanceof HTMLElement) {
        targetRow.focus();
      }
    }
  };

  render();
  wrapper.append(list, liveRegion);
  container.appendChild(wrapper);

  return {
    element: wrapper,
    update(items): void {
      currentItems = [...items];
      render();
    },
  };
}
