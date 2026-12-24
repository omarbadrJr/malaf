import { animate } from 'animejs';
import * as THREE from 'three';
import { prefersReducedMotion } from '../animation-config.ts';
import { SoundManager } from './audio/sound-manager.ts';
import { AnimationLifecycle } from './core/animation-lifecycle.ts';
import { loadModel } from './core/asset-loader.ts';
import { ProgressBridge } from './core/progress-bridge.ts';
import { SceneManager } from './core/scene-manager.ts';
import { CompressionScene } from './scenes/image/compression.ts';
import { BaseScene } from './scenes/shared/base-scene.ts';
import type { OperationController } from '../../operations/shared/operation-controller.ts';
import type { ModelId, StagePreviewHandle, StageTheme } from './types.ts';
import { normalizeModel } from './utils/model-utils.ts';

export * from './types.ts';
export { SoundManager, type SoundCue } from './audio/sound-manager.ts';
export { AnimationLifecycle } from './core/animation-lifecycle.ts';
export { clearModelCache, loadModel } from './core/asset-loader.ts';
export { ProgressBridge, type ProgressTarget } from './core/progress-bridge.ts';
export {
  PERFORMANCE_MONITOR_DEFAULTS,
  PerformanceMonitor,
  isConstrainedHardware,
  readPerformanceEnvironment,
  type PerformanceEnvironment,
  type PerformanceFallbackReason,
  type PerformanceMonitorOptions,
} from './core/performance-monitor.ts';
export { SharedRendererManager } from './core/renderer.ts';
export { SceneManager } from './core/scene-manager.ts';
export { CompressionScene } from './scenes/image/compression.ts';
export { FileCharacter, type CharacterExpression } from './objects/file-character.ts';
export { BaseScene } from './scenes/shared/base-scene.ts';
export { createStageCamera, updateCameraAspect } from './scenes/shared/camera-setup.ts';
export { createStudioLighting } from './scenes/shared/lighting.ts';
export { disposeMaterial, disposeObject3D, normalizeModel } from './utils/model-utils.ts';

class ModelPreviewScene extends BaseScene {
  private readonly modelId: ModelId;
  private readonly lifecycle = new AnimationLifecycle();

  constructor(modelId: ModelId, aspect: number, theme: StageTheme) {
    super(aspect, theme);
    this.modelId = modelId;
  }

  async init(_width: number, _height: number): Promise<void> {
    const model = await loadModel(this.modelId);
    if (this.disposed) return;

    normalizeModel(model, { targetSize: 2.1 });

    const pivot = new THREE.Group();
    pivot.add(model);
    this.scene.add(pivot);

    if (!prefersReducedMotion()) {
      this.lifecycle.track(
        animate(pivot.rotation, {
          y: Math.PI * 2,
          duration: 9000,
          ease: 'linear',
          loop: true,
        })
      );
      this.lifecycle.track(
        animate(pivot.position, {
          y: [-0.08, 0.08],
          duration: 2400,
          ease: 'inOutSine',
          alternate: true,
          loop: true,
        })
      );
    }
  }

  override dispose(): void {
    this.lifecycle.stopAll();
    super.dispose();
  }
}

export async function mountModelPreview(
  container: HTMLElement,
  modelId: ModelId,
  theme: StageTheme = 'light',
  onContextLost?: () => void
): Promise<StagePreviewHandle> {
  const rect = container.getBoundingClientRect();
  const aspect = rect.height > 0 ? rect.width / rect.height : 1;

  const scene = new ModelPreviewScene(modelId, aspect, theme);
  const manager = new SceneManager(container, {
    onContextLost,
    onPerformanceFallback: onContextLost,
  });
  const mounted = await manager.mount(scene);

  if (!mounted) {
    manager.unmount();
  }

  return {
    dispose(): void {
      manager.unmount();
    },
  };
}

export interface CompressionStageHandle {
  dispose(): void;
  setSoundEnabled(enabled: boolean): void;
  isSoundEnabled(): boolean;
}

export async function mountCompressionStage(
  container: HTMLElement,
  controller: Pick<OperationController<unknown, unknown>, 'subscribe'>,
  theme: StageTheme = 'light',
  onContextLost?: () => void
): Promise<CompressionStageHandle | null> {
  const rect = container.getBoundingClientRect();
  const aspect = rect.height > 0 ? rect.width / rect.height : 1;

  const scene = new CompressionScene(aspect, theme);
  const manager = new SceneManager(container, {
    onContextLost,
    onPerformanceFallback: onContextLost,
  });
  const mounted = await manager.mount(scene);

  if (!mounted) {
    manager.unmount();
    return null;
  }

  const bridge = new ProgressBridge();
  bridge.attach(controller, scene);

  const sound = SoundManager.getInstance();

  return {
    dispose(): void {
      bridge.detach();
      manager.unmount();
    },
    setSoundEnabled(enabled: boolean): void {
      sound.setEnabled(enabled);
    },
    isSoundEnabled(): boolean {
      return sound.isEnabled();
    },
  };
}
