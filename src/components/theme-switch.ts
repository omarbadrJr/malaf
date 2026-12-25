import { prefersReducedMotion } from '../animations/animation-config.ts';
import { createMonitorIcon, createMoonIcon, createSunIcon } from './icons.ts';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'vite-file-theme';
const LEGACY_STORAGE_KEYS = ['vitefile-theme', 'filebop-theme'] as const;

interface ThemeOption {
  mode: ThemeMode;
  label: string;
  icon: () => SVGSVGElement;
}

interface ViewTransitionLike {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition(): void;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (callback: () => void) => ViewTransitionLike;
};

const OPTIONS: readonly ThemeOption[] = [
  { mode: 'system', label: 'System theme', icon: () => createMonitorIcon({ size: 20 }) },
  { mode: 'light', label: 'Light theme', icon: () => createSunIcon({ size: 20 }) },
  { mode: 'dark', label: 'Dark theme', icon: () => createMoonIcon({ size: 20 }) },
];

let activeViewTransition: ViewTransitionLike | null = null;
let fallbackTransitionTimer: number | null = null;
const activeIconAnimations = new WeakMap<SVGSVGElement, Animation>();

export function resolveEffectiveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') {
    return mode;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getSavedTheme(): ThemeMode {
  try {
    let saved = window.localStorage.getItem(STORAGE_KEY);
    if (!saved) {
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        saved = window.localStorage.getItem(legacyKey);
        if (saved) break;
      }
    }
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      return saved;
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return 'system';
}

function syncFavicon(resolved: ResolvedTheme): void {
  const iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
  if (!iconLink) return;
  const href = resolved === 'dark' ? '/favicon-dark.svg?v=5' : '/favicon.svg?v=5';
  if (iconLink.getAttribute('href') !== href) {
    iconLink.setAttribute('href', href);
  }
}

function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement;
  if (mode === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', mode);
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      window.localStorage.removeItem(legacyKey);
    }
  } catch {
    // Ignore storage errors
  }

  const resolved = resolveEffectiveTheme(mode);
  syncFavicon(resolved);
  document.dispatchEvent(
    new CustomEvent('vite-file-themechange', {
      detail: { mode, resolved },
    }),
  );
}

function animateIconSettle(btn: HTMLButtonElement, mode: ThemeMode): void {
  if (prefersReducedMotion()) return;
  const svg = btn.querySelector('svg');
  if (!svg || typeof svg.animate !== 'function') return;

  activeIconAnimations.get(svg)?.cancel();

  const keyframes: Keyframe[] =
    mode === 'light'
      ? [{ transform: 'scale(0.86) rotate(-24deg)' }, { transform: 'scale(1) rotate(0deg)' }]
      : mode === 'dark'
        ? [{ transform: 'scale(0.86) rotate(20deg)' }, { transform: 'scale(1) rotate(0deg)' }]
        : [{ transform: 'scale(0.92)' }, { transform: 'scale(1)' }];

  const anim = svg.animate(keyframes, {
    duration: mode === 'system' ? 180 : 220,
    easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
  });
  activeIconAnimations.set(svg, anim);
}

function clearFallbackTransition(): void {
  if (fallbackTransitionTimer !== null) {
    window.clearTimeout(fallbackTransitionTimer);
    fallbackTransitionTimer = null;
  }
  document.documentElement.classList.remove('theme-transitioning', 'theme-vt-snap');
}

function runThemeTransition(
  mode: ThemeMode,
  triggerBtn: HTMLButtonElement,
  isPointerClick: boolean,
  themeChanged: boolean,
): void {
  if (!isPointerClick || !themeChanged || prefersReducedMotion()) {
    activeViewTransition?.skipTransition();
    activeViewTransition = null;
    clearFallbackTransition();
    applyTheme(mode);
    return;
  }

  activeViewTransition?.skipTransition();
  activeViewTransition = null;
  clearFallbackTransition();

  const doc = document as DocumentWithViewTransition;
  if (typeof doc.startViewTransition === 'function') {
    const rect = triggerBtn.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );

    const root = document.documentElement;
    let vt: ViewTransitionLike;
    try {
      vt = doc.startViewTransition(() => {
        root.classList.add('theme-vt-snap');
        applyTheme(mode);
      });
    } catch {
      root.classList.remove('theme-vt-snap');
      applyTheme(mode);
      return;
    }

    activeViewTransition = vt;
    vt.ready
      .then(() => {
        if (activeViewTransition !== vt) return;
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${maxRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 240,
            easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {});

    vt.finished
      .catch(() => {})
      .finally(() => {
        root.classList.remove('theme-vt-snap');
        if (activeViewTransition === vt) {
          activeViewTransition = null;
        }
      });
    return;
  }

  const root = document.documentElement;
  root.classList.add('theme-transitioning');
  applyTheme(mode);
  fallbackTransitionTimer = window.setTimeout(() => {
    root.classList.remove('theme-transitioning');
    fallbackTransitionTimer = null;
  }, 200);
}

export function mountThemeSwitch(container: HTMLElement): void {
  let current = getSavedTheme();
  applyTheme(current);

  container.textContent = '';

  const group = document.createElement('div');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', 'Color theme');
  group.className =
    'theme-switch-track inline-flex items-center gap-0.5 rounded-full border border-borderSubtle bg-recessed p-1';

  const thumb = document.createElement('span');
  thumb.setAttribute('aria-hidden', 'true');
  thumb.setAttribute('data-theme-thumb', '');
  thumb.className = 'theme-switch-thumb';
  group.appendChild(thumb);

  const liveRegion = document.createElement('span');
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');

  const buttons: HTMLButtonElement[] = [];

  function positionThumb(index: number, animate: boolean): void {
    const transformValue = `translateX(calc(${index} * (2rem + 0.125rem)))`;
    if (!animate) {
      thumb.style.transition = 'none';
      thumb.style.transform = transformValue;
      thumb.getBoundingClientRect();
      thumb.style.transition = '';
    } else {
      thumb.style.transform = transformValue;
    }
  }

  function syncButtons(announce: boolean, animateThumb: boolean): void {
    buttons.forEach((btn, idx) => {
      const option = OPTIONS[idx];
      if (!option) return;
      const isSelected = option.mode === current;
      btn.setAttribute('aria-checked', String(isSelected));
      btn.tabIndex = isSelected ? 0 : -1;
      btn.className = isSelected
        ? 'theme-switch-btn inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-ink'
        : 'theme-switch-btn inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted';
    });

    const activeIdx = Math.max(
      0,
      OPTIONS.findIndex((opt) => opt.mode === current),
    );
    positionThumb(activeIdx, animateThumb);

    if (announce) {
      const active = OPTIONS.find((opt) => opt.mode === current);
      if (active) {
        liveRegion.textContent = `${active.label} selected`;
      }
    }
  }

  function selectIndex(index: number, focusButton: boolean, isPointerClick: boolean): void {
    const wrapped = (index + OPTIONS.length) % OPTIONS.length;
    const option = OPTIONS[wrapped];
    if (!option) return;

    const prevResolved = resolveEffectiveTheme(current);
    current = option.mode;
    const nextResolved = resolveEffectiveTheme(current);
    const themeChanged = prevResolved !== nextResolved;

    const targetBtn = buttons[wrapped];
    syncButtons(true, true);

    if (isPointerClick && targetBtn) {
      animateIconSettle(targetBtn, current);
    }

    if (targetBtn) {
      runThemeTransition(current, targetBtn, isPointerClick, themeChanged);
    } else {
      applyTheme(current);
    }

    if (focusButton) {
      targetBtn?.focus();
    }
  }

  OPTIONS.forEach((option, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-label', option.label);
    btn.title = option.label;
    btn.appendChild(option.icon());

    btn.addEventListener('click', (event) => {
      if (current !== option.mode) {
        selectIndex(index, false, event.detail > 0);
      }
    });

    btn.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        selectIndex(index + 1, true, false);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        selectIndex(index - 1, true, false);
      }
    });

    buttons.push(btn);
    group.appendChild(btn);
  });

  const systemMedia = window.matchMedia('(prefers-color-scheme: dark)');
  systemMedia.addEventListener('change', () => {
    if (current === 'system') {
      const resolved = resolveEffectiveTheme(current);
      syncFavicon(resolved);
      document.dispatchEvent(
        new CustomEvent('vite-file-themechange', {
          detail: { mode: current, resolved },
        }),
      );
    }
  });

  syncButtons(false, false);
  container.append(group, liveRegion);
}
