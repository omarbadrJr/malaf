import Lenis from 'lenis';
import { prefersReducedMotion } from './animation-config.ts';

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
  let destroyed = false;

  function raf(time: number): void {
    if (destroyed) return;
    lenis.raf(time);
    rafId = window.requestAnimationFrame(raf);
  }

  rafId = window.requestAnimationFrame(raf);

  const onAnchorClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const anchor = target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;

    const href = anchor.getAttribute('href');
    if (!href || href === '#' || href === '#main') return;

    const destination = document.querySelector<HTMLElement>(href);
    if (!destination) return;

    event.preventDefault();
    const oldURL = window.location.href;
    if (window.location.hash !== href) {
      window.history.pushState(null, '', href);
    }
    window.dispatchEvent(
      new HashChangeEvent('hashchange', {
        oldURL,
        newURL: window.location.href,
      }),
    );
    lenis.scrollTo(destination, { offset: -72 });
  };

  const onHistoryNav = (event: Event): void => {
    if (event.isTrusted) {
      lenis.reset();
    }
  };

  document.addEventListener('click', onAnchorClick);
  window.addEventListener('popstate', onHistoryNav);
  window.addEventListener('hashchange', onHistoryNav);

  return () => {
    if (destroyed) return;
    destroyed = true;
    window.cancelAnimationFrame(rafId);
    document.removeEventListener('click', onAnchorClick);
    window.removeEventListener('popstate', onHistoryNav);
    window.removeEventListener('hashchange', onHistoryNav);
    unsubscribeScroll();
    lenis.destroy();
  };
}
