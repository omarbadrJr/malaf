export type PerformanceFallbackReason = 'sustained-low-fps' | 'constrained-hardware';

export interface PerformanceEnvironment {
  readonly hardwareConcurrency?: number;
  readonly deviceMemory?: number;
}

export interface PerformanceMonitorOptions {
  /** Frame rate below which a measurement window counts as degraded. */
  targetFps?: number;
  /** Duration of each FPS measurement window in milliseconds. */
  sampleWindowMs?: number;
  /** Total degraded time required before falling back to the 2D progress UI. */
  sustainedDurationMs?: number;
  /** Grace period after start to ignore initial shader compilation / asset loading hitches. */
  warmupMs?: number;
  /** Gaps larger than this are treated as pauses (e.g. background tab) instead of slow frames. */
  maxFrameGapMs?: number;
  /** Environment snapshot used for constrained-hardware detection. */
  environment?: PerformanceEnvironment;
  /** Called at most once when sustained low FPS or constrained hardware is detected. */
  onFallback: (reason: PerformanceFallbackReason) => void;
}

export const PERFORMANCE_MONITOR_DEFAULTS = {
  targetFps: 30,
  sampleWindowMs: 500,
  sustainedDurationMs: 1500,
  warmupMs: 1000,
  maxFrameGapMs: 1000,
} as const;

const CONSTRAINED_MAX_CORES = 2;
const CONSTRAINED_MAX_MEMORY_GB = 2;

type NavigatorWithMemory = Navigator & { readonly deviceMemory?: number };

export function readPerformanceEnvironment(): PerformanceEnvironment {
  if (typeof navigator === 'undefined') return {};
  const nav = navigator as NavigatorWithMemory;
  return {
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
  };
}

export function isConstrainedHardware(
  environment: PerformanceEnvironment = readPerformanceEnvironment()
): boolean {
  const cores = environment.hardwareConcurrency;
  if (typeof cores === 'number' && cores > 0 && cores <= CONSTRAINED_MAX_CORES) {
    return true;
  }
  const memory = environment.deviceMemory;
  if (typeof memory === 'number' && memory > 0 && memory <= CONSTRAINED_MAX_MEMORY_GB) {
    return true;
  }
  return false;
}

export class PerformanceMonitor {
  private readonly targetFps: number;
  private readonly sampleWindowMs: number;
  private readonly sustainedDurationMs: number;
  private readonly warmupMs: number;
  private readonly maxFrameGapMs: number;
  private readonly environment: PerformanceEnvironment;
  private readonly onFallback: (reason: PerformanceFallbackReason) => void;

  private running = false;
  private destroyed = false;
  private fallbackTriggered = false;
  private firstTimestamp: number | null = null;
  private lastTimestamp: number | null = null;
  private windowStart: number | null = null;
  private windowFrames = 0;
  private degradedDurationMs = 0;
  private constrainedTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: PerformanceMonitorOptions) {
    this.targetFps = options.targetFps ?? PERFORMANCE_MONITOR_DEFAULTS.targetFps;
    this.sampleWindowMs = options.sampleWindowMs ?? PERFORMANCE_MONITOR_DEFAULTS.sampleWindowMs;
    this.sustainedDurationMs =
      options.sustainedDurationMs ?? PERFORMANCE_MONITOR_DEFAULTS.sustainedDurationMs;
    this.warmupMs = options.warmupMs ?? PERFORMANCE_MONITOR_DEFAULTS.warmupMs;
    this.maxFrameGapMs = options.maxFrameGapMs ?? PERFORMANCE_MONITOR_DEFAULTS.maxFrameGapMs;
    this.environment = options.environment ?? readPerformanceEnvironment();
    this.onFallback = options.onFallback;
  }

  start(): void {
    if (this.destroyed || this.fallbackTriggered || this.running) return;
    this.running = true;
    this.resetMeasurements();

    if (isConstrainedHardware(this.environment)) {
      this.constrainedTimer = setTimeout(() => {
        this.constrainedTimer = null;
        if (!this.running || this.destroyed) return;
        this.triggerFallback('constrained-hardware');
      }, 0);
    }
  }

  stop(): void {
    this.running = false;
    this.clearConstrainedTimer();
    this.resetMeasurements();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stop();
  }

  /** Feed a rendered frame timestamp (same clock as requestAnimationFrame). */
  sample(timestampMs: number): void {
    if (!this.running || this.destroyed || this.fallbackTriggered) return;
    if (!Number.isFinite(timestampMs)) return;

    if (this.lastTimestamp === null || this.firstTimestamp === null) {
      this.firstTimestamp = timestampMs;
      this.lastTimestamp = timestampMs;
      return;
    }

    const delta = timestampMs - this.lastTimestamp;
    if (delta <= 0) return;
    if (delta > this.maxFrameGapMs) {
      this.firstTimestamp = timestampMs;
      this.lastTimestamp = timestampMs;
      this.windowStart = null;
      this.windowFrames = 0;
      this.degradedDurationMs = 0;
      return;
    }

    this.lastTimestamp = timestampMs;

    if (timestampMs - this.firstTimestamp < this.warmupMs) return;

    if (this.windowStart === null) {
      this.windowStart = timestampMs;
      this.windowFrames = 0;
      return;
    }

    this.windowFrames += 1;
    const windowElapsed = timestampMs - this.windowStart;
    if (windowElapsed < this.sampleWindowMs) return;

    const fps = (this.windowFrames * 1000) / windowElapsed;
    if (fps < this.targetFps) {
      this.degradedDurationMs += windowElapsed;
    } else {
      this.degradedDurationMs = 0;
    }

    this.windowStart = timestampMs;
    this.windowFrames = 0;

    if (this.degradedDurationMs >= this.sustainedDurationMs) {
      this.triggerFallback('sustained-low-fps');
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  isFallbackTriggered(): boolean {
    return this.fallbackTriggered;
  }

  private triggerFallback(reason: PerformanceFallbackReason): void {
    if (this.fallbackTriggered || this.destroyed) return;
    this.fallbackTriggered = true;
    this.running = false;
    this.clearConstrainedTimer();
    this.onFallback(reason);
  }

  private resetMeasurements(): void {
    this.firstTimestamp = null;
    this.lastTimestamp = null;
    this.windowStart = null;
    this.windowFrames = 0;
    this.degradedDurationMs = 0;
  }

  private clearConstrainedTimer(): void {
    if (this.constrainedTimer === null) return;
    clearTimeout(this.constrainedTimer);
    this.constrainedTimer = null;
  }
}
