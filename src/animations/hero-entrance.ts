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

const TILE_CONFIGS = [
  { x: -240, y: -165, from: -6, to: -24, maxScale: 2.3 }, // 0: image (left-top)
  { x: -330, y: -24, from: 3, to: 16, maxScale: 2.5 }, // 1: crop (left-mid, closest)
  { x: -220, y: 150, from: 6, to: 22, maxScale: 2.2 }, // 2: markdown (left-bottom)
  { x: 240, y: -165, from: 6, to: 24, maxScale: 2.3 }, // 3: pdf (right-top)
  { x: 330, y: -24, from: -3, to: -16, maxScale: 2.5 }, // 4: compress (right-mid, closest)
  { x: 220, y: 150, from: -6, to: -22, maxScale: 2.2 }, // 5: merge (right-bottom)
] as const;

export function initHeroEntrance(): () => void {
  if (initialized || prefersReducedMotion()) {
    return () => {};
  }
  initialized = true;

  const hash = window.location.hash;
  const landedAtAnchor = hash.length > 1 && hash !== '#main';
  const heroSection = document.querySelector<HTMLElement>('[data-anim="hero-section"]');
  const dropzoneStage = heroSection?.querySelector<HTMLElement>('.dropzone-stage') ?? null;
  const dropzoneTiles = Array.from(
    document.querySelectorAll<HTMLElement>('[data-anim="dropzone-tile"]'),
  );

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

  // Scroll-scrubbed zoom-through: runs even when landing at an anchor or mid-page.
  // Zero idle loops and zero mouse parallax; every frame derives purely from scrollY.
  let rafId = 0;

  const updateHeroScroll = (): void => {
    rafId = 0;
    if (!heroSection) return;

    const amp = isDesktopViewport() ? 1 : 0.55;
    const scrollY = window.scrollY;
    const heroBottom = Math.max(1, heroSection.getBoundingClientRect().bottom + scrollY);
    const p = Math.max(0, Math.min(1, scrollY / heroBottom));

    if (dropzoneStage) {
      dropzoneStage.style.setProperty('--fan', p.toFixed(4));
    }

    // Hold solid opacity while growing so tiles exit by cropping past viewport edges.
    const opacity = p <= 0.72 ? 1 : Math.max(0, 1 - (p - 0.72) / 0.28);

    dropzoneTiles.forEach((tile, idx) => {
      const cfg = TILE_CONFIGS[idx % TILE_CONFIGS.length];
      if (!cfg) return;
      const tx = cfg.x * amp * p;
      const ty = cfg.y * amp * p;
      const sc = 1 + (cfg.maxScale - 1) * amp * p;
      const rot = cfg.from + (cfg.to - cfg.from) * p;
      tile.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sc.toFixed(3)}) rotate(${rot.toFixed(2)}deg)`;
      tile.style.opacity = opacity.toFixed(3);
    });
  };

  const scheduleUpdate = (): void => {
    if (!rafId) {
      rafId = window.requestAnimationFrame(updateHeroScroll);
    }
  };

  if (heroSection && (dropzoneStage || dropzoneTiles.length > 0)) {
    updateHeroScroll();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
  }

  return () => {
    initialized = false;
    timeline?.pause();
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.removeEventListener('scroll', scheduleUpdate);
    window.removeEventListener('resize', scheduleUpdate);
  };
}
