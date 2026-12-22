import { animate, stagger, utils } from 'animejs';
import { EASE_OUT_EXPO, MOTION, prefersReducedMotion } from './animation-config.ts';

const REVEAL_DURATION = 300;
const FILTER_DURATION = 240;

let revealSectionNow: ((el: HTMLElement) => void) | null = null;

function getHashTargetId(): string {
  const raw = window.location.hash;
  if (!raw || raw.length <= 1) return '';
  try {
    return decodeURIComponent(raw.slice(1));
  } catch {
    return raw.slice(1);
  }
}

function isTargetedByHash(el: HTMLElement, hashId: string): boolean {
  if (!hashId) return false;
  if (el.id === hashId) return true;
  const target = document.getElementById(hashId);
  return target !== null && el.contains(target);
}

function isInOrAboveViewport(el: HTMLElement): boolean {
  return el.getBoundingClientRect().top < window.innerHeight;
}

function getSectionParts(section: HTMLElement): {
  bar: HTMLElement | null;
  header: HTMLElement | null;
  rows: HTMLElement[];
} {
  return {
    bar: section.querySelector<HTMLElement>('[data-anim="section-bar"]'),
    header: section.querySelector<HTMLElement>('[data-anim="section-header"]'),
    rows: Array.from(section.querySelectorAll<HTMLElement>('[data-anim="tool-row"]')),
  };
}

function clearElementStyles(el: HTMLElement, directoryBar: HTMLElement | null): void {
  el.style.pointerEvents = '';
  // Clear inline transform first so cleanInlineStyles deletes cached Anime.js transform keys.

  if (el === directoryBar) {
    utils.remove(directoryBar);
    directoryBar.style.opacity = '';
    directoryBar.style.transform = '';
    utils.cleanInlineStyles(utils.set(directoryBar, { translateY: 0 }));
    return;
  }

  const { bar, header, rows } = getSectionParts(el);
  if (bar) {
    utils.remove(bar);
    bar.style.transform = '';
    bar.style.transformOrigin = '';
    utils.cleanInlineStyles(utils.set(bar, { scaleX: 1 }));
  }
  if (header) {
    utils.remove(header);
    header.style.opacity = '';
    header.style.transform = '';
    utils.cleanInlineStyles(utils.set(header, { translateY: 0 }));
  }
  if (rows.length) {
    utils.remove(rows);
    for (const row of rows) {
      row.style.opacity = '';
      row.style.transform = '';
      row.style.pointerEvents = '';
    }
    utils.cleanInlineStyles(utils.set(rows, { translateY: 0, rotateX: 0 }));
  }
}

function hideElement(el: HTMLElement, directoryBar: HTMLElement | null): void {
  el.style.pointerEvents = 'none';

  if (el === directoryBar) {
    utils.set(directoryBar, { opacity: 0, translateY: 12 });
    return;
  }

  const { bar, header, rows } = getSectionParts(el);
  if (bar) utils.set(bar, { scaleX: 0, transformOrigin: 'left center' });
  if (header) utils.set(header, { opacity: 0, translateY: 12 });
  if (rows.length) {
    for (const row of rows) {
      row.style.pointerEvents = 'none';
    }
    utils.set(rows, { opacity: 0, translateY: 16, rotateX: 4 });
  }
}

export function initScrollReveals(): () => void {
  if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
    return () => {};
  }

  const directoryBar = document.querySelector<HTMLElement>('[data-anim="directory-bar"]');
  const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-category-section]'));
  const observedTargets: HTMLElement[] = [];
  if (directoryBar) observedTargets.push(directoryBar);
  observedTargets.push(...sections);

  const revealed = new WeakSet<Element>();
  const initialHashId = getHashTargetId();

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || revealed.has(entry.target)) continue;
        const target = entry.target as HTMLElement;
        revealed.add(target);
        observer.unobserve(target);

        if (target === directoryBar) {
          animate(directoryBar, {
            opacity: [0, 1],
            translateY: [12, 0],
            duration: REVEAL_DURATION,
            ease: EASE_OUT_EXPO,
            onComplete: () => {
              directoryBar.style.pointerEvents = '';
            },
          });
          continue;
        }

        const { bar, header, rows } = getSectionParts(target);

        if (bar) {
          animate(bar, {
            scaleX: [0, 1],
            duration: REVEAL_DURATION,
            ease: EASE_OUT_EXPO,
          });
        }

        if (header) {
          animate(header, {
            opacity: [0, 1],
            translateY: [12, 0],
            duration: REVEAL_DURATION,
            ease: EASE_OUT_EXPO,
            onComplete: () => {
              if (!rows.length) {
                target.style.pointerEvents = '';
              }
            },
          });
        }

        if (rows.length) {
          animate(rows, {
            opacity: [0, 1],
            translateY: [16, 0],
            rotateX: [4, 0],
            duration: REVEAL_DURATION,
            delay: stagger(25),
            ease: EASE_OUT_EXPO,
            onComplete: () => {
              target.style.pointerEvents = '';
              for (const row of rows) {
                row.style.pointerEvents = '';
              }
            },
          });
        } else if (!header) {
          target.style.pointerEvents = '';
        }
      }
    },
    {
      threshold: 0.01,
      rootMargin: '0px 0px 0px 0px',
    },
  );

  const revealImmediately = (el: HTMLElement): void => {
    if (revealed.has(el)) {
      clearElementStyles(el, directoryBar);
      return;
    }
    revealed.add(el);
    observer.unobserve(el);
    clearElementStyles(el, directoryBar);
  };

  revealSectionNow = revealImmediately;

  const hasDirectoryHash = initialHashId !== '' && initialHashId !== 'main';
  for (const el of observedTargets) {
    if (hasDirectoryHash || isInOrAboveViewport(el) || isTargetedByHash(el, initialHashId)) {
      revealed.add(el);
      clearElementStyles(el, directoryBar);
    } else {
      hideElement(el, directoryBar);
      observer.observe(el);
    }
  }

  const onHashChange = (): void => {
    const hashId = getHashTargetId();
    if (!hashId || hashId === 'main') return;
    for (const el of observedTargets) {
      revealImmediately(el);
    }
  };

  const onFocusIn = (event: FocusEvent): void => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    for (const el of observedTargets) {
      if ((!revealed.has(el) || el.style.pointerEvents === 'none') && el.contains(target)) {
        revealImmediately(el);
      }
    }
  };

  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('popstate', onHashChange);
  document.addEventListener('focusin', onFocusIn);

  return () => {
    window.removeEventListener('hashchange', onHashChange);
    window.removeEventListener('popstate', onHashChange);
    document.removeEventListener('focusin', onFocusIn);
    observer.disconnect();
    revealSectionNow = null;
    for (const el of observedTargets) {
      if (!revealed.has(el) || el.style.pointerEvents === 'none') {
        clearElementStyles(el, directoryBar);
      }
    }
  };
}

export function animateFilterTransition(visibleSections: HTMLElement[]): void {
  const targets: HTMLElement[] = [];
  for (const section of visibleSections) {
    if (revealSectionNow) {
      revealSectionNow(section);
    } else {
      clearElementStyles(section, null);
    }
    const { header, rows } = getSectionParts(section);
    if (header) targets.push(header);
    if (rows.length) targets.push(...rows);
  }

  if (prefersReducedMotion() || !targets.length) return;

  animate(targets, {
    translateY: [10, 0],
    duration: FILTER_DURATION,
    delay: stagger(20),
    ease: EASE_OUT_EXPO,
    onComplete: () => {
      for (const target of targets) {
        target.style.pointerEvents = '';
      }
    },
  });
}

export function animateDropzoneTransition(panel: HTMLElement): void {
  if (prefersReducedMotion()) return;

  animate(panel, {
    opacity: [0, 1],
    translateY: [10, 0],
    scale: [0.985, 1],
    duration: MOTION.duration.stateSwap,
    ease: EASE_OUT_EXPO,
  });
}
