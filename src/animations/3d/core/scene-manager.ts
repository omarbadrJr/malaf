import * as THREE from 'three';
import type { BaseScene } from '../scenes/shared/base-scene.ts';
import { PerformanceMonitor } from './performance-monitor.ts';
import { SharedRendererManager } from './renderer.ts';

export interface SceneManagerOptions {
  onContextLost?: () => void;
  onLowPerformance?: () => void;
}

export class SceneManager {
  private readonly container: HTMLElement;
  private readonly rendererManager = SharedRendererManager.getInstance();
  private renderer: THREE.WebGLRenderer | null = null;
  private activeScene: BaseScene | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private unmounted = false;
  private unsubscribeContextLost: (() => void) | null = null;
  private readonly onContextLostCallback?: () => void;
  private readonly onLowPerformanceCallback?: () => void;
  private performanceMonitor: PerformanceMonitor | null = null;
  private monitorStarted = false;
  private lowPerformanceTriggered = false;

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.performanceMonitor?.pause();
      this.stopLoop();
    } else if (
      this.activeScene &&
      !this.unmounted &&
      !this.rendererManager.isContextLost() &&
      !this.lowPerformanceTriggered
    ) {
      this.performanceMonitor?.resume();
      this.startLoop();
    }
  };

  constructor(container: HTMLElement, options?: SceneManagerOptions) {
    this.container = container;
    this.onContextLostCallback = options?.onContextLost;
    this.onLowPerformanceCallback = options?.onLowPerformance;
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

    this.lowPerformanceTriggered = false;
    this.monitorStarted = false;
    this.performanceMonitor = new PerformanceMonitor({
      onLowPerformance: () => {
        if (this.unmounted || this.lowPerformanceTriggered) return;
        this.lowPerformanceTriggered = true;
        this.stopLoop();
        this.onLowPerformanceCallback?.();
      },
    });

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
      this.performanceMonitor?.pause();
      this.stopLoop();
      this.onContextLostCallback?.();
    });

    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    if (!document.hidden) {
      this.startLoop();
    }

    return true;
  }

  private startLoop(): void {
    if (this.rafId !== null || this.unmounted || this.lowPerformanceTriggered) return;
    this.lastTimestamp = performance.now();

    if (this.performanceMonitor && !this.monitorStarted) {
      this.monitorStarted = true;
      this.performanceMonitor.start(this.lastTimestamp);
    }

    const tick = (now: number): void => {
      this.rafId = null;
      if (
        this.unmounted ||
        !this.activeScene ||
        !this.renderer ||
        this.lowPerformanceTriggered ||
        this.rendererManager.isContextLost()
      ) {
        return;
      }

      const deltaSeconds = Math.min((now - this.lastTimestamp) / 1000, 0.1);
      this.lastTimestamp = now;

      this.activeScene.update(deltaSeconds);
      this.renderer.render(this.activeScene.scene, this.activeScene.camera);
      this.performanceMonitor?.recordFrame(now);

      if (
        this.unmounted ||
        !this.activeScene ||
        !this.renderer ||
        this.rendererManager.isContextLost() ||
        this.lowPerformanceTriggered
      ) {
        return;
      }

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  unmount(): void {
    if (this.unmounted) return;
    this.unmounted = true;

    this.stopLoop();
    if (this.performanceMonitor) {
      this.performanceMonitor.dispose();
      this.performanceMonitor = null;
    }
    this.monitorStarted = false;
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
