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
  { x: -290, y: -210, rotate: -11, maxScale: 2.55 }, // 0: image (left-top, Mint)
  { x: -380, y: -30, rotate: 6, maxScale: 3.0 }, // 1: crop (left-mid, Cobalt, foreground)
  { x: -240, y: 195, rotate: 10, maxScale: 2.35 }, // 2: markdown (left-bottom, Marigold)
  { x: 300, y: -215, rotate: 9, maxScale: 2.65 }, // 3: pdf (right-top, PDF tint)
  { x: 370, y: -20, rotate: -8, maxScale: 2.9 }, // 4: compress (right-mid, Image tint, foreground)
  { x: 245, y: 200, rotate: -12, maxScale: 2.4 }, // 5: merge (right-bottom, Surface + PDF)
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

  // Scroll-scrubbed zoom-through over ~80vh with self-stopping weighted lerp.
  // Zero idle loops and zero mouse parallax; every target derives purely from scrollY.
  const getTargetProgress = (): number =>
    Math.max(0, Math.min(1, window.scrollY / Math.max(1, window.innerHeight * 0.8)));

  let currentProgress = getTargetProgress();
  let targetProgress = currentProgress;
  let rafId = 0;

  const applyHeroProgress = (p: number): void => {
    const amp = isDesktopViewport() ? 1 : 0.55;

    if (dropzoneStage) {
      dropzoneStage.style.setProperty('--fan', p.toFixed(4));
      if (p <= 0.0005) {
        dropzoneStage.style.transform = '';
      } else {
        const dzScale = 1 + 0.04 * p;
        const dzY = -16 * amp * p;
        dropzoneStage.style.transform = `translate3d(0, ${dzY.toFixed(1)}px, 0) scale(${dzScale.toFixed(4)})`;
      }
    }

    // Hold solid opacity while growing so tiles exit by cropping past viewport edges.
    const opacity = p <= 0.75 ? 1 : Math.max(0, 1 - (p - 0.75) / 0.25);

    dropzoneTiles.forEach((tile, idx) => {
      const cfg = TILE_CONFIGS[idx % TILE_CONFIGS.length];
      if (!cfg) return;
      const tx = cfg.x * amp * p;
      const ty = cfg.y * amp * p;
      const sc = 1 + (cfg.maxScale - 1) * amp * p;
      tile.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sc.toFixed(3)}) rotate(${cfg.rotate}deg)`;
      tile.style.opacity = opacity.toFixed(3);
    });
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

  const setWillChange = (inView: boolean): void => {
    const value = inView ? 'transform' : '';
    for (const tile of dropzoneTiles) {
      tile.style.willChange = value;
    }
    if (dropzoneStage) {
      dropzoneStage.style.willChange = value;
    }
  };

  let heroObserver: IntersectionObserver | null = null;

  if (heroSection && (dropzoneStage || dropzoneTiles.length > 0)) {
    applyHeroProgress(currentProgress);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });

    if (typeof IntersectionObserver !== 'undefined') {
      heroObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) {
            setWillChange(entry.isIntersecting);
          }
        },
        { threshold: 0, rootMargin: '80px 0px' },
      );
      heroObserver.observe(heroSection);
    }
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
    heroObserver?.disconnect();
    setWillChange(false);
  };
}
