export interface PerformanceMetrics {
  averageFps: number;
  averageFrameMs: number;
  sampleCount: number;
  sustainedLowMs: number;
}

export interface PerformanceMonitorOptions {
  minFps?: number;
  sustainedLowMs?: number;
  warmupMs?: number;
  maxFrameDeltaMs?: number;
  minSamples?: number;
  sampleWindowSize?: number;
  onLowPerformance?: (metrics: PerformanceMetrics) => void;
}

const defaultNow = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

export class PerformanceMonitor {
  private readonly minFps: number;
  private readonly sustainedLowMs: number;
  private readonly warmupMs: number;
  private readonly maxFrameDeltaMs: number;
  private readonly sampleWindowSize: number;
  private readonly minSamples: number;
  private onLowPerformanceCallback: ((metrics: PerformanceMetrics) => void) | null;

  private started = false;
  private paused = false;
  private disposed = false;
  private triggered = false;
  private startedAtMs: number | null = null;
  private lastFrameMs: number | null = null;
  private lowSinceMs: number | null = null;
  private samples: number[] = [];

  constructor(options: PerformanceMonitorOptions = {}) {
    this.minFps =
      options.minFps !== undefined && Number.isFinite(options.minFps) && options.minFps > 0
        ? options.minFps
        : 24;
    this.sustainedLowMs =
      options.sustainedLowMs !== undefined &&
      Number.isFinite(options.sustainedLowMs) &&
      options.sustainedLowMs >= 0
        ? options.sustainedLowMs
        : 1500;
    this.warmupMs =
      options.warmupMs !== undefined && Number.isFinite(options.warmupMs) && options.warmupMs >= 0
        ? options.warmupMs
        : 600;
    this.maxFrameDeltaMs =
      options.maxFrameDeltaMs !== undefined &&
      Number.isFinite(options.maxFrameDeltaMs) &&
      options.maxFrameDeltaMs > 0
        ? options.maxFrameDeltaMs
        : 500;
    this.sampleWindowSize = Math.max(
      1,
      Math.floor(
        options.sampleWindowSize !== undefined && Number.isFinite(options.sampleWindowSize)
          ? options.sampleWindowSize
          : 30
      )
    );
    this.minSamples = Math.min(
      this.sampleWindowSize,
      Math.max(
        1,
        Math.floor(
          options.minSamples !== undefined && Number.isFinite(options.minSamples)
            ? options.minSamples
            : 6
        )
      )
    );
    this.onLowPerformanceCallback = options.onLowPerformance ?? null;
  }

  start(nowMs?: number): void {
    if (this.disposed) return;

    this.samples = [];
    this.lastFrameMs = null;
    this.lowSinceMs = null;
    this.paused = false;
    this.triggered = false;
    this.started = true;
    this.startedAtMs =
      nowMs !== undefined && Number.isFinite(nowMs) ? nowMs : defaultNow();
  }

  pause(): void {
    if (this.disposed || !this.started || this.paused) return;

    this.paused = true;
    this.lastFrameMs = null;
    this.lowSinceMs = null;
  }

  resume(nowMs?: number): void {
    if (this.disposed || !this.started || !this.paused) return;

    this.paused = false;
    this.lowSinceMs = null;
    if (
      nowMs !== undefined &&
      Number.isFinite(nowMs) &&
      this.startedAtMs !== null &&
      nowMs - this.startedAtMs >= this.warmupMs
    ) {
      this.lastFrameMs = nowMs;
    } else {
      this.lastFrameMs = null;
    }
  }

  recordFrame(nowMs: number): void {
    if (
      this.disposed ||
      !this.started ||
      this.paused ||
      this.triggered ||
      !Number.isFinite(nowMs)
    ) {
      return;
    }

    if (this.startedAtMs === null) {
      this.startedAtMs = nowMs;
    }

    if (nowMs - this.startedAtMs < this.warmupMs) {
      return;
    }

    if (this.lastFrameMs === null) {
      this.lastFrameMs = nowMs;
      return;
    }

    const deltaMs = nowMs - this.lastFrameMs;
    if (deltaMs <= 0) {
      return;
    }

    this.lastFrameMs = nowMs;

    if (deltaMs > this.maxFrameDeltaMs) {
      if (this.lowSinceMs !== null) {
        this.lowSinceMs += deltaMs;
      }
      return;
    }

    this.samples.push(deltaMs);
    if (this.samples.length > this.sampleWindowSize) {
      this.samples.shift();
    }

    if (this.samples.length < this.minSamples) {
      return;
    }

    let sum = 0;
    for (const sample of this.samples) {
      sum += sample;
    }
    const averageFrameMs = sum / this.samples.length;
    if (averageFrameMs <= 0) {
      return;
    }

    const averageFps = 1000 / averageFrameMs;
    if (averageFps < this.minFps) {
      if (this.lowSinceMs === null) {
        this.lowSinceMs = nowMs;
      }
      const lowDurationMs = nowMs - this.lowSinceMs;
      if (lowDurationMs >= this.sustainedLowMs) {
        this.triggered = true;
        this.onLowPerformanceCallback?.({
          averageFps,
          averageFrameMs,
          sampleCount: this.samples.length,
          sustainedLowMs: lowDurationMs,
        });
      }
    } else {
      this.lowSinceMs = null;
    }
  }

  getCurrentFps(): number | null {
    if (this.samples.length === 0) return null;

    let sum = 0;
    for (const sample of this.samples) {
      sum += sample;
    }
    const averageFrameMs = sum / this.samples.length;
    return averageFrameMs > 0 ? 1000 / averageFrameMs : null;
  }

  hasTriggeredFallback(): boolean {
    return this.triggered;
  }

  reset(): void {
    if (this.disposed) return;

    this.started = false;
    this.paused = false;
    this.triggered = false;
    this.startedAtMs = null;
    this.lastFrameMs = null;
    this.lowSinceMs = null;
    this.samples = [];
  }

  dispose(): void {
    this.disposed = true;
    this.started = false;
    this.paused = false;
    this.startedAtMs = null;
    this.lastFrameMs = null;
    this.lowSinceMs = null;
    this.samples = [];
    this.onLowPerformanceCallback = null;
  }
}
