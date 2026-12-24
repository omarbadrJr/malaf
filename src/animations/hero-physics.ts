import Matter from 'matter-js';

const { Bodies, Body, Composite, Constraint, Engine, Events, Query } = Matter;

const STEP = 1000 / 120;
const LOGO = 0b0010;
const THING = 0b0100;
const EDGE = 0b1000;
const LANDING = 0b10000;
const SOLID = LOGO | THING | EDGE | LANDING;
/** Tiles starting inside an element pass through until clear, then turn solid. */
const GHOST = LOGO | EDGE;

interface TileBody {
  el: HTMLElement;
  body: Matter.Body;
  size: number;
  home: { x: number; y: number; angle: number };
  touching: boolean;
  slide: -1 | 0 | 1;
}

interface TileHome {
  left: number;
  top: number;
  size: number;
  angle: number;
}

interface Shelf {
  left: number;
  right: number;
  bottom: number;
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;
const readAngle = (value: string): number => radians(Number.parseFloat(value) || 0);

/** Per-glyph ink bounding boxes measured from the active computed font. */
function letterBoxes(heading: HTMLElement): DOMRect[] {
  const style = getComputedStyle(heading);
  const fontSize = Number.parseFloat(style.fontSize);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const boxes: DOMRect[] = [];

  try {
    if (context && Number.isFinite(fontSize) && fontSize > 0) {
      context.font = `${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
    }
    const lineMetrics = context ? context.measureText('x') : null;
    const content = lineMetrics
      ? lineMetrics.fontBoundingBoxAscent + lineMetrics.fontBoundingBoxDescent
      : 0;
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    const range = document.createRange();

    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.textContent ?? '';
      for (let index = 0; index < text.length; index += 1) {
        const letter = text[index] ?? '';
        if (!letter.trim()) continue;
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;

        if (context && lineMetrics && content > 0) {
          const ink = context.measureText(letter);
          const height = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent;
          if (height > 0) {
            const baseline = rect.top + (rect.height - content) / 2 + lineMetrics.fontBoundingBoxAscent;
            const top = baseline - ink.actualBoundingBoxAscent;
            boxes.push(new DOMRect(rect.left, top, rect.width, height));
            continue;
          }
        }
        boxes.push(new DOMRect(rect.left, rect.top, rect.width, rect.height));
      }
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }

  return boxes;
}

function measureWithClearedTransforms<T>(elements: HTMLElement[], measure: () => T): T {
  const saved = elements.map((el) => ({ el, transform: el.style.transform }));
  for (const item of saved) {
    item.el.style.transform = '';
  }
  try {
    return measure();
  } finally {
    for (const item of saved) {
      if (item.transform) item.el.style.transform = item.transform;
      else item.el.style.removeProperty('transform');
    }
  }
}

function findLandingHeading(): HTMLElement | null {
  const preferred = document.querySelector<HTMLElement>('#image-tools-heading');
  if (preferred && preferred.getBoundingClientRect().width > 0) {
    return preferred;
  }
  const headings = document.querySelectorAll<HTMLElement>('section[aria-label="Tool directory"] h2');
  for (const heading of headings) {
    if (heading.getBoundingClientRect().width > 0) return heading;
  }
  return preferred;
}

export interface HeroPhysicsOptions {
  startedAtTop?: boolean;
}

/**
 * Matter.js 2D physics overlay for the six homepage hero tool-icon tiles.
 * Tiles hover calmly at the top, release on first scroll, bounce off real DOM
 * geometry and per-letter heading ink boxes, and settle on the tools heading.
 */
export function startHeroPhysics(options: HeroPhysicsOptions = {}): () => void {
  const hero = document.querySelector<HTMLElement>('[data-anim="hero-section"]');
  const originals = Array.from(document.querySelectorAll<HTMLElement>('.hero-tile-mark'));
  if (!hero || originals.length === 0 || !findLandingHeading()) {
    return () => {};
  }

  const engine = Engine.create({ gravity: { x: 0, y: 2.1 }, positionIterations: 8 });
  const layer = document.createElement('div');
  layer.className = 'hero-physics-layer';
  layer.ariaHidden = 'true';

  const clones = originals.map((el) => el.cloneNode(true) as HTMLElement);
  const cloneToTile = new Map<HTMLElement, TileBody>();
  for (const el of originals) {
    el.style.visibility = 'hidden';
  }

  let tiles: TileBody[] = [];
  let things: Matter.Body[] = [];
  let ledges: Matter.Body[] = [];
  let floor: Matter.Body | null = null;
  let floorTop = 0;
  let shelf: Shelf = { left: 0, right: 0, bottom: 0 };
  let heroBottom = 0;
  let carryEnd = 0;
  let width = 0;
  let frame = 0;
  let lastTime = 0;
  let calmSince = 0;
  let wokenAt = 0;
  let snapshot: Array<{ x: number; y: number; angle: number }> = [];
  let grip: Matter.Constraint | null = null;
  let releaseActiveGrip: (() => void) | null = null;
  let savedBodyUserSelect = '';
  let builtFor = '';
  let resizeTimer = 0;
  let disposed = false;

  const isAtTop = (): boolean => window.scrollY < 24;
  let wasFloating = options.startedAtTop ? true : isAtTop();

  const abortController = new AbortController();
  const { signal } = abortController;

  const pageSize = (): string =>
    `${document.body.offsetWidth}x${document.body.offsetHeight}x${document.documentElement.clientWidth}`;

  function setWillChange(active: boolean): void {
    const value = active ? 'transform' : '';
    for (const clone of clones) {
      clone.style.willChange = value;
    }
  }

  function measureHomes(): TileHome[] {
    return originals.map((el) => {
      const rect = el.getBoundingClientRect();
      const angle = readAngle(getComputedStyle(el).getPropertyValue('--rot'));
      return {
        left: rect.left,
        top: rect.top + window.scrollY,
        size: rect.width,
        angle,
      };
    });
  }

  function build(): void {
    const landing = findLandingHeading();
    if (!landing || !hero) return;

    const homes = measureHomes();
    const landingHeader = landing.closest<HTMLElement>('[data-anim="section-header"]');
    const landingLetters = measureWithClearedTransforms(
      landingHeader ? [landingHeader] : [],
      () => letterBoxes(landing),
    );
    if (landingLetters.length === 0) return;

    const previous = new Map(tiles.map((tile) => [tile.el, tile.body]));
    Composite.clear(engine.world, false);
    cloneToTile.clear();

    width = document.documentElement.clientWidth;
    heroBottom = hero.getBoundingClientRect().bottom + window.scrollY;

    const letterRange = {
      left: Math.min(...landingLetters.map((box) => box.left)),
      right: Math.max(...landingLetters.map((box) => box.right)),
    };
    const lastTop = Math.max(...landingLetters.map((box) => box.top));
    const lastLineBoxes = landingLetters.filter((box) => box.top > lastTop - 3);
    const baseline = Math.min(...lastLineBoxes.map((box) => box.bottom));
    const searchEl = document.querySelector<HTMLElement>('[data-tool-search]');
    const searchRect = searchEl ? searchEl.getBoundingClientRect() : null;
    const hasDesktopSearch =
      width >= 1024 && searchRect !== null && searchRect.width > 0 && searchRect.left > letterRange.right + 40;
    const shelfLeft = hasDesktopSearch ? Math.max(40, letterRange.left - 100) : letterRange.left;
    const shelfRight = hasDesktopSearch
      ? Math.max(letterRange.right, Math.min(searchRect.left - 140, letterRange.right + 160))
      : Math.max(letterRange.right, Math.min(width - 24, letterRange.left + 220));
    shelf = { left: shelfLeft, right: shelfRight, bottom: baseline + window.scrollY };

    const makeStatic =
      (category: number, radius = 0) =>
      (rect: DOMRect): Matter.Body =>
        Bodies.rectangle(
          rect.left + rect.width / 2,
          rect.top + window.scrollY + rect.height / 2,
          rect.width,
          rect.height,
          {
            isStatic: true,
            friction: 0.6,
            ...(radius > 0 ? { chamfer: { radius } } : {}),
            collisionFilter: { category, mask: LOGO },
          },
        );

    const heroTitle = document.querySelector<HTMLElement>('[data-anim="hero-title"]');
    const heroLetters = heroTitle ? letterBoxes(heroTitle) : [];

    // Measure sticky workflow section at its natural top position without inline step offsets.
    const stickyWrapper = document.querySelector<HTMLElement>('[data-physics-sticky]');
    const workflowHeading = document.querySelector<HTMLElement>('#workflow-heading');
    const workflowCard = document.querySelector<HTMLElement>('[data-physics-collider="workflow-card"]');
    const savedStickyPosition = stickyWrapper ? stickyWrapper.style.position : '';
    const storySteps = workflowHeading
      ? Array.from(workflowHeading.querySelectorAll<HTMLElement>('[data-story-step]'))
      : [];

    let workflowLetters: DOMRect[] = [];
    let workflowCardRect: DOMRect | null = null;
    try {
      if (stickyWrapper) stickyWrapper.style.position = 'static';
      const measured = measureWithClearedTransforms(storySteps, () => ({
        letters: workflowHeading ? letterBoxes(workflowHeading) : [],
        cardRect: workflowCard ? workflowCard.getBoundingClientRect() : null,
      }));
      workflowLetters = measured.letters;
      workflowCardRect = measured.cardRect;
    } finally {
      if (stickyWrapper) {
        if (savedStickyPosition) stickyWrapper.style.position = savedStickyPosition;
        else stickyWrapper.style.removeProperty('position');
      }
    }

    const staticBodies: Matter.Body[] = [
      ...heroLetters.filter((rect) => rect.width > 0 && rect.height > 0).map(makeStatic(THING)),
      ...workflowLetters.filter((rect) => rect.width > 0 && rect.height > 0).map(makeStatic(THING)),
    ];

    const subcopy = document.querySelector<HTMLElement>('[data-anim="hero-subcopy"]');
    if (subcopy) {
      const rect = subcopy.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) staticBodies.push(makeStatic(THING)(rect));
    }

    const dropzoneSurface = document.querySelector<HTMLElement>('[data-homepage-dropzone] .dropzone-surface');
    if (dropzoneSurface) {
      const rect = dropzoneSurface.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) staticBodies.push(makeStatic(THING, 18)(rect));
    }

    const cta = document.querySelector<HTMLElement>('[data-homepage-dropzone] [data-magnetic]');
    if (cta) {
      const rect = cta.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) staticBodies.push(makeStatic(THING, 8)(rect));
    }

    if (workflowCardRect && workflowCardRect.width > 0 && workflowCardRect.height > 0) {
      staticBodies.push(makeStatic(THING, 18)(workflowCardRect));
    }

    // Centered low-friction bumper on the kinetic ribbon so tiles deflect visibly and slide off.
    const ribbon = document.querySelector<HTMLElement>('[data-anim="kinetic-ribbon"]');
    let ribbonBottom = heroBottom;
    if (ribbon) {
      const rect = ribbon.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        ribbonBottom = rect.bottom + window.scrollY;
        const bumperWidth = Math.min(260, width * 0.24);
        const bumperHeight = Math.max(24, rect.height - 28);
        const bumper = Bodies.rectangle(
          rect.left + rect.width / 2,
          rect.top + window.scrollY + rect.height / 2,
          bumperWidth,
          bumperHeight,
          {
            isStatic: true,
            friction: 0.02,
            frictionStatic: 0.02,
            chamfer: { radius: 14 },
            collisionFilter: { category: THING, mask: LOGO },
          },
        );
        Body.setAngle(bumper, radians(-1));
        staticBodies.push(bumper);
      }
    }

    things = staticBodies;
    ledges = landingLetters
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map(makeStatic(LANDING));

    carryEnd = Math.min(Math.max(heroBottom, ribbonBottom), shelf.bottom - 40);
    floorTop = Math.min(floorTop || window.scrollY + window.innerHeight, shelf.bottom);

    const wallHeight = Math.max(shelf.bottom, document.body.offsetHeight) * 4;
    const wall = (x: number): Matter.Body =>
      Bodies.rectangle(x, shelf.bottom / 2, 400, wallHeight, {
        isStatic: true,
        collisionFilter: { category: EDGE, mask: LOGO },
      });

    floor = Bodies.rectangle(width / 2, floorTop + 500, width * 3, 1000, {
      isStatic: true,
      friction: 0.7,
      collisionFilter: { category: EDGE, mask: LOGO },
    });

    Composite.add(engine.world, [...things, ...ledges, floor, wall(-190), wall(width + 190)]);

    const nextTiles: TileBody[] = [];
    for (let index = 0; index < clones.length; index += 1) {
      const el = clones[index];
      const home = homes[index];
      if (!el || !home) continue;

      if (home.size <= 0) {
        el.style.display = 'none';
        continue;
      }

      el.style.display = '';
      el.style.width = `${home.size}px`;
      el.style.height = `${home.size}px`;

      const centerHome = {
        x: home.left + home.size / 2,
        y: home.top + home.size / 2,
        angle: home.angle,
      };
      const old = previous.get(el);
      const startX = Math.max(home.size / 2, Math.min(old?.position.x ?? centerHome.x, width - home.size / 2));
      const startY = old?.position.y ?? centerHome.y;

      const body = Bodies.rectangle(startX, startY, home.size, home.size, {
        chamfer: { radius: home.size * 0.25 },
        angle: old?.angle ?? centerHome.angle,
        restitution: 0.3,
        friction: 0.6,
        frictionStatic: 0.8,
        frictionAir: 0.01,
        density: 0.0022,
        collisionFilter: { category: LOGO, mask: GHOST },
      });
      Composite.add(engine.world, body);

      if (grip && old && grip.bodyB === old) {
        grip.bodyB = body;
        body.collisionFilter.mask = SOLID;
      }

      const tile: TileBody = {
        el,
        body,
        size: home.size,
        home: centerHome,
        touching: false,
        slide: 0,
      };
      nextTiles.push(tile);
      cloneToTile.set(el, tile);
    }

    tiles = nextTiles;
    if (grip) {
      if (tiles.some((tile) => tile.body === grip?.bodyB)) {
        Composite.add(engine.world, grip);
      } else {
        releaseActiveGrip?.();
      }
    }
    snapshot = [];
    builtFor = pageSize();
  }

  const onCollisionActive = ({ pairs }: Matter.IEventCollision<Matter.Engine>): void => {
    for (const pair of pairs) {
      for (const tile of tiles) {
        if (tile.body === pair.bodyA || tile.body === pair.bodyB) {
          tile.touching = true;
        }
      }
    }
  };

  Events.on(engine, 'collisionActive', onCollisionActive);

  function hover({ body, home }: TileBody): void {
    body.collisionFilter.mask = 0;
    body.force.y -= body.mass * engine.gravity.y * engine.gravity.scale;
    const turn = home.angle - body.angle;
    Body.setVelocity(body, {
      x: body.velocity.x * 0.88 + (home.x - body.position.x) * 0.012,
      y: body.velocity.y * 0.88 + (home.y - body.position.y) * 0.012,
    });
    Body.setAngularVelocity(
      body,
      body.angularVelocity * 0.88 + Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.012,
    );
  }

  function release(): void {
    for (const { body } of tiles) {
      Body.setVelocity(body, { x: (Math.random() - 0.5) * 5, y: 0 });
      Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.08);
    }
  }

  function fall(tile: TileBody): void {
    const { body, size } = tile;
    const { x, y } = body.position;
    const leftBehind = y < window.scrollY - size && y < carryEnd;
    const mask = body.collisionFilter.mask ?? 0;
    const inThings = Query.collides(body, things);
    const inLedges = Query.collides(body, ledges);

    const meets = (kind: number, inside: Matter.Collision[]): number =>
      !leftBehind && ((mask & kind) !== 0 || inside.length === 0) ? kind : 0;

    const nextMask = GHOST | meets(THING, inThings) | meets(LANDING, inLedges);
    body.collisionFilter.mask = nextMask;

    const inside = [
      ...((nextMask & THING) !== 0 ? [] : inThings),
      ...((nextMask & LANDING) !== 0 ? [] : inLedges),
    ];

    // If a tile rests inside a starting collider, gently slide it out sideways.
    if (nextMask === SOLID || leftBehind) {
      tile.slide = 0;
    } else if (inside.length > 0 && body.speed < 1.5) {
      const hit = inside[0];
      if (hit) {
        const other = hit.bodyA === body ? hit.bodyB : hit.bodyA;
        if (tile.slide === 0) {
          tile.slide = x < other.position.x ? -1 : 1;
        }
        Body.setVelocity(body, { x: tile.slide * 3, y: body.velocity.y });
      }
    }

    // Drift horizontally toward the landing heading's letter span while descending.
    const inset = size * 0.3;
    const drift = Math.max(shelf.left + inset - x, 0) + Math.min(shelf.right - inset - x, 0);
    if (drift !== 0 && y > heroBottom && body.speed > 1) {
      const pull = Math.sign(drift) * Math.min(Math.abs(drift) + 80, 300);
      body.force.x += pull * body.mass * 0.0000075;
    }

    // Gentle upright torque in mid-air so most tiles settle right-side up.
    if (body.speed > 2) {
      const tilt = Math.atan2(Math.sin(body.angle), Math.cos(body.angle));
      Body.setAngularVelocity(body, body.angularVelocity * 0.995 - tilt * 0.0011);
    }
  }

  function step(floating: boolean): void {
    for (const tile of tiles) {
      if (grip?.bodyB === tile.body) continue;
      if (floating) hover(tile);
      else fall(tile);
    }
    for (const tile of tiles) {
      const { body, touching } = tile;
      tile.touching = false;
      if (!touching || body.speed > 0.6 || grip?.bodyB === body) continue;
      Body.setVelocity(body, { x: body.velocity.x * 0.8, y: body.velocity.y * 0.8 });
      Body.setAngularVelocity(body, body.angularVelocity * 0.8);
    }
    Engine.update(engine, STEP);
  }

  function render(): void {
    for (const { el, body, size } of tiles) {
      el.style.transform = `translate3d(${(body.position.x - size / 2).toFixed(2)}px, ${(body.position.y - size / 2).toFixed(2)}px, 0) rotate(${body.angle.toFixed(4)}rad)`;
    }
  }

  function hasMoved(): boolean {
    const moved = tiles.some(({ body }, index) => {
      const last = snapshot[index];
      return (
        !last ||
        Math.hypot(body.position.x - last.x, body.position.y - last.y) > 1.5 ||
        Math.abs(body.angle - last.angle) > 0.02
      );
    });
    if (moved) {
      snapshot = tiles.map(({ body }) => ({ x: body.position.x, y: body.position.y, angle: body.angle }));
    }
    return moved;
  }

  function tick(time: number): void {
    if (disposed || !floor) return;

    const floating = isAtTop();
    const carried = window.scrollY + window.innerHeight;
    const screenEnd = carried > carryEnd ? shelf.bottom : Math.min(carried, shelf.bottom);
    floorTop = floating ? screenEnd : Math.max(floorTop, screenEnd);
    Body.setPosition(floor, { x: width / 2, y: floorTop + 500 });

    if (wasFloating && !floating) {
      release();
    }
    wasFloating = floating;

    const elapsed = Math.min(Math.max(0, time - lastTime), 34);
    lastTime = time;
    for (let done = 0; done < elapsed; done += STEP) {
      step(floating);
    }
    render();

    if (grip || hasMoved()) {
      calmSince = time;
    }
    const asleep = time - calmSince > 500 || (!grip && time - wokenAt > 7000);
    if (asleep) {
      frame = 0;
      setWillChange(false);
      return;
    }
    frame = window.requestAnimationFrame(tick);
  }

  function wake(): void {
    if (disposed) return;
    calmSince = performance.now();
    wokenAt = calmSince;
    if (frame !== 0) return;
    setWillChange(true);
    lastTime = calmSince;
    frame = window.requestAnimationFrame(tick);
  }

  function grab(event: PointerEvent, el: HTMLElement): void {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    const tile = cloneToTile.get(el);
    if (!tile) return;

    event.preventDefault();
    releaseActiveGrip?.();
    savedBodyUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';

    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events may not have an active pointer capture target.
    }

    const point = { x: event.pageX, y: event.pageY };
    tile.body.collisionFilter.mask = SOLID;
    const constraint = Constraint.create({
      pointA: point,
      bodyB: tile.body,
      pointB: { x: point.x - tile.body.position.x, y: point.y - tile.body.position.y },
      length: 0,
      stiffness: 0.12,
      damping: 0.08,
    });
    grip = constraint;
    Composite.add(engine.world, constraint);

    let released = false;
    const onMove = (next: PointerEvent): void => {
      if (grip === constraint) {
        grip.pointA = { x: next.pageX, y: next.pageY };
      }
      wake();
    };

    const drop = (): void => {
      if (released) return;
      released = true;
      if (grip === constraint) {
        Composite.remove(engine.world, constraint);
        grip = null;
      }
      if (releaseActiveGrip === drop) {
        releaseActiveGrip = null;
      }
      if (savedBodyUserSelect) document.body.style.userSelect = savedBodyUserSelect;
      else document.body.style.removeProperty('user-select');
      savedBodyUserSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
      el.removeEventListener('lostpointercapture', drop);
      wake();
    };

    releaseActiveGrip = drop;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', drop, { once: true });
    window.addEventListener('pointercancel', drop, { once: true });
    el.addEventListener('lostpointercapture', drop, { once: true });
    wake();
  }

  for (const el of clones) {
    el.addEventListener('pointerdown', (event) => grab(event, el), { signal });
    layer.append(el);
  }
  document.body.append(layer);

  build();
  window.addEventListener('scroll', wake, { passive: true, signal });

  const resizeObserver = new ResizeObserver(() => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (disposed || builtFor === pageSize()) return;
      build();
      wake();
    }, 150);
  });
  resizeObserver.observe(document.body);

  render();
  wake();

  return () => {
    disposed = true;
    releaseActiveGrip?.();
    if (frame !== 0) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    window.clearTimeout(resizeTimer);
    abortController.abort();
    resizeObserver.disconnect();
    setWillChange(false);
    Events.off(engine, 'collisionActive', onCollisionActive);
    Composite.clear(engine.world, false);
    layer.remove();
    for (const el of originals) {
      el.style.visibility = '';
    }
  };
}
