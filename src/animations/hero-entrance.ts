import {
  animate,
  createTimeline,
  cubicBezier,
  stagger,
  svg,
  utils,
  type JSAnimation,
  type Timeline,
} from 'animejs';
import {
  EASE_OUT_EXPO,
  isDesktopViewport,
  prefersReducedMotion,
} from './animation-config.ts';

let initialized = false;
const KINETIC_EASE = cubicBezier(0.16, 1, 0.3, 1);
const PARALLAX_DEPTHS = [-85, 65, -105, 75] as const;
const POINTER_FACTORS = [12, -9, -12, 10] as const;

export function initHeroEntrance(): () => void {
  if (initialized || prefersReducedMotion()) {
    return () => {};
  }
  initialized = true;

  let disposed = false;
  const hash = window.location.hash;
  const landedAtAnchor = hash.length > 1 && hash !== '#main';
  const desktop = isDesktopViewport();
  const initialAmp = desktop ? 1 : 0.55;
  const heroSection = document.querySelector<HTMLElement>('[data-anim="hero-section"]');
  const dropzoneStage = heroSection?.querySelector<HTMLElement>('.dropzone-stage') ?? null;
  const floatAccents = Array.from(
    document.querySelectorAll<HTMLElement>('[data-anim="float-accent"]'),
  );
  const floatParallaxWrappers = Array.from(
    document.querySelectorAll<HTMLElement>('[data-anim="float-parallax"]'),
  );

  const floatLoops: JSAnimation[] = [];
  let timeline: Timeline | null = null;

  const startFloatLoops = (): void => {
    if (disposed || floatLoops.length > 0 || floatAccents.length === 0) return;

    const floatConfigs = [
      {
        x: [0, 14 * initialAmp, -8 * initialAmp, 0],
        y: [0, -22 * initialAmp, -8 * initialAmp, 0],
        rotate: [0, -7, 4, 0],
        scale: [1, 1.03, 0.98, 1],
        duration: 3600,
      },
      {
        x: [0, -14 * initialAmp, 10 * initialAmp, 0],
        y: [0, 20 * initialAmp, -10 * initialAmp, 0],
        rotate: [0, 8, -5, 0],
        scale: [1, 0.98, 1.03, 1],
        duration: 4100,
      },
      {
        x: [0, -16 * initialAmp, 8 * initialAmp, 0],
        y: [0, -24 * initialAmp, -6 * initialAmp, 0],
        rotate: [0, 7, -4, 0],
        scale: [1, 1.03, 0.98, 1],
        duration: 3400,
      },
      {
        x: [0, 14 * initialAmp, -10 * initialAmp, 0],
        y: [0, 18 * initialAmp, -12 * initialAmp, 0],
        rotate: [0, -8, 5, 0],
        scale: [1, 0.98, 1.03, 1],
        duration: 4300,
      },
    ];

    floatAccents.forEach((el, idx) => {
      const cfg = floatConfigs[idx % floatConfigs.length];
      if (!cfg) return;
      floatLoops.push(
        animate(el, {
          translateX: cfg.x,
          translateY: cfg.y,
          rotate: cfg.rotate,
          scale: cfg.scale,
          duration: cfg.duration,
          ease: 'inOutSine',
          alternate: true,
          loop: true,
        }),
      );
    });
  };

  // One-shot entrance only runs on a fresh top-of-page load.
  if (!landedAtAnchor && window.scrollY <= 80) {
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

    if (floatAccents.length) {
      utils.set(floatAccents, { opacity: 0, scale: 0.72, rotate: -8 });
    }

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

    if (floatAccents.length) {
      timeline.add(
        floatAccents,
        {
          opacity: [0, 1],
          scale: [0.72, 1],
          rotate: [-8, 0],
          duration: 620,
          delay: stagger(80),
        },
        180,
      );
      timeline.call(startFloatLoops, 900);
    }
  } else {
    startFloatLoops();
  }

  // Subtle scroll-scrubbed sheet fan on .dropzone-stage only (never transform it,
  // so the visible border stays aligned with its Matter.js physics collider), plus
  // GPU-composited scroll + pointer parallax on the outer float-parallax wrappers.
  const getTargetProgress = (): number =>
    Math.max(0, Math.min(1, window.scrollY / Math.max(1, window.innerHeight * 0.8)));

  let currentProgress = getTargetProgress();
  let targetProgress = currentProgress;
  let rafId = 0;
  let pointerRaf = 0;
  let pointerNormX = 0;
  let pointerNormY = 0;

  const applyWrapperTransforms = (): void => {
    if (floatParallaxWrappers.length === 0) return;
    const amp = isDesktopViewport() ? 1 : 0.55;
    floatParallaxWrappers.forEach((wrapper, idx) => {
      const depth = (PARALLAX_DEPTHS[idx % PARALLAX_DEPTHS.length] ?? -60) * amp;
      const factor = (POINTER_FACTORS[idx % POINTER_FACTORS.length] ?? 8) * amp;
      const px = pointerNormX * factor;
      const py = pointerNormY * factor + depth * currentProgress;
      wrapper.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
    });
  };

  const applyHeroProgress = (p: number): void => {
    if (dropzoneStage) {
      dropzoneStage.style.setProperty('--fan', p.toFixed(4));
    }
    applyWrapperTransforms();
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

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse' || window.scrollY > window.innerHeight) return;
    if (window.innerWidth <= 0 || window.innerHeight <= 0) return;
    pointerNormX = Math.max(-1, Math.min(1, (event.clientX / window.innerWidth - 0.5) * 2));
    pointerNormY = Math.max(-1, Math.min(1, (event.clientY / window.innerHeight - 0.5) * 2));
    if (!pointerRaf) {
      pointerRaf = window.requestAnimationFrame(() => {
        pointerRaf = 0;
        applyWrapperTransforms();
      });
    }
  };

  if (heroSection && (dropzoneStage || floatParallaxWrappers.length > 0)) {
    applyHeroProgress(currentProgress);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
  }

  if (floatParallaxWrappers.length > 0) {
    window.addEventListener('pointermove', onPointerMove, { passive: true });
  }

  return () => {
    disposed = true;
    initialized = false;
    timeline?.pause();
    for (const loopAnim of floatLoops) {
      loopAnim.pause();
    }
    floatLoops.length = 0;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (pointerRaf) {
      window.cancelAnimationFrame(pointerRaf);
      pointerRaf = 0;
    }
    window.removeEventListener('scroll', onScrollOrResize);
    window.removeEventListener('resize', onScrollOrResize);
    window.removeEventListener('pointermove', onPointerMove);
    for (const wrapper of floatParallaxWrappers) {
      wrapper.style.transform = '';
    }
  };
}
