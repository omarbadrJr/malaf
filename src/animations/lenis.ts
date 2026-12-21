import Lenis from 'lenis';
import { prefersReducedMotion } from './animation-config.ts';

const ANCHOR_SCROLL_OFFSET = -72;
const PENDING_ANCHOR_KEY = 'viteFilePendingAnchor';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getPendingAnchor(state: unknown): string | null {
  if (!isPlainObject(state)) return null;
  const value = state[PENDING_ANCHOR_KEY];
  return typeof value === 'string' && value.startsWith('#') ? value : null;
}

function withPendingAnchor(state: unknown, hash: string): Record<string, unknown> {
  return isPlainObject(state)
    ? { ...state, [PENDING_ANCHOR_KEY]: hash }
    : { [PENDING_ANCHOR_KEY]: hash };
}

function withoutPendingAnchor(state: unknown): unknown {
  if (!isPlainObject(state) || !(PENDING_ANCHOR_KEY in state)) return state;
  const next: Record<string, unknown> = { ...state };
  delete next[PENDING_ANCHOR_KEY];
  return Object.keys(next).length > 0 ? next : null;
}

function getHashTarget(hash: string): HTMLElement | null {
  if (!hash || hash === '#' || hash === '#main') return null;
  let id: string;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    id = hash.slice(1);
  }
  return id ? document.getElementById(id) : null;
}

export function initLenis(): () => void {
  if (prefersReducedMotion()) {
    return () => {};
  }

  const lenis = new Lenis({
    duration: 1.05,
    easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
    smoothWheel: true,
    touchMultiplier: 1.1,
  });

  const progressEl = document.querySelector<HTMLElement>('[data-scroll-progress]');
  const unsubscribeScroll = lenis.on('scroll', ({ progress }) => {
    if (progressEl) {
      const clamped = Math.max(0, Math.min(1, progress));
      progressEl.style.transform = `scaleX(${clamped})`;
    }
  });

  let rafId = 0;
  let pendingHistoryRafId = 0;
  let activeAnchorToken = 0;
  let inFlightAnchorHash: string | null = null;
  let destroyed = false;

  function raf(time: number): void {
    if (destroyed) return;
    lenis.raf(time);
    rafId = window.requestAnimationFrame(raf);
  }

  rafId = window.requestAnimationFrame(raf);

  const cancelPendingHistoryCheck = (): void => {
    if (pendingHistoryRafId !== 0) {
      window.cancelAnimationFrame(pendingHistoryRafId);
      pendingHistoryRafId = 0;
    }
  };

  const clearPendingAnchor = (expectedHash: string): void => {
    if (
      window.location.hash === expectedHash &&
      getPendingAnchor(window.history.state) === expectedHash
    ) {
      window.history.replaceState(
        withoutPendingAnchor(window.history.state),
        '',
        window.location.href,
      );
    }
  };

  const finishPendingAnchorScroll = (): void => {
    if (destroyed) return;
    const currentHash = window.location.hash;
    const pendingAnchor = getPendingAnchor(window.history.state);
    if (!pendingAnchor || pendingAnchor !== currentHash) return;

    clearPendingAnchor(currentHash);
    const destination = getHashTarget(currentHash);
    if (!destination) return;

    lenis.dimensions.resize();
    lenis.scrollTo(destination, {
      offset: ANCHOR_SCROLL_OFFSET,
      immediate: true,
    });
  };

  const schedulePendingAnchorCheck = (): void => {
    cancelPendingHistoryCheck();
    if (getPendingAnchor(window.history.state) !== window.location.hash) return;
    pendingHistoryRafId = window.requestAnimationFrame(() => {
      pendingHistoryRafId = 0;
      finishPendingAnchorScroll();
    });
  };

  const onAnchorClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const anchor = target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;

    const href = anchor.getAttribute('href');
    if (!href || href === '#' || href === '#main') return;

    const targetHash = anchor.hash || href;
    const destination = getHashTarget(targetHash);
    if (!destination) return;

    event.preventDefault();
    cancelPendingHistoryCheck();
    inFlightAnchorHash = null;
    const token = ++activeAnchorToken;
    const oldURL = window.location.href;
    if (window.location.hash !== targetHash) {
      window.history.pushState({ [PENDING_ANCHOR_KEY]: targetHash }, '', targetHash);
    } else {
      window.history.replaceState(
        withPendingAnchor(window.history.state, targetHash),
        '',
        window.location.href,
      );
    }
    window.dispatchEvent(
      new HashChangeEvent('hashchange', {
        oldURL,
        newURL: window.location.href,
      }),
    );
    lenis.reset();
    lenis.dimensions.resize();
    const targetStyle = window.getComputedStyle(destination);
    const scrollMargin = Number.parseFloat(targetStyle.scrollMarginTop) || 0;
    const containerStyle = window.getComputedStyle(lenis.rootElement);
    const scrollPadding = Number.parseFloat(containerStyle.scrollPaddingTop) || 0;
    const rawTarget =
      destination.getBoundingClientRect().top +
      lenis.animatedScroll -
      scrollMargin -
      scrollPadding +
      ANCHOR_SCROLL_OFFSET;
    const clampedTarget = Math.max(0, Math.min(rawTarget, lenis.limit));
    if (Math.abs(clampedTarget - lenis.scroll) <= 1) {
      clearPendingAnchor(targetHash);
      return;
    }
    inFlightAnchorHash = targetHash;
    lenis.scrollTo(destination, {
      offset: ANCHOR_SCROLL_OFFSET,
      onComplete: () => {
        if (destroyed || token !== activeAnchorToken) return;
        inFlightAnchorHash = null;
        clearPendingAnchor(targetHash);
      },
    });
  };

  // A wheel or touch pan cancels the anchor scroll without calling onComplete.
  // The visitor chose to scroll elsewhere, so drop the marker; otherwise a later
  // Back would jump to the abandoned target instead of their reading position.
  const unsubscribeVirtualScroll = lenis.on('virtual-scroll', ({ deltaX, deltaY, event }) => {
    if (inFlightAnchorHash === null || event.ctrlKey) return;
    if (deltaX === 0 && deltaY === 0) return;
    const abandonedHash = inFlightAnchorHash;
    inFlightAnchorHash = null;
    activeAnchorToken += 1;
    clearPendingAnchor(abandonedHash);
  });

  const onPopState = (event: PopStateEvent): void => {
    if (!event.isTrusted) return;
    activeAnchorToken += 1;
    inFlightAnchorHash = null;
    lenis.reset();
    schedulePendingAnchorCheck();
  };

  const onHashChange = (event: HashChangeEvent): void => {
    if (!event.isTrusted) return;
    activeAnchorToken += 1;
    inFlightAnchorHash = null;
    cancelPendingHistoryCheck();
    lenis.dimensions.resize();
    lenis.reset();
    finishPendingAnchorScroll();
  };

  document.addEventListener('click', onAnchorClick);
  window.addEventListener('popstate', onPopState);
  window.addEventListener('hashchange', onHashChange);
  schedulePendingAnchorCheck();

  return () => {
    if (destroyed) return;
    destroyed = true;
    window.cancelAnimationFrame(rafId);
    cancelPendingHistoryCheck();
    document.removeEventListener('click', onAnchorClick);
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener('hashchange', onHashChange);
    unsubscribeScroll();
    unsubscribeVirtualScroll();
    lenis.destroy();
  };
}
