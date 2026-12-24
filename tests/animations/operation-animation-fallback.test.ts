import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PerformanceMonitor,
  type PerformanceFallbackReason,
} from '../../src/animations/3d/core/performance-monitor.ts';
import { OperationController } from '../../src/operations/shared/operation-controller.ts';
import {
  mountOperationAnimation,
  type OperationAnimationHandle,
  type OperationAnimationOptions,
} from '../../src/components/operation-animation.ts';

type Listener = (event: { type: string }) => void;

class FakeElement {
  readonly tagName: string;
  fmt: string;
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  style: Record<string, string> = {};
  className = '';
  hidden = false;
  type = '';
  title = '';
  textContent = '';
  private readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(tagName: string) {
    this.tagName = tagName.toLowerCase();
    this.fmt = tagName;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  appendChild<T extends FakeElement>(child: T): T {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }

  removeChild(child: FakeElement): void {
    const index = this.children.indexOf(child);
    if (index >= 0) {
      this.children.splice(index, 1);
      child.parentElement = null;
    }
  }

  remove(): void {
    this.parentElement?.removeChild(this);
  }

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchClick(): void {
    for (const listener of [...(this.listeners.get('click') ?? [])]) {
      listener({ type: 'click' });
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  getBoundingClientRect(): { width: number; height: number } {
    return { width: 320, height: 240 };
  }
}

interface DomContext {
  container: FakeElement;
  restore: () => void;
}

function installFakeDom(): DomContext {
  const body = new FakeElement('body');
  const documentElement = new FakeElement('html');
  documentElement.setAttribute('data-theme', 'light');

  const fakeDocument = {
    documentElement,
    body,
    hidden: false,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const fakeWindow = {
    matchMedia: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  };

  const globalObject = globalThis as Record<string, unknown>;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  globalObject.window = fakeWindow;
  globalObject.document = fakeDocument;
  Object.defineProperty(globalThis, 'navigator', {
    value: { hardwareConcurrency: 8, deviceMemory: 8 },
    configurable: true,
  });

  const container = new FakeElement('div');
  body.appendChild(container);

  return {
    container,
    restore: () => {
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow);
      } else {
        delete globalObject.window;
      }
      if (previousDocument) {
        Object.defineProperty(globalThis, 'document', previousDocument);
      } else {
        delete globalObject.document;
      }
      if (previousNavigator) {
        Object.defineProperty(globalThis, 'navigator', previousNavigator);
      } else {
        delete globalObject.navigator;
      }
    },
  };
}

function setNavigatorInfo(info: { hardwareConcurrency?: number; deviceMemory?: number }): void {
  Object.defineProperty(globalThis, 'navigator', {
    value: info,
    configurable: true,
  });
}

function findByAttr(root: FakeElement, attr: string): FakeElement {
  if (root.hasAttribute(attr)) return root;
  for (const child of root.children) {
    try {
      return findByAttr(child, attr);
    } catch {
      // Keep searching siblings.
    }
  }
  throw new Error(`Attribute ${attr} not found`);
}

async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

test('sustained low-FPS simulation transitions OperationAnimation to the 2D fallback without interrupting processing', async () => {
  const dom = installFakeDom();
  try {
    const controller = new OperationController<void, string>();
    let mountCalls = 0;
    let disposeCalls = 0;
    let fallback: (() => void) | null = null;

    const animation = mountOperationAnimation(dom.container, {
      controller,
      scene: 'compression',
      persistentStage: true,
      mountStage: async (_container, onFallback) => {
        mountCalls += 1;
        fallback = onFallback;
        return {
          dispose: () => {
            disposeCalls += 1;
          },
          setSoundEnabled: () => {},
          isSoundEnabled: () => false,
        };
      },
    });

    await flushAsync();

    const root = dom.container.children[0] as FakeElement;
    const stageEl = findByAttr(root, 'data-operation-stage-3d');
    const soundBtn = findByAttr(root, 'data-operation-sound');
    const labelEl = findByAttr(root, 'data-operation-label');
    const percentEl = findByAttr(root, 'data-operation-percent');
    const barEl = findByAttr(root, 'data-operation-bar');

    assert.equal(mountCalls, 1);
    assert.equal(stageEl.hidden, false);
    assert.equal(soundBtn.hidden, false);

    let releaseOperation: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseOperation = resolve;
    });
    const runPromise = controller.run(undefined, async (_input, ctx) => {
      ctx.reportProgress({ ratio: 0.25, label: 'Compressing image…' });
      await gate;
      ctx.reportProgress({ ratio: 0.75, label: 'Compressing image…' });
      return 'compressed-result';
    });

    assert.equal(labelEl.textContent, 'Compressing image…');
    assert.equal(percentEl.textContent, '25%');
    assert.equal(barEl.style.width, '25%');

    const reasons: PerformanceFallbackReason[] = [];
    const monitor = new PerformanceMonitor({
      environment: { hardwareConcurrency: 8, deviceMemory: 8 },
      onFallback: (reason) => {
        reasons.push(reason);
        fallback?.();
      },
    });
    monitor.start();
    let now = 0;
    monitor.sample(now);
    for (let i = 0; i < 60; i++) {
      now += 50;
      monitor.sample(now);
    }

    assert.deepEqual(reasons, ['sustained-low-fps']);
    assert.equal(disposeCalls, 1);
    assert.equal(stageEl.hidden, true);
    assert.equal(soundBtn.hidden, true);

    releaseOperation?.();
    const result = await runPromise;
    assert.equal(result, 'compressed-result');
    assert.equal(labelEl.textContent, 'Done');
    assert.equal(barEl.style.width, '100%');
    assert.equal(stageEl.hidden, true);
    assert.equal(mountCalls, 1);
    assert.equal(disposeCalls, 1);

    animation.dispose();
    assert.equal(root.parentElement, null);
    assert.equal(disposeCalls, 1);
    animation.dispose();
    monitor.destroy();
  } finally {
    dom.restore();
  }
});

test('disposing OperationAnimation disposes the mounted 3D stage and removes listeners', async () => {
  const dom = installFakeDom();
  try {
    const controller = new OperationController<void, string>();
    let disposeCalls = 0;

    let animation: OperationAnimationHandle | null = mountOperationAnimation(dom.container, {
      controller,
      scene: 'compression',
      persistentStage: true,
      mountStage: async () => ({
        dispose: () => {
          disposeCalls += 1;
        },
      }),
    });

    await flushAsync();
    const root = dom.container.children[0] as FakeElement;
    const cancelBtn = findByAttr(root, 'data-operation-cancel');
    const soundBtn = findByAttr(root, 'data-operation-sound');
    assert.equal(cancelBtn.listenerCount('click'), 1);
    assert.equal(soundBtn.listenerCount('click'), 1);

    animation.dispose();
    animation = null;
    assert.equal(disposeCalls, 1);
    assert.equal(root.parentElement, null);
    assert.equal(cancelBtn.listenerCount('click'), 0);
    assert.equal(soundBtn.listenerCount('click'), 0);
  } finally {
    dom.restore();
  }
});

test('OperationAnimation skips mounting the 3D stage on constrained hardware', async () => {
  const dom = installFakeDom();
  try {
    setNavigatorInfo({ hardwareConcurrency: 2, deviceMemory: 4 });
    const controller = new OperationController<void, string>();
    let mountCalls = 0;

    const animation = mountOperationAnimation(dom.container, {
      controller,
      scene: 'compression',
      persistentStage: true,
      mountStage: async () => {
        mountCalls += 1;
        return { dispose: () => {} };
      },
    });

    await flushAsync();
    const root = dom.container.children[0] as FakeElement;
    const stageEl = findByAttr(root, 'data-operation-stage-3d');
    assert.equal(mountCalls, 0);
    assert.equal(stageEl.hidden, true);
    animation.dispose();
  } finally {
    dom.restore();
  }
});

test('force2D and reduced-motion modes keep the 2D progress fallback', async () => {
  const dom = installFakeDom();
  try {
    let mountCalls = 0;
    const controller = new OperationController<void, string>();
    const options: OperationAnimationOptions = {
      controller,
      scene: 'compression',
      force2D: true,
      mountStage: async () => {
        mountCalls += 1;
        return { dispose: () => {} };
      },
    };
    const animation = mountOperationAnimation(dom.container, options);
    await flushAsync();
    assert.equal(mountCalls, 0);
    animation.dispose();
  } finally {
    dom.restore();
  }
});

test('compactOnSuccess hides stage toggle after performance fallback and on constrained hardware', async () => {
  const dom = installFakeDom();
  try {
    // Case 1: performance fallback during active run
    const controller = new OperationController<void, string>();
    let fallback: (() => void) | null = null;
    const animation = mountOperationAnimation(dom.container, {
      controller,
      scene: 'compression',
      persistentStage: true,
      compactOnSuccess: true,
      mountStage: async (_container, onFallback) => {
        fallback = onFallback;
        return {
          dispose: () => {},
          setSoundEnabled: () => {},
        };
      },
    });
    await flushAsync();
    const root = dom.container.children[0] as FakeElement;
    const stageEl = findByAttr(root, 'data-operation-stage-3d');
    const toggleBtn = findByAttr(root, 'data-operation-stage-toggle');
    const soundBtn = findByAttr(root, 'data-operation-sound');

    assert.equal(stageEl.hidden, false);
    assert.equal(soundBtn.hidden, false);
    fallback?.();
    await controller.run(undefined, async () => 'ok');
    assert.equal(stageEl.hidden, true);
    assert.equal(soundBtn.hidden, true);
    assert.equal(toggleBtn.hidden, true);
    animation.dispose();

    // Case 2: constrained hardware skips mounting and keeps toggle hidden on success
    setNavigatorInfo({ hardwareConcurrency: 2, deviceMemory: 4 });
    const constrainedController = new OperationController<void, string>();
    let mountCalls = 0;
    const constrainedAnim = mountOperationAnimation(dom.container, {
      controller: constrainedController,
      scene: 'compression',
      persistentStage: true,
      compactOnSuccess: true,
      mountStage: async () => {
        mountCalls += 1;
        return { dispose: () => {}, setSoundEnabled: () => {} };
      },
    });
    await flushAsync();
    const constrainedRoot = dom.container.children[0] as FakeElement;
    const constrainedToggle = findByAttr(constrainedRoot, 'data-operation-stage-toggle');
    const constrainedStage = findByAttr(constrainedRoot, 'data-operation-stage-3d');
    await constrainedController.run(undefined, async () => 'ok');
    assert.equal(mountCalls, 0);
    assert.equal(constrainedStage.hidden, true);
    assert.equal(constrainedToggle.hidden, true);
    constrainedAnim.dispose();
  } finally {
    dom.restore();
  }
});
