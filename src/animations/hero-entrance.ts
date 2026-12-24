import {
  createTimeline,
  cubicBezier,
  stagger,
  svg,
  type Timeline,
} from 'animejs';
import {
  EASE_OUT_EXPO,
  isDesktopViewport,
  prefersReducedMotion,
} from './animation-config.ts';

let initialized = false;
const KINETIC_EASE = cubicBezier(0.16, 1, 0.3, 1);

export function initHeroEntrance(): () => void {
  if (initialized || prefersReducedMotion()) {
    return () => {};
  }
  initialized = true;

  const hash = window.location.hash;
  const landedAtAnchor = hash.length > 1 && hash !== '#main';
  const heroSection = document.querySelector<HTMLElement>('[data-anim="hero-section"]');
  const dropzoneStage = heroSection?.querySelector<HTMLElement>('.dropzone-stage') ?? null;

  let timeline: Timeline | null = null;

  // One-shot entrance only runs on a fresh top-of-page load.
  if (!landedAtAnchor && window.scrollY <= 80) {
    const desktop = isDesktopViewport();
    const navLogo = document.querySelector<HTMLElement>('[data-anim="nav-logo"]');
    const navItems = Array.from(document.querySelectorAll<HTMLElement>('[data-anim="nav-item"]'));
    const heroTitle = document.querySelector<HTMLElement>('[data-anim="hero-title"]');
    const heroLines = heroTitle
      ? Array.from(heroTitle.querySelectorAll<HTMLElement>('[data-anim="hero-line"]'))
      : [];
    const underlinePaths = Array.from(
      document.querySelectorAll<SVGPathElement>('[data-anim="hero-underline"]'),
    );
    const heroSubcopy = document.querySelector<HTMLElement>('[data-anim="hero-subcopy"]');
    const heroDropzone = document.querySelector<HTMLElement>('[data-anim="hero-dropzone"]');
    const heroCta = document.querySelector<HTMLElement>('[data-anim="hero-cta"]');
    const heroChips = Array.from(document.querySelectorAll<HTMLElement>('[data-anim="hero-chip"]'));
    const guidePaths = Array.from(
      document.querySelectorAll<SVGPathElement>('[data-anim="hero-guide-path"]'),
    );

    timeline = createTimeline({
      defaults: {
        ease: EASE_OUT_EXPO,
      },
    });

    // Readable and interactive hero/nav elements stay at opacity: 1 from frame 0
    // with snappy transform-only settles (<= 350ms, starting at 0ms).
    if (navLogo) {
      timeline.add(
        navLogo,
        {
          scale: [0.96, 1],
          duration: 280,
        },
        0,
      );
    }

    if (navItems.length) {
      timeline.add(
        navItems,
        {
          translateY: [-6, 0],
          duration: 280,
          delay: stagger(20),
        },
        0,
      );
    }

    if (heroLines.length) {
      timeline.add(
        heroLines,
        {
          translateY: [desktop ? 10 : 6, 0],
          duration: 300,
          ease: KINETIC_EASE,
          delay: stagger(25),
        },
        0,
      );
    } else if (heroTitle) {
      timeline.add(
        heroTitle,
        {
          translateY: [desktop ? 10 : 6, 0],
          duration: 300,
          ease: KINETIC_EASE,
        },
        0,
      );
    }

    if (heroSubcopy) {
      timeline.add(
        heroSubcopy,
        {
          translateY: [desktop ? 10 : 6, 0],
          duration: 320,
        },
        0,
      );
    }

    if (heroDropzone) {
      timeline.add(
        heroDropzone,
        {
          translateY: [desktop ? 14 : 8, 0],
          scale: [0.985, 1],
          duration: 340,
        },
        0,
      );
    }

    if (heroCta) {
      timeline.add(
        heroCta,
        {
          translateY: [8, 0],
          scale: [0.98, 1],
          duration: 300,
        },
        0,
      );
    }

    if (heroChips.length) {
      timeline.add(
        heroChips,
        {
          translateY: [6, 0],
          duration: 280,
          delay: stagger(25),
        },
        0,
      );
    }

    // Decorative SVG accents (aria-hidden="true", pointer-events-none)
    if (underlinePaths.length) {
      timeline.add(
        svg.createDrawable(underlinePaths),
        {
          draw: ['0 0', '0 1'],
          duration: 580,
          ease: KINETIC_EASE,
        },
        120,
      );
    }

    if (guidePaths.length) {
      timeline.add(
        svg.createDrawable(guidePaths),
        {
          draw: ['0 0', '0 1'],
          duration: 850,
          delay: stagger(120),
        },
        160,
      );
    }
  }

  // Subtle scroll-scrubbed sheet fan on .dropzone-stage only (never transform it,
  // so the visible border stays aligned with its Matter.js physics collider).
  const getTargetProgress = (): number =>
    Math.max(0, Math.min(1, window.scrollY / Math.max(1, window.innerHeight * 0.8)));

  let currentProgress = getTargetProgress();
  let targetProgress = currentProgress;
  let rafId = 0;

  const applyHeroProgress = (p: number): void => {
    if (dropzoneStage) {
      dropzoneStage.style.setProperty('--fan', p.toFixed(4));
    }
  };

  const tick = (): void => {
    rafId = 0;
    const delta = targetProgress - currentProgress;
    if (Math.abs(delta) < 0.0005) {
      currentProgress = targetProgress;
      applyHeroProgress(currentProgress);
      return;
    }
    currentProgress += delta * 0.12;
    applyHeroProgress(currentProgress);
    rafId = window.requestAnimationFrame(tick);
  };

  const onScrollOrResize = (): void => {
    targetProgress = getTargetProgress();
    if (!rafId) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  if (heroSection && dropzoneStage) {
    applyHeroProgress(currentProgress);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
  }

  return () => {
    initialized = false;
    timeline?.pause();
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.removeEventListener('scroll', onScrollOrResize);
    window.removeEventListener('resize', onScrollOrResize);
  };
}
