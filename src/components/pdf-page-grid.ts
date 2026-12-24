import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfPageRotation } from '../operations/pdf/pdf-math.ts';
import {
  destroyPdfJsDocument,
  openPdfJsDocument,
  renderPdfPageThumbnailUrl,
} from '../operations/pdf/pdfjs-client.ts';

export interface PdfPageItem {
  id: string;
  sourcePageNumber: number;
  rotationDelta: PdfPageRotation;
}

export interface PdfPageGridOptions {
  pdfBytes: Uint8Array;
  items: readonly PdfPageItem[];
  selectedIds: ReadonlySet<string>;
  reorderable: boolean;
  onSelectChange: (nextSelectedIds: Set<string>) => void;
  onReorder?: (fromIndex: number, toIndex: number) => void;
  onLoadError?: (message: string) => void;
  onLoadErrorClear?: () => void;
}

export interface PdfPageGridHandle {
  element: HTMLDivElement;
  update: (items: readonly PdfPageItem[], selectedIds: ReadonlySet<string>) => void;
  dispose: () => void;
}

interface ThumbnailEntry {
  url: string;
  width: number;
  height: number;
}

interface CardThumbRefs {
  img: HTMLImageElement;
  placeholder: HTMLSpanElement;
}

const getThumbCacheKey = (sourcePageNumber: number, rotationDelta: PdfPageRotation): string =>
  `${sourcePageNumber}:${rotationDelta}`;

export function mountPdfPageGrid(
  container: HTMLElement,
  options: PdfPageGridOptions
): PdfPageGridHandle {
  let currentItems = [...options.items];
  let currentSelected = new Set(options.selectedIds);
  let lastAnchorIndex: number | null = null;
  let dragFromIndex: number | null = null;
  let pendingFocusIndex: number | null = null;
  let disposed = false;

  let pdfDoc: PDFDocumentProxy | null = null;
  let pdfDocPromise: Promise<PDFDocumentProxy | null> | null = null;
  let docLoadError: string | null = null;
  let activeRenderError: string | null = null;
  let isDrainingQueue = false;
  const thumbnailUrls = new Map<string, ThumbnailEntry>();
  const lastCachedByPage = new Map<number, { rotation: PdfPageRotation; entry: ThumbnailEntry }>();
  const inFlightKeys = new Set<string>();
  const failedErrors = new Map<string, string>();
  const cardRefsById = new Map<string, CardThumbRefs>();

  const syncRenderError = (): void => {
    if (disposed) return;
    let desiredError: string | null = docLoadError;
    if (desiredError === null) {
      for (const item of currentItems) {
        const msg = failedErrors.get(getThumbCacheKey(item.sourcePageNumber, item.rotationDelta));
        if (msg !== undefined) {
          desiredError = msg;
          break;
        }
      }
    }
    if (desiredError === activeRenderError) return;
    activeRenderError = desiredError;
    if (desiredError !== null) {
      options.onLoadError?.(desiredError);
    } else {
      options.onLoadErrorClear?.();
    }
  };

  const wrapper = document.createElement('div');
  wrapper.className = 'flex flex-col gap-3';

  const grid = document.createElement('div');
  grid.setAttribute('data-pdf-page-grid', '');
  grid.className = 'grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-4';

  const liveRegion = document.createElement('span');
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('role', 'status');

  const getColumnCount = (): number => {
    const children = Array.from(grid.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement
    );
    const first = children[0];
    if (!first) return 1;
    const firstTop = first.getBoundingClientRect().top;
    let count = 0;
    for (const child of children) {
      if (Math.abs(child.getBoundingClientRect().top - firstTop) <= 4) {
        count += 1;
      } else {
        break;
      }
    }
    return Math.max(1, count);
  };

  const toggleSelect = (index: number, shiftKey: boolean): void => {
    const item = currentItems[index];
    if (!item) return;

    const next = new Set(currentSelected);
    if (shiftKey && lastAnchorIndex !== null && lastAnchorIndex < currentItems.length) {
      const start = Math.min(lastAnchorIndex, index);
      const end = Math.max(lastAnchorIndex, index);
      for (let i = start; i <= end; i += 1) {
        const rangeItem = currentItems[i];
        if (rangeItem) next.add(rangeItem.id);
      }
    } else {
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.add(item.id);
      }
      lastAnchorIndex = index;
    }

    currentSelected = next;
    options.onSelectChange(new Set(next));
  };

  const triggerReorder = (fromIndex: number, toIndex: number): void => {
    if (!options.reorderable || !options.onReorder) return;
    if (toIndex < 0 || toIndex >= currentItems.length || fromIndex === toIndex) return;
    const moved = currentItems[fromIndex];
    pendingFocusIndex = toIndex;
    options.onReorder(fromIndex, toIndex);
    if (moved) {
      liveRegion.textContent = `Page ${moved.sourcePageNumber} moved to position ${toIndex + 1}.`;
    }
  };

  const renderCards = (): void => {
    const restoreFocusId =
      pendingFocusIndex === null &&
      document.activeElement instanceof HTMLElement &&
      grid.contains(document.activeElement)
        ? document.activeElement.getAttribute('data-page-id')
        : null;

    grid.textContent = '';
    cardRefsById.clear();

    currentItems.forEach((item, index) => {
      const isSelected = currentSelected.has(item.id);
      const rotText = item.rotationDelta !== 0 ? `, rotated ${item.rotationDelta}°` : '';

      const card = document.createElement('div');
      card.setAttribute('data-pdf-page-card', '');
      card.setAttribute('data-page-id', item.id);
      card.setAttribute('data-page-number', String(item.sourcePageNumber));
      card.setAttribute('data-page-index', String(index));
      card.setAttribute('role', 'button');
      card.setAttribute('aria-pressed', String(isSelected));
      card.setAttribute(
        'aria-label',
        options.reorderable
          ? `Page ${item.sourcePageNumber}, position ${index + 1} of ${currentItems.length}${rotText}. Space to select, Alt plus arrow keys to move.`
          : `Page ${item.sourcePageNumber}${rotText}. Press Space to select.`
      );
      card.tabIndex = 0;
      card.draggable = options.reorderable;
      card.className = isSelected
        ? 'group flex cursor-pointer flex-col overflow-hidden rounded-[10px] border-2 border-solid border-brand bg-surface transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2'
        : 'group flex cursor-pointer flex-col overflow-hidden rounded-[10px] border border-solid border-borderSubtle bg-surface transition-colors hover:border-borderStrong focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2';

      const thumbWell = document.createElement('div');
      thumbWell.className =
        'flex aspect-square w-full items-center justify-center overflow-hidden bg-recessed p-2.5';

      const key = getThumbCacheKey(item.sourcePageNumber, item.rotationDelta);
      const exact = thumbnailUrls.get(key);
      const hasFailed = docLoadError !== null || failedErrors.has(key);
      const fallback =
        exact || hasFailed
          ? undefined
          : (lastCachedByPage.get(item.sourcePageNumber) ??
            (() => {
              const base = thumbnailUrls.get(getThumbCacheKey(item.sourcePageNumber, 0));
              return base ? { rotation: 0 as PdfPageRotation, entry: base } : undefined;
            })());

      const img = document.createElement('img');
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      img.className =
        'h-auto w-auto max-h-full max-w-full rounded-[2px] border border-solid border-borderSubtle bg-surface object-contain';
      img.style.transform = '';

      const placeholder = document.createElement('span');
      placeholder.className = 'font-mono text-xs tabular-nums text-muted';
      placeholder.textContent = `Page ${item.sourcePageNumber}`;

      if (exact) {
        img.src = exact.url;
        img.width = exact.width;
        img.height = exact.height;
        img.setAttribute('data-rendered-rotation', String(item.rotationDelta));
        img.hidden = false;
        placeholder.hidden = true;
      } else if (fallback) {
        img.src = fallback.entry.url;
        img.width = fallback.entry.width;
        img.height = fallback.entry.height;
        img.setAttribute('data-rendered-rotation', String(fallback.rotation));
        img.hidden = false;
        placeholder.hidden = true;
      } else {
        img.hidden = true;
        img.removeAttribute('data-rendered-rotation');
        placeholder.hidden = false;
      }

      cardRefsById.set(item.id, { img, placeholder });
      thumbWell.append(img, placeholder);

      const caption = document.createElement('div');
      caption.className = isSelected
        ? 'flex items-center justify-between border-0 border-t border-solid border-borderSubtle bg-brandSoft px-2.5 py-1.5 font-mono text-[0.8125rem] font-semibold tabular-nums text-brand'
        : 'flex items-center justify-between border-0 border-t border-solid border-borderSubtle bg-surface px-2.5 py-1.5 font-mono text-[0.8125rem] tabular-nums text-muted';

      const numSpan = document.createElement('span');
      numSpan.textContent = String(index + 1);
      caption.appendChild(numSpan);

      if (item.sourcePageNumber !== index + 1 || item.rotationDelta !== 0) {
        const badge = document.createElement('span');
        badge.className = 'text-xs';
        badge.textContent =
          item.rotationDelta !== 0 ? `${item.rotationDelta}°` : `orig ${item.sourcePageNumber}`;
        caption.appendChild(badge);
      }

      card.append(thumbWell, caption);

      card.addEventListener('click', (event) => {
        toggleSelect(index, event.shiftKey);
      });

      card.addEventListener('keydown', (event) => {
        if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          toggleSelect(index, event.shiftKey);
          return;
        }
        if (options.reorderable && event.altKey) {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            triggerReorder(index, index - 1);
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            triggerReorder(index, index + 1);
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            const cols = getColumnCount();
            triggerReorder(index, index - cols);
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            const cols = getColumnCount();
            triggerReorder(index, index + cols);
          }
        }
      });

      if (options.reorderable) {
        card.addEventListener('dragstart', (event) => {
          dragFromIndex = index;
          card.style.boxShadow = 'var(--shadow-float)';
          grid.classList.add('select-none');
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', String(index));
          }
        });

        card.addEventListener('dragend', () => {
          dragFromIndex = null;
          card.style.boxShadow = '';
          grid.classList.remove('select-none');
        });

        card.addEventListener('dragover', (event) => {
          if (dragFromIndex === null) return;
          event.preventDefault();
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'move';
          }
        });

        card.addEventListener('drop', (event) => {
          if (dragFromIndex === null) return;
          event.preventDefault();
          event.stopPropagation();
          const from = dragFromIndex;
          dragFromIndex = null;
          card.style.boxShadow = '';
          grid.classList.remove('select-none');
          triggerReorder(from, index);
        });
      }

      grid.appendChild(card);
    });

    if (pendingFocusIndex !== null) {
      const target = grid.children.item(pendingFocusIndex);
      pendingFocusIndex = null;
      if (target instanceof HTMLElement) {
        target.focus();
      }
    } else if (restoreFocusId !== null) {
      for (const child of Array.from(grid.children)) {
        if (child instanceof HTMLElement && child.getAttribute('data-page-id') === restoreFocusId) {
          child.focus();
          break;
        }
      }
    }
    syncRenderError();
  };

  const ensurePdfDoc = (): Promise<PDFDocumentProxy | null> => {
    if (pdfDoc) return Promise.resolve(pdfDoc);
    if (disposed || docLoadError !== null) return Promise.resolve(null);
    if (!pdfDocPromise) {
      pdfDocPromise = openPdfJsDocument(options.pdfBytes)
        .then(async (opened) => {
          if (disposed) {
            await destroyPdfJsDocument(opened);
            return null;
          }
          pdfDoc = opened;
          return opened;
        })
        .catch((error: unknown) => {
          const msg =
            error instanceof Error && error.message
              ? error.message
              : 'Could not render PDF page previews.';
          docLoadError = msg;
          if (!disposed) {
            for (const refs of cardRefsById.values()) {
              refs.img.hidden = true;
              refs.img.removeAttribute('data-rendered-rotation');
              refs.placeholder.hidden = false;
            }
            syncRenderError();
          }
          return null;
        });
    }
    return pdfDocPromise;
  };

  const findNextMissingRender = (): {
    key: string;
    sourcePageNumber: number;
    rotationDelta: PdfPageRotation;
  } | null => {
    for (const item of currentItems) {
      const key = getThumbCacheKey(item.sourcePageNumber, item.rotationDelta);
      if (thumbnailUrls.has(key) || inFlightKeys.has(key) || failedErrors.has(key)) {
        continue;
      }
      return {
        key,
        sourcePageNumber: item.sourcePageNumber,
        rotationDelta: item.rotationDelta,
      };
    }
    return null;
  };

  const drainThumbnailQueue = async (): Promise<void> => {
    if (disposed || isDrainingQueue) return;
    isDrainingQueue = true;

    try {
      const doc = await ensurePdfDoc();
      if (!doc || disposed) return;

      while (!disposed) {
        const next = findNextMissingRender();
        if (!next) break;

        inFlightKeys.add(next.key);
        try {
          const thumb = await renderPdfPageThumbnailUrl(
            doc,
            next.sourcePageNumber,
            280,
            next.rotationDelta
          );
          if (disposed) {
            URL.revokeObjectURL(thumb.url);
            break;
          }

          const entry: ThumbnailEntry = {
            url: thumb.url,
            width: thumb.width,
            height: thumb.height,
          };
          thumbnailUrls.set(next.key, entry);
          lastCachedByPage.set(next.sourcePageNumber, {
            rotation: next.rotationDelta,
            entry,
          });

          for (const item of currentItems) {
            if (
              item.sourcePageNumber === next.sourcePageNumber &&
              item.rotationDelta === next.rotationDelta
            ) {
              const refs = cardRefsById.get(item.id);
              if (refs) {
                refs.img.src = entry.url;
                refs.img.width = entry.width;
                refs.img.height = entry.height;
                refs.img.style.transform = '';
                refs.img.setAttribute('data-rendered-rotation', String(next.rotationDelta));
                refs.img.hidden = false;
                refs.placeholder.hidden = true;
              }
            }
          }
          syncRenderError();
        } catch (error: unknown) {
          if (!disposed) {
            const msg =
              error instanceof Error && error.message
                ? error.message
                : 'Could not render PDF page previews.';
            failedErrors.set(next.key, msg);
            for (const item of currentItems) {
              if (
                item.sourcePageNumber === next.sourcePageNumber &&
                item.rotationDelta === next.rotationDelta
              ) {
                const refs = cardRefsById.get(item.id);
                if (refs) {
                  refs.img.hidden = true;
                  refs.img.removeAttribute('data-rendered-rotation');
                  refs.placeholder.hidden = false;
                }
              }
            }
            syncRenderError();
          }
        } finally {
          inFlightKeys.delete(next.key);
        }
      }
    } finally {
      isDrainingQueue = false;
    }
  };

  renderCards();
  wrapper.append(grid, liveRegion);
  container.appendChild(wrapper);
  void drainThumbnailQueue();

  return {
    element: wrapper,
    update(items, selectedIds): void {
      currentItems = [...items];
      currentSelected = new Set(selectedIds);
      renderCards();
      void drainThumbnailQueue();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (pdfDoc) {
        const docToDestroy = pdfDoc;
        pdfDoc = null;
        void destroyPdfJsDocument(docToDestroy);
      }
      for (const entry of thumbnailUrls.values()) {
        URL.revokeObjectURL(entry.url);
      }
      thumbnailUrls.clear();
      lastCachedByPage.clear();
      inFlightKeys.clear();
      failedErrors.clear();
      docLoadError = null;
      activeRenderError = null;
      cardRefsById.clear();
      wrapper.remove();
    },
  };
}
