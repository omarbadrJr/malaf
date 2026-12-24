import * as THREE from 'three';
import type { BaseScene } from '../scenes/shared/base-scene.ts';
import {
  PerformanceMonitor,
  type PerformanceFallbackReason,
} from './performance-monitor.ts';
import { SharedRendererManager } from './renderer.ts';

export interface SceneManagerOptions {
  onContextLost?: () => void;
  onPerformanceFallback?: (reason: PerformanceFallbackReason) => void;
}

export class SceneManager {
  private readonly container: HTMLElement;
  private readonly rendererManager = SharedRendererManager.getInstance();
  private renderer: THREE.WebGLRenderer | null = null;
  private activeScene: BaseScene | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private loopActive = false;
  private lastTimestamp = 0;
  private unmounted = false;
  private unsubscribeContextLost: (() => void) | null = null;
  private readonly onContextLostCallback?: () => void;
  private readonly performanceMonitor: PerformanceMonitor | null;

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.stopLoop();
      this.performanceMonitor?.stop();
    } else if (
      this.activeScene &&
      !this.unmounted &&
      !this.rendererManager.isContextLost() &&
      !this.performanceMonitor?.isFallbackTriggered()
    ) {
      this.performanceMonitor?.start();
      this.startLoop();
    }
  };

  constructor(container: HTMLElement, options?: SceneManagerOptions) {
    this.container = container;
    this.onContextLostCallback = options?.onContextLost;
    const onPerformanceFallback = options?.onPerformanceFallback;
    this.performanceMonitor = onPerformanceFallback
      ? new PerformanceMonitor({
          onFallback: (reason) => {
            this.stopLoop();
            onPerformanceFallback(reason);
          },
        })
      : null;
  }

  async mount(scene: BaseScene): Promise<boolean> {
    if (this.unmounted) return false;

    const renderer = this.rendererManager.acquire(this.container);
    if (!renderer) {
      scene.dispose();
      return false;
    }

    this.renderer = renderer;
    this.activeScene = scene;

    const rect = this.container.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));

    await scene.init(width, height);
    if (this.unmounted) {
      scene.dispose();
      this.rendererManager.release(this.container);
      return false;
    }

    scene.resize(width, height);
    this.rendererManager.resize(width, height);

    this.resizeObserver = new ResizeObserver((entries) => {
      if (this.unmounted || !this.activeScene) return;
      const entry = entries[0];
      if (!entry) return;
      const nextWidth = Math.max(1, Math.floor(entry.contentRect.width));
      const nextHeight = Math.max(1, Math.floor(entry.contentRect.height));
      this.rendererManager.resize(nextWidth, nextHeight);
      this.activeScene.resize(nextWidth, nextHeight);
    });
    this.resizeObserver.observe(this.container);

    this.unsubscribeContextLost = this.rendererManager.onContextLost(() => {
      this.stopLoop();
      this.performanceMonitor?.stop();
      this.onContextLostCallback?.();
    });

    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    if (!document.hidden) {
      this.performanceMonitor?.start();
      this.startLoop();
    }

    return true;
  }

  private startLoop(): void {
    if (this.loopActive) return;
    this.loopActive = true;
    this.lastTimestamp = performance.now();

    const tick = (now: number): void => {
      this.rafId = null;
      if (
        !this.loopActive ||
        this.unmounted ||
        !this.activeScene ||
        !this.renderer ||
        this.rendererManager.isContextLost()
      ) {
        return;
      }

      this.performanceMonitor?.sample(now);
      if (!this.loopActive || this.unmounted || !this.activeScene || !this.renderer) {
        return;
      }

      const deltaSeconds = Math.min((now - this.lastTimestamp) / 1000, 0.1);
      this.lastTimestamp = now;

      this.activeScene.update(deltaSeconds);
      this.renderer.render(this.activeScene.scene, this.activeScene.camera);

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    this.loopActive = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  unmount(): void {
    if (this.unmounted) return;
    this.unmounted = true;

    this.stopLoop();
    this.performanceMonitor?.destroy();
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.unsubscribeContextLost) {
      this.unsubscribeContextLost();
      this.unsubscribeContextLost = null;
    }

    if (this.activeScene) {
      this.activeScene.dispose();
      this.activeScene = null;
    }

    this.rendererManager.release(this.container);
    this.renderer = null;
  }
}
