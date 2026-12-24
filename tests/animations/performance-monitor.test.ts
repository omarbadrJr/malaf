import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PERFORMANCE_MONITOR_DEFAULTS,
  PerformanceMonitor,
  isConstrainedHardware,
} from '../../src/animations/3d/core/performance-monitor.ts';

test('isConstrainedHardware flags low core counts and low memory', () => {
  assert.equal(isConstrainedHardware({ hardwareConcurrency: 2 }), true);
  assert.equal(isConstrainedHardware({ hardwareConcurrency: 1 }), true);
  assert.equal(isConstrainedHardware({ hardwareConcurrency: 3 }), false);
  assert.equal(isConstrainedHardware({ deviceMemory: 2 }), true);
  assert.equal(isConstrainedHardware({ deviceMemory: 4 }), false);
  assert.equal(isConstrainedHardware({ hardwareConcurrency: 0, deviceMemory: 0 }), false);
  assert.equal(isConstrainedHardware({}), false);
});

test('PerformanceMonitor falls back once after sustained low FPS', () => {
  const events: string[] = [];
  const monitor = new PerformanceMonitor({
    environment: { hardwareConcurrency: 8, deviceMemory: 8 },
    onFallback: (reason) => events.push(reason),
  });
  monitor.start();

  let now = 0;
  monitor.sample(now);
  // 20 FPS frames (50ms apart): below the 30 FPS target.
  for (let i = 0; i < 80; i++) {
    now += 50;
    monitor.sample(now);
  }

  assert.deepEqual(events, ['sustained-low-fps']);
  assert.equal(monitor.isFallbackTriggered(), true);
  assert.equal(monitor.isRunning(), false);

  for (let i = 0; i < 20; i++) {
    now += 50;
    monitor.sample(now);
  }
  assert.deepEqual(events, ['sustained-low-fps']);
});

test('PerformanceMonitor ignores warmup hitches and healthy frame rates', () => {
  const events: string[] = [];
  const monitor = new PerformanceMonitor({
    environment: { hardwareConcurrency: 8, deviceMemory: 8 },
    onFallback: (reason) => events.push(reason),
  });
  monitor.start();

  let now = 0;
  monitor.sample(now);
  // Slow startup frames during warmup should not trigger fallback.
  for (let i = 0; i < 5; i++) {
    now += 100;
    monitor.sample(now);
  }
  // Steady 60 FPS afterwards.
  for (let i = 0; i < 300; i++) {
    now += 16.67;
    monitor.sample(now);
  }

  assert.deepEqual(events, []);
  assert.equal(monitor.isFallbackTriggered(), false);
  assert.equal(monitor.isRunning(), true);
  monitor.destroy();
});

test('PerformanceMonitor resets degradation after recovery and ignores tab pauses', () => {
  const events: string[] = [];
  const monitor = new PerformanceMonitor({
    targetFps: PERFORMANCE_MONITOR_DEFAULTS.targetFps,
    sampleWindowMs: 500,
    sustainedDurationMs: 1500,
    warmupMs: 1000,
    environment: { hardwareConcurrency: 8, deviceMemory: 8 },
    onFallback: (reason) => events.push(reason),
  });
  monitor.start();

  let now = 0;
  monitor.sample(now);
  // 1 second warmup at 60 FPS.
  for (let i = 0; i < 60; i++) {
    now += 1000 / 60;
    monitor.sample(now);
  }
  // 1 second degraded at 20 FPS (two 500ms windows, below the 1500ms threshold).
  for (let i = 0; i < 20; i++) {
    now += 50;
    monitor.sample(now);
  }
  // Recover for 1 second at 60 FPS.
  for (let i = 0; i < 60; i++) {
    now += 1000 / 60;
    monitor.sample(now);
  }
  // Long pause (background tab) should be ignored, not counted as slow frames.
  now += 5000;
  monitor.sample(now);
  monitor.sample(now + 16);
  assert.deepEqual(events, []);

  // Another 1 second of 20 FPS alone should still be below sustained threshold.
  for (let i = 0; i < 20; i++) {
    now += 50;
    monitor.sample(now);
  }
  assert.deepEqual(events, []);
  monitor.destroy();
});

test('PerformanceMonitor detects constrained hardware asynchronously', async () => {
  const events: string[] = [];
  const monitor = new PerformanceMonitor({
    environment: { hardwareConcurrency: 2, deviceMemory: 8 },
    onFallback: (reason) => events.push(reason),
  });
  monitor.start();
  assert.deepEqual(events, []);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(events, ['constrained-hardware']);
  assert.equal(monitor.isRunning(), false);
  monitor.sample(0);
  monitor.sample(50);
  assert.deepEqual(events, ['constrained-hardware']);
});

test('PerformanceMonitor cleans up pending timers and sampling on stop and destroy', async () => {
  let constrainedCalls = 0;
  const constrained = new PerformanceMonitor({
    environment: { hardwareConcurrency: 1 },
    onFallback: () => {
      constrainedCalls += 1;
    },
  });
  constrained.start();
  constrained.stop();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(constrainedCalls, 0);

  constrained.start();
  constrained.destroy();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(constrainedCalls, 0);
  constrained.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(constrainedCalls, 0);

  let fpsCalls = 0;
  const fps = new PerformanceMonitor({
    environment: { hardwareConcurrency: 8, deviceMemory: 8 },
    onFallback: () => {
      fpsCalls += 1;
    },
  });
  fps.start();
  let now = 0;
  fps.sample(now);
  for (let i = 0; i < 10; i++) {
    now += 60;
    fps.sample(now);
  }
  fps.stop();
  assert.equal(fps.isRunning(), false);
  for (let i = 0; i < 80; i++) {
    now += 50;
    fps.sample(now);
  }
  assert.equal(fpsCalls, 0);
  fps.destroy();
  fps.sample(now + 50);
  assert.equal(fpsCalls, 0);
});
