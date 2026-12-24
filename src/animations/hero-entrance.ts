import {
  animate,
  createTimeline,
  cubicBezier,
  onScroll,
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

export function initHeroEntrance(): () => void {
  const hash = window.location.hash;
  const landedAtAnchor = hash.length > 1 && hash !== '#main';
  if (initialized || prefersReducedMotion() || landedAtAnchor || window.scrollY > 80) {
    return () => {};
  }
  initialized = true;

  const desktop = isDesktopViewport();
  const amp = desktop ? 1 : 0.55;
  const heroSection = document.querySelector<HTMLElement>('[data-anim="hero-section"]');
  const navLogo = document.querySelector<HTMLElement>('[data-anim="nav-logo"]');
  const navItems = Array.from(document.querySelectorAll<HTMLElement>('[data-anim="nav-item"]'));
  const heroTitle = document.querySelector<HTMLElement>('[data-anim="hero-title"]');
  const heroLines = heroTitle
    ? Array.from(heroTitle.querySelectorAll<HTMLElement>('[data-anim="hero-line"]'))
    : [];
  const heroLine0 = document.querySelector<HTMLElement>('[data-anim-line="0"]');
  const heroLine1 = document.querySelector<HTMLElement>('[data-anim-line="1"]');
  const heroLine2 = document.querySelector<HTMLElement>('[data-anim-line="2"]');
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
  const floatAccents = Array.from(
    document.querySelectorAll<HTMLElement>('[data-anim="float-accent"]'),
  );
  const floatParallaxWrappers = Array.from(
    document.querySelectorAll<HTMLElement>('[data-anim="float-parallax"]'),
  );
  const dropzoneTiles = Array.from(
    document.querySelectorAll<HTMLElement>('[data-anim="dropzone-tile"]'),
  );

  // Decorative-only cards (aria-hidden="true", pointer-events-none) may fade in
  if (floatAccents.length) utils.set(floatAccents, { opacity: 0, scale: 0.72, rotate: -8 });

  const floatLoops: JSAnimation[] = [];
  const scrollAnims: JSAnimation[] = [];

  const timeline: Timeline = createTimeline({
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

    timeline.call(() => {
      const floatConfigs = [
        {
          x: [0, 14 * amp, -8 * amp, 0],
          y: [0, -22 * amp, -8 * amp, 0],
          rotate: [0, -7, 4, 0],
          scale: [1, 1.03, 0.98, 1],
          duration: 3600,
        },
        {
          x: [0, -14 * amp, 10 * amp, 0],
          y: [0, 20 * amp, -10 * amp, 0],
          rotate: [0, 8, -5, 0],
          scale: [1, 0.98, 1.03, 1],
          duration: 4100,
        },
        {
          x: [0, -16 * amp, 8 * amp, 0],
          y: [0, -24 * amp, -6 * amp, 0],
          rotate: [0, 7, -4, 0],
          scale: [1, 1.03, 0.98, 1],
          duration: 3400,
        },
        {
          x: [0, 14 * amp, -10 * amp, 0],
          y: [0, 18 * amp, -12 * amp, 0],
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
    }, 900);
  }

  // Scroll choreography across all screen sizes (scaled amplitudes on mobile/tablet)
  if (heroSection) {
    const heroScrollCfg = onScroll({
      target: heroSection,
      enter: 'top top',
      leave: 'bottom top',
      sync: 0.45,
    });

    if (heroLine0) {
      scrollAnims.push(
        animate(heroLine0, {
          translateX: [0, -56 * amp],
          ease: 'linear',
          autoplay: heroScrollCfg,
        }),
      );
    }

    if (heroLine1) {
      scrollAnims.push(
        animate(heroLine1, {
          scale: [1, 1 + 0.035 * amp],
          ease: 'linear',
          autoplay: heroScrollCfg,
        }),
      );
    }

    if (heroLine2) {
      scrollAnims.push(
        animate(heroLine2, {
          translateX: [0, 56 * amp],
          ease: 'linear',
          autoplay: heroScrollCfg,
        }),
      );
    }

    const dropzoneStage = heroSection.querySelector<HTMLElement>('.dropzone-stage');
    if (dropzoneStage) {
      scrollAnims.push(
        animate(dropzoneStage, {
          '--fan': [0, 1],
          ease: 'linear',
          autoplay: heroScrollCfg,
        }),
      );
    }

    // t3-style zoom-through: tiles framing the dropzone scale up and drift
    // outward past the edges, scrubbed to scroll (reverses on scroll up).
    // Transform/opacity only, absolutely positioned: no layout shift.
    const tileDrift = [
      { x: -190, y: -150, from: -6, rotate: -22 },
      { x: -260, y: -30, from: 3, rotate: 13 },
      { x: -180, y: 130, from: 6, rotate: 24 },
      { x: 190, y: -150, from: 6, rotate: 22 },
      { x: 260, y: -30, from: -3, rotate: -13 },
      { x: 180, y: 130, from: -6, rotate: -24 },
    ];
    dropzoneTiles.forEach((tile, idx) => {
      const drift = tileDrift[idx % tileDrift.length] ?? { x: 0, y: -120, from: 0, rotate: 0 };
      scrollAnims.push(
        animate(tile, {
          translateX: [0, drift.x * amp],
          translateY: [0, drift.y * amp],
          scale: [1, 1 + 1.35 * amp],
          rotate: [drift.from, drift.rotate],
          opacity: [1, 0.12],
          ease: 'linear',
          autoplay: onScroll({
            target: heroSection,
            enter: 'top top',
            leave: 'bottom top',
            sync: 0.45,
          }),
        }),
      );
    });

    const depths = [-85 * amp, 65 * amp, -105 * amp, 75 * amp];
    floatParallaxWrappers.forEach((wrapper, idx) => {
      const yShift = depths[idx % depths.length] ?? -60 * amp;
      scrollAnims.push(
        animate(wrapper, {
          translateY: [0, yShift],
          ease: 'linear',
          autoplay: onScroll({
            target: heroSection,
            enter: 'top top',
            leave: 'bottom top',
            sync: 0.4,
          }),
        }),
      );
    });
  }

  // Mouse pointer parallax (±12px desktop / ±6.6px smaller viewports) on outer float-parallax wrappers
  let pointerRaf = 0;
  let lastClientX = 0;
  let lastClientY = 0;

  const updatePointerParallax = (): void => {
    pointerRaf = 0;
    if (!heroSection) return;
    const rect = heroSection.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const normX = ((lastClientX - rect.left) / rect.width - 0.5) * 2;
    const normY = ((lastClientY - rect.top) / rect.height - 0.5) * 2;
    const clampedX = Math.max(-1, Math.min(1, normX));
    const clampedY = Math.max(-1, Math.min(1, normY));

    const factors = [12 * amp, -9 * amp, -12 * amp, 10 * amp];
    floatParallaxWrappers.forEach((wrapper, idx) => {
      const factor = factors[idx % factors.length] ?? 8 * amp;
      wrapper.style.marginLeft = `${(clampedX * factor).toFixed(1)}px`;
      wrapper.style.marginTop = `${(clampedY * factor).toFixed(1)}px`;
    });
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return;
    lastClientX = event.clientX;
    lastClientY = event.clientY;
    if (!pointerRaf) {
      pointerRaf = window.requestAnimationFrame(updatePointerParallax);
    }
  };

  if (heroSection && floatParallaxWrappers.length) {
    heroSection.addEventListener('pointermove', onPointerMove);
  }

  return () => {
    timeline.pause();
    for (const loopAnim of floatLoops) {
      loopAnim.pause();
    }
    for (const sAnim of scrollAnims) {
      sAnim.pause();
    }
    if (pointerRaf) {
      window.cancelAnimationFrame(pointerRaf);
    }
    if (heroSection) {
      heroSection.removeEventListener('pointermove', onPointerMove);
    }
  };
}
