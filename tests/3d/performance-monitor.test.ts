import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PerformanceMonitor,
  type PerformanceMetrics,
} from '../../src/animations/3d/core/performance-monitor.ts';

test('steady 60 FPS frames never trigger fallback and report ~60 FPS', () => {
  let triggered = 0;
  const monitor = new PerformanceMonitor({
    onLowPerformance: () => {
      triggered += 1;
    },
  });

  const frameMs = 1000 / 60;
  let now = 0;
  monitor.start(now);

  for (let i = 0; i < 300; i += 1) {
    now += frameMs;
    monitor.recordFrame(now);
  }

  assert.equal(triggered, 0);
  assert.equal(monitor.hasTriggeredFallback(), false);

  const fps = monitor.getCurrentFps();
  assert.notEqual(fps, null);
  if (fps !== null) {
    assert.ok(Math.abs(fps - 60) < 0.1, `Expected ~60 FPS, got ${fps}`);
  }
});

test('slow frames during warmupMs are ignored and never trigger fallback', () => {
  let triggered = 0;
  const monitor = new PerformanceMonitor({
    warmupMs: 600,
    sustainedLowMs: 200,
    minSamples: 3,
    onLowPerformance: () => {
      triggered += 1;
    },
  });

  monitor.start(1000);
  monitor.recordFrame(1100);
  monitor.recordFrame(1250);
  monitor.recordFrame(1400);
  monitor.recordFrame(1550);

  assert.equal(monitor.getCurrentFps(), null);
  assert.equal(triggered, 0);
  assert.equal(monitor.hasTriggeredFallback(), false);

  // Post-warmup frames start cleanly with baseline established on first post-warmup frame
  let now = 1600;
  monitor.recordFrame(now);
  assert.equal(monitor.getCurrentFps(), null);

  for (let i = 0; i < 10; i += 1) {
    now += 16.67;
    monitor.recordFrame(now);
  }

  assert.equal(triggered, 0);
  const fps = monitor.getCurrentFps();
  assert.notEqual(fps, null);
  if (fps !== null) {
    assert.ok(fps > 58 && fps < 62, `Expected ~60 FPS post-warmup, got ${fps}`);
  }
});

test('tab-switch spikes and non-positive deltas are ignored without distorting FPS', () => {
  let triggered = 0;
  const monitor = new PerformanceMonitor({
    warmupMs: 0,
    maxFrameDeltaMs: 500,
    sustainedLowMs: 1000,
    minSamples: 6,
    onLowPerformance: () => {
      triggered += 1;
    },
  });

  let now = 0;
  monitor.start(now);
  monitor.recordFrame(now); // baseline

  for (let i = 0; i < 10; i += 1) {
    now += 16.67;
    monitor.recordFrame(now);
  }

  // Non-positive deltas (equal and regressed timestamps)
  monitor.recordFrame(now);
  monitor.recordFrame(now - 20);

  // Large tab-switch / debugger spikes (> maxFrameDeltaMs)
  now += 5000;
  monitor.recordFrame(now);
  now += 1200;
  monitor.recordFrame(now);

  for (let i = 0; i < 10; i += 1) {
    now += 16.67;
    monitor.recordFrame(now);
  }

  assert.equal(triggered, 0);
  assert.equal(monitor.hasTriggeredFallback(), false);
  const fps = monitor.getCurrentFps();
  assert.notEqual(fps, null);
  if (fps !== null) {
    assert.ok(Math.abs(fps - 60) < 0.2, `Expected ~60 FPS after ignored spikes, got ${fps}`);
  }
});

test('sustained low FPS triggers onLowPerformance exactly once with accurate metrics', () => {
  const events: PerformanceMetrics[] = [];
  const monitor = new PerformanceMonitor({
    minFps: 24,
    sustainedLowMs: 1500,
    warmupMs: 600,
    minSamples: 6,
    sampleWindowSize: 30,
    onLowPerformance: (metrics) => {
      events.push(metrics);
    },
  });

  const slowDeltaMs = 1000 / 12; // ~83.33ms (12 FPS)
  let now = 0;
  monitor.start(now);

  // Advance past warmup (600ms)
  now = 600;
  monitor.recordFrame(now); // baseline

  // Feed slow frames well past 1500ms sustained duration
  for (let i = 0; i < 40; i += 1) {
    now += slowDeltaMs;
    monitor.recordFrame(now);
  }

  assert.equal(events.length, 1);
  assert.equal(monitor.hasTriggeredFallback(), true);

  const metrics = events[0];
  assert.ok(metrics !== undefined);
  assert.ok(Math.abs(metrics.averageFps - 12) < 0.1, `Expected ~12 FPS, got ${metrics.averageFps}`);
  assert.ok(
    Math.abs(metrics.averageFrameMs - slowDeltaMs) < 0.1,
    `Expected ~${slowDeltaMs}ms, got ${metrics.averageFrameMs}`
  );
  assert.ok(metrics.sampleCount >= 6 && metrics.sampleCount <= 30);
  assert.ok(
    metrics.sustainedLowMs >= 1500,
    `Expected sustainedLowMs >= 1500, got ${metrics.sustainedLowMs}`
  );

  // Further frames after trigger must remain ignored
  for (let i = 0; i < 20; i += 1) {
    now += slowDeltaMs;
    monitor.recordFrame(now);
  }
  assert.equal(events.length, 1);
});

test('brief low-FPS dip followed by recovery resets sustained low timer', () => {
  let triggered = 0;
  const monitor = new PerformanceMonitor({
    minFps: 24,
    sustainedLowMs: 1500,
    warmupMs: 0,
    minSamples: 6,
    sampleWindowSize: 10,
    onLowPerformance: () => {
      triggered += 1;
    },
  });

  let now = 0;
  monitor.start(now);
  monitor.recordFrame(now); // baseline

  // First dip (~12 FPS for ~1250ms total, under 1500ms sustainedLowMs)
  for (let i = 0; i < 15; i += 1) {
    now += 83.33;
    monitor.recordFrame(now);
  }
  assert.equal(triggered, 0);

  // Recover to 60 FPS long enough for rolling window to recover >= 24 FPS
  for (let i = 0; i < 10; i += 1) {
    now += 16.67;
    monitor.recordFrame(now);
  }
  assert.equal(triggered, 0);

  // Second dip (~12 FPS for ~1250ms total; combined dips > 2500ms but neither sustained 1500ms)
  for (let i = 0; i < 15; i += 1) {
    now += 83.33;
    monitor.recordFrame(now);
  }

  assert.equal(triggered, 0);
  assert.equal(monitor.hasTriggeredFallback(), false);
});

test('pause and resume across simulated tab hide prevent false-positive fallback', () => {
  let triggered = 0;
  const monitor = new PerformanceMonitor({
    minFps: 24,
    sustainedLowMs: 1500,
    warmupMs: 0,
    minSamples: 6,
    sampleWindowSize: 10,
    onLowPerformance: () => {
      triggered += 1;
    },
  });

  let now = 0;
  monitor.start(now);
  monitor.recordFrame(now); // baseline

  // Brief low-FPS dip (~12 FPS for 1000ms)
  for (let i = 0; i < 12; i += 1) {
    now += 83.33;
    monitor.recordFrame(now);
  }
  assert.equal(triggered, 0);

  // Pause across 10s tab hide and resume with explicit timestamp
  monitor.pause();
  now += 10_000;
  monitor.resume(now);

  // Resume with healthy 60 FPS frames
  for (let i = 0; i < 20; i += 1) {
    now += 16.67;
    monitor.recordFrame(now);
  }
  assert.equal(triggered, 0);

  // Also test pause() + resume() with no explicit timestamp argument
  monitor.pause();
  now += 10_000;
  monitor.resume();
  monitor.recordFrame(now); // re-establishes baseline cleanly

  for (let i = 0; i < 20; i += 1) {
    now += 16.67;
    monitor.recordFrame(now);
  }

  assert.equal(triggered, 0);
  assert.equal(monitor.hasTriggeredFallback(), false);
});

test('dispose stops further processing, clears buffers, and prevents callback invocation', () => {
  let triggered = 0;
  const monitor = new PerformanceMonitor({
    minFps: 24,
    sustainedLowMs: 500,
    warmupMs: 0,
    minSamples: 3,
    onLowPerformance: () => {
      triggered += 1;
    },
  });

  let now = 0;
  monitor.start(now);
  monitor.recordFrame(now);
  now += 100;
  monitor.recordFrame(now);
  now += 100;
  monitor.recordFrame(now);
  now += 100;
  monitor.recordFrame(now);
  assert.notEqual(monitor.getCurrentFps(), null);

  monitor.dispose();
  assert.equal(monitor.getCurrentFps(), null);

  for (let i = 0; i < 20; i += 1) {
    now += 100;
    monitor.recordFrame(now);
  }

  assert.equal(triggered, 0);
  assert.equal(monitor.hasTriggeredFallback(), false);
});

test('reset clears triggered and sample state so the monitor can be restarted', () => {
  let triggered = 0;
  const monitor = new PerformanceMonitor({
    minFps: 24,
    sustainedLowMs: 500,
    warmupMs: 0,
    minSamples: 3,
    onLowPerformance: () => {
      triggered += 1;
    },
  });

  let now = 0;
  monitor.start(now);
  monitor.recordFrame(now);
  for (let i = 0; i < 12; i += 1) {
    now += 100;
    monitor.recordFrame(now);
  }

  assert.equal(triggered, 1);
  assert.equal(monitor.hasTriggeredFallback(), true);

  monitor.reset();
  assert.equal(monitor.hasTriggeredFallback(), false);
  assert.equal(monitor.getCurrentFps(), null);

  monitor.start(now);
  monitor.recordFrame(now);
  for (let i = 0; i < 10; i += 1) {
    now += 16.67;
    monitor.recordFrame(now);
  }

  assert.equal(triggered, 1);
  const fps = monitor.getCurrentFps();
  assert.notEqual(fps, null);
  if (fps !== null) {
    assert.ok(Math.abs(fps - 60) < 0.2, `Expected ~60 FPS after reset, got ${fps}`);
  }
});
