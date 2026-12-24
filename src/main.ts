import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import './styles/tokens.css';

import { prefersReducedMotion } from './animations/animation-config.ts';
import { initHeroEntrance } from './animations/hero-entrance.ts';
import { initInteractions } from './animations/interactions.ts';
import { initLenis } from './animations/lenis.ts';
import { animateFilterTransition, initScrollReveals } from './animations/scroll-reveals.ts';
import { initWorkflowStory } from './animations/workflow-story.ts';
import { mountHomepageDropzone } from './components/dropzone.ts';
import {
  createCloseIcon,
  createCompressIcon,
  createCropIcon,
  createFileImageIcon,
  createFileMarkdownIcon,
  createFilePdfIcon,
  createMergeIcon,
  createSearchIcon,
} from './components/icons.ts';
import { mountSiteFooter } from './components/site-footer.ts';
import { mountThemeSwitch } from './components/theme-switch.ts';
import {
  TOOLS,
  getToolSearchHaystack,
  getToolSearchTokens,
  renderToolRow,
  type ToolCategory,
} from './components/tools.ts';

type FilterValue = 'all' | ToolCategory;

const FILTER_OPTIONS: ReadonlyArray<{ value: FilterValue; label: string }> = [
  { value: 'all', label: 'All tools' },
  { value: 'image', label: 'Images' },
  { value: 'pdf', label: 'PDF' },
  { value: 'markdown', label: 'Markdown' },
];

const numberFormatter = new Intl.NumberFormat('en-US');

function formatToolCount(count: number): string {
  return `${numberFormatter.format(count)} ${count === 1 ? 'tool' : 'tools'}`;
}

function getFilterLabel(value: FilterValue): string {
  return FILTER_OPTIONS.find((option) => option.value === value)?.label ?? 'All tools';
}

const toolHaystacks = new Map(
  TOOLS.map((tool) => [tool.id, getToolSearchHaystack(tool)] as const),
);

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const dropzoneEl = document.querySelector<HTMLElement>('[data-homepage-dropzone]');
const cleanupDropzone = dropzoneEl ? mountHomepageDropzone(dropzoneEl) : () => {};

function mountDropzoneTileIcons(): void {
  const slots = document.querySelectorAll<HTMLElement>('[data-tile-icon]');
  for (const slot of slots) {
    const kind = slot.dataset['tileIcon'];
    if (kind === 'image') {
      slot.appendChild(createFileImageIcon({ size: 24 }));
    } else if (kind === 'crop') {
      slot.appendChild(createCropIcon({ size: 24 }));
    } else if (kind === 'markdown') {
      slot.appendChild(createFileMarkdownIcon({ size: 24 }));
    } else if (kind === 'pdf') {
      slot.appendChild(createFilePdfIcon({ size: 24 }));
    } else if (kind === 'compress') {
      slot.appendChild(createCompressIcon({ size: 24 }));
    } else if (kind === 'merge') {
      slot.appendChild(createMergeIcon({ size: 24 }));
    }
  }
}

function mountFloatIcons(): void {
  const slots = document.querySelectorAll<HTMLElement>('[data-float-icon]');
  for (const slot of slots) {
    const kind = slot.dataset['floatIcon'];
    if (kind === 'image') {
      slot.appendChild(createFileImageIcon({ size: 24 }));
    } else if (kind === 'crop') {
      slot.appendChild(createCropIcon({ size: 20 }));
    } else if (kind === 'pdf') {
      slot.appendChild(createFilePdfIcon({ size: 24 }));
    } else if (kind === 'markdown') {
      slot.appendChild(createFileMarkdownIcon({ size: 20 }));
    }
  }
}

mountFloatIcons();
mountDropzoneTileIcons();

function mountToolDirectory(category: ToolCategory): void {
  const container = document.querySelector<HTMLElement>(`[data-tool-list="${category}"]`);
  if (!container) return;

  container.textContent = '';
  const items = TOOLS.filter((tool) => tool.category === category);
  for (const tool of items) {
    container.appendChild(renderToolRow(tool));
  }
}

mountToolDirectory('image');
mountToolDirectory('pdf');
mountToolDirectory('markdown');

function mountCategoryFilter(): () => void {
  const container = document.querySelector<HTMLElement>('[data-category-filter]');
  if (!container) return () => {};

  const searchInput = document.querySelector<HTMLInputElement>('[data-tool-search]');
  const searchIcon = document.querySelector<HTMLElement>('[data-tool-search-icon]');
  const searchClear = document.querySelector<HTMLButtonElement>('[data-tool-search-clear]');
  const searchClearIcon = document.querySelector<HTMLElement>('[data-tool-search-clear-icon]');
  const emptyState = document.querySelector<HTMLElement>('[data-tool-search-empty]');
  const emptyQuery = document.querySelector<HTMLElement>('[data-tool-search-empty-query]');
  const emptyScope = document.querySelector<HTMLElement>('[data-tool-search-empty-scope]');
  const emptyClear = document.querySelector<HTMLButtonElement>('[data-tool-search-empty-clear]');

  searchIcon?.appendChild(createSearchIcon({ size: 20 }));
  searchClearIcon?.appendChild(createCloseIcon({ size: 20 }));

  let activeFilter: FilterValue = 'all';
  let query = searchInput?.value ?? '';
  let announceTimer: number | null = null;
  const buttons = new Map<FilterValue, HTMLButtonElement>();
  const listenerController = new AbortController();
  const { signal } = listenerController;

  const liveRegion = document.createElement('span');
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');

  const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-category-section]'));

  type AnnounceMode = 'none' | 'now' | 'delayed';

  function buildStatusMessage(totalMatches: number, trimmedQuery: string): string {
    const categoryLabel = getFilterLabel(activeFilter);
    if (trimmedQuery !== '') {
      if (totalMatches === 0) {
        return activeFilter === 'all'
          ? `No tools match "${trimmedQuery}".`
          : `No tools match "${trimmedQuery}" in ${categoryLabel}.`;
      }
      const countLabel = formatToolCount(totalMatches);
      return activeFilter === 'all'
        ? `Showing ${countLabel} for "${trimmedQuery}".`
        : `Showing ${countLabel} for "${trimmedQuery}" in ${categoryLabel}.`;
    }
    const countLabel = formatToolCount(totalMatches);
    return activeFilter === 'all'
      ? `Showing all ${countLabel}.`
      : `Showing ${countLabel} in ${categoryLabel}.`;
  }

  function scheduleAnnouncement(
    mode: AnnounceMode,
    totalMatches: number,
    trimmedQuery: string,
  ): void {
    if (mode === 'none') return;
    if (announceTimer !== null) {
      window.clearTimeout(announceTimer);
      announceTimer = null;
    }
    const message = buildStatusMessage(totalMatches, trimmedQuery);
    if (mode === 'now') {
      liveRegion.textContent = message;
      return;
    }
    announceTimer = window.setTimeout(() => {
      liveRegion.textContent = message;
      announceTimer = null;
    }, 250);
  }

  function applyState(options: { announce: AnnounceMode; animate: boolean }): void {
    const tokens = getToolSearchTokens(query);
    const trimmedQuery = query.trim();
    const visibleSections: HTMLElement[] = [];
    let totalMatches = 0;

    for (const [value, btn] of buttons.entries()) {
      const isActive = value === activeFilter;
      btn.setAttribute('aria-pressed', String(isActive));
      btn.className = isActive
        ? 'cursor-pointer rounded-full border border-brand bg-brand px-3.5 py-1.5 font-sans text-sm font-semibold text-brandInk transition-colors active:translate-y-px'
        : 'cursor-pointer rounded-full border border-borderStrong bg-surface px-3.5 py-1.5 font-sans text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
    }

    for (const section of sections) {
      const sectionCategory = section.dataset['categorySection'];
      const categoryMatches = activeFilter === 'all' || sectionCategory === activeFilter;
      const rows = Array.from(section.querySelectorAll<HTMLElement>('[data-anim="tool-row"]'));
      let sectionMatches = 0;

      for (const row of rows) {
        const toolId = row.dataset['toolId'];
        const haystack = (toolId ? toolHaystacks.get(toolId) : undefined) ?? '';
        const matchesQuery =
          tokens.length === 0 || tokens.every((token) => haystack.includes(token));
        const visible = categoryMatches && matchesQuery;
        row.hidden = !visible;
        if (visible) {
          sectionMatches += 1;
        }
      }

      const sectionVisible = categoryMatches && sectionMatches > 0;
      section.hidden = !sectionVisible;
      totalMatches += sectionMatches;

      const countEl = section.querySelector<HTMLElement>('[data-tool-count]');
      if (countEl) {
        countEl.textContent = formatToolCount(sectionMatches);
      }
      if (sectionVisible) {
        visibleSections.push(section);
      }
    }

    if (emptyState) {
      emptyState.hidden = totalMatches > 0;
    }
    if (emptyQuery) {
      emptyQuery.textContent = trimmedQuery;
    }
    if (emptyScope) {
      emptyScope.textContent =
        activeFilter === 'all' ? '' : ` in ${getFilterLabel(activeFilter)}`;
    }
    if (searchClear) {
      searchClear.hidden = query.length === 0;
    }

    if (options.animate) {
      animateFilterTransition(visibleSections);
    }
    scheduleAnnouncement(options.announce, totalMatches, trimmedQuery);
  }

  function setQuery(
    nextQuery: string,
    options: { announce: AnnounceMode; animate: boolean },
  ): void {
    query = nextQuery;
    if (searchInput && searchInput.value !== nextQuery) {
      searchInput.value = nextQuery;
    }
    applyState(options);
  }

  function clearSearch(focusInput: boolean): void {
    setQuery('', { announce: 'now', animate: true });
    if (focusInput) {
      searchInput?.focus();
    }
  }

  function resetDirectoryFilters(): void {
    activeFilter = 'all';
    setQuery('', { announce: 'none', animate: false });
  }

  for (const option of FILTER_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = option.label;
    btn.addEventListener(
      'click',
      () => {
        activeFilter = option.value;
        applyState({ announce: 'now', animate: true });
      },
      { signal },
    );
    buttons.set(option.value, btn);
    container.appendChild(btn);
  }

  container.appendChild(liveRegion);
  applyState({ announce: 'none', animate: false });

  if (searchInput) {
    let isComposing = false;

    searchInput.addEventListener(
      'compositionstart',
      () => {
        isComposing = true;
      },
      { signal },
    );
    searchInput.addEventListener(
      'compositionend',
      () => {
        isComposing = false;
        setQuery(searchInput.value, { announce: 'delayed', animate: false });
      },
      { signal },
    );
    searchInput.addEventListener(
      'input',
      () => {
        if (isComposing) return;
        setQuery(searchInput.value, { announce: 'delayed', animate: false });
      },
      { signal },
    );
    searchInput.addEventListener(
      'search',
      () => {
        if (searchInput.value === query) return;
        setQuery(searchInput.value, { announce: 'now', animate: true });
      },
      { signal },
    );
    searchInput.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || searchInput.value === '') return;
        event.preventDefault();
        clearSearch(true);
      },
      { signal },
    );
  }

  searchClear?.addEventListener(
    'click',
    () => {
      clearSearch(true);
    },
    { signal },
  );

  emptyClear?.addEventListener(
    'click',
    () => {
      clearSearch(true);
    },
    { signal },
  );

  const navLinks = document.querySelectorAll<HTMLAnchorElement>('[data-nav-category]');
  for (const link of navLinks) {
    link.addEventListener(
      'click',
      () => {
        if (activeFilter !== 'all' || query !== '') {
          resetDirectoryFilters();
        }
      },
      { signal },
    );
  }

  function getHashId(): string {
    const raw = window.location.hash;
    if (!raw || raw.length <= 1) return '';
    try {
      return decodeURIComponent(raw.slice(1));
    } catch {
      return raw.slice(1);
    }
  }

  function reconcileHashTarget(event: Event): void {
    const hashId = getHashId();
    if (!hashId || hashId === 'main') return;

    const target = document.getElementById(hashId);
    if (!target) return;

    const targetSection = sections.find(
      (section) => section === target || section.contains(target),
    );
    if (!targetSection || !targetSection.hidden) return;

    resetDirectoryFilters();

    if (event.isTrusted) {
      target.scrollIntoView({ block: 'start' });
    }
  }

  window.addEventListener('hashchange', reconcileHashTarget, { signal });
  window.addEventListener('popstate', reconcileHashTarget, { signal });

  return () => {
    if (announceTimer !== null) {
      window.clearTimeout(announceTimer);
      announceTimer = null;
    }
    listenerController.abort();
  };
}

const cleanupCategoryFilter = mountCategoryFilter();

const cleanupLenis = initLenis();
const cleanupHero = initHeroEntrance();
const cleanupInteractions = initInteractions();
const cleanupWorkflow = initWorkflowStory();
const cleanupReveals = initScrollReveals();

let physicsDisposed = false;
let cleanupHeroPhysics: (() => void) | null = null;
let physicsTimer = 0;
let cancelPhysicsTrigger: (() => void) | null = null;

if (!prefersReducedMotion() && document.querySelector('.hero-tile-mark')) {
  const startedAtTop = window.scrollY < 24;
  let loaded = false;

  const loadPhysics = (): void => {
    if (loaded || physicsDisposed) return;
    loaded = true;
    cancelPhysicsTrigger?.();
    cancelPhysicsTrigger = null;
    void import('./animations/hero-physics.ts').then((mod) => {
      if (physicsDisposed) return;
      cleanupHeroPhysics = mod.startHeroPhysics({ startedAtTop });
    });
  };

  const onFirstScroll = (): void => {
    loadPhysics();
  };

  window.addEventListener('scroll', onFirstScroll, { passive: true, once: true });
  cancelPhysicsTrigger = () => {
    window.clearTimeout(physicsTimer);
    window.removeEventListener('scroll', onFirstScroll);
  };

  const fontsReady = document.fonts ? document.fonts.ready.catch(() => {}) : Promise.resolve();
  void fontsReady.then(() => {
    if (loaded || physicsDisposed) return;
    physicsTimer = window.setTimeout(loadPhysics, 950);
  });
}

const onPageHide = (event: PageTransitionEvent): void => {
  if (event.persisted) return;
  window.removeEventListener('pagehide', onPageHide);
  physicsDisposed = true;
  cancelPhysicsTrigger?.();
  cleanupHeroPhysics?.();
  cleanupDropzone();
  cleanupCategoryFilter();
  cleanupLenis();
  cleanupHero();
  cleanupInteractions();
  cleanupWorkflow();
  cleanupReveals();
};

window.addEventListener('pagehide', onPageHide);

if (import.meta.env.DEV) {
  const previewParam = new URLSearchParams(window.location.search).get('3d-preview');
  if (previewParam === 'operation') {
    void (async () => {
      const [{ OperationController }, { mountOperationAnimation }] = await Promise.all([
        import('./operations/shared/operation-controller.ts'),
        import('./components/operation-animation.ts'),
      ]);

      const overlay = document.createElement('div');
      overlay.setAttribute('data-3d-preview-overlay', '');
      overlay.className = 'fixed inset-0 z-50 flex items-center justify-center bg-ground p-6';

      const card = document.createElement('div');
      card.className =
        'flex w-full max-w-xl flex-col gap-4 rounded-[14px] border border-borderStrong bg-surface p-5';

      const header = document.createElement('div');
      header.className = 'flex items-center justify-between gap-4';

      const title = document.createElement('p');
      title.className = 'font-display text-base font-semibold text-ink';
      title.textContent = 'Operation Animation Harness';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-3d-preview-close', '');
      closeBtn.className =
        'cursor-pointer rounded-[6px] border border-borderStrong bg-recessed px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-surface';
      closeBtn.textContent = 'Close';

      const hostEl = document.createElement('div');
      const actionsRow = document.createElement('div');
      actionsRow.className = 'flex items-center gap-2';

      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.setAttribute('data-3d-preview-run', '');
      runBtn.className =
        'cursor-pointer rounded-[10px] bg-brand px-4 py-2 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover';
      runBtn.textContent = 'Run simulated';

      header.append(title, closeBtn);
      actionsRow.append(runBtn);
      card.append(header, hostEl, actionsRow);
      overlay.appendChild(card);
      document.body.appendChild(overlay);

      const controller = new OperationController<void, string>();
      const animHandle = mountOperationAnimation(hostEl, {
        controller,
        scene: 'compression',
        persistentStage: true,
      });

      runBtn.addEventListener('click', () => {
        void controller.run(undefined, async (_input, ctx) => {
          ctx.reportProgress({ ratio: null, label: 'Compressing image…' });
          await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(resolve, 1600);
            ctx.signal.addEventListener(
              'abort',
              () => {
                window.clearTimeout(timer);
                reject(new DOMException('Aborted', 'AbortError'));
              },
              { once: true },
            );
          });
          return 'simulated-output';
        });
      });

      closeBtn.addEventListener(
        'click',
        () => {
          controller.reset();
          animHandle.dispose();
          overlay.remove();
        },
        { once: true },
      );
    })();
  } else if (previewParam) {
    void (async () => {
      const mod = await import('./animations/3d/index.ts');
      if (!(previewParam in mod.MODEL_PATHS)) return;

      const modelId = previewParam as keyof typeof mod.MODEL_PATHS;
      const attr = document.documentElement.getAttribute('data-theme');
      const isDark =
        attr === 'dark' ||
        (attr !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);

      const overlay = document.createElement('div');
      overlay.setAttribute('data-3d-preview-overlay', '');
      overlay.className =
        'fixed inset-0 z-50 flex items-center justify-center bg-ground p-6';

      const card = document.createElement('div');
      card.className =
        'flex w-full max-w-xl flex-col gap-3 rounded-[14px] border border-borderStrong bg-surface p-5';

      const header = document.createElement('div');
      header.className = 'flex items-center justify-between gap-4';

      const title = document.createElement('p');
      title.className = 'font-mono text-sm font-semibold text-ink';
      title.textContent = `3D Preview: ${modelId}`;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-3d-preview-close', '');
      closeBtn.className =
        'cursor-pointer rounded-[6px] border border-borderStrong bg-recessed px-3 py-1.5 font-sans text-sm font-medium text-ink transition-colors hover:bg-surface';
      closeBtn.textContent = 'Close';

      const stage = document.createElement('div');
      stage.setAttribute('data-3d-preview-stage', '');
      stage.className = 'h-80 w-full overflow-hidden rounded-[10px] border border-borderSubtle bg-ground';

      header.append(title, closeBtn);
      card.append(header, stage);
      overlay.appendChild(card);
      document.body.appendChild(overlay);

      const handle = await mod.mountModelPreview(stage, modelId, isDark ? 'dark' : 'light');

      closeBtn.addEventListener(
        'click',
        () => {
          handle.dispose();
          overlay.remove();
        },
        { once: true },
      );
    })();
  }
}
