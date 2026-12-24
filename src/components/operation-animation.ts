import { prefersReducedMotion } from '../animations/animation-config.ts';
import { isConstrainedHardware } from '../animations/3d/core/performance-monitor.ts';
import type { ModelId, StageTheme } from '../animations/3d/types.ts';
import type { OperationController } from '../operations/shared/operation-controller.ts';
import type { OperationSnapshot } from '../operations/shared/operation-types.ts';
import { createVolumeOffIcon, createVolumeOnIcon } from './icons.ts';

export type OperationSceneKind = 'compression';

export interface MountedStageRef {
  dispose(): void;
  setSoundEnabled?: (enabled: boolean) => void;
  isSoundEnabled?: () => boolean;
}

export type OperationStageMount = (
  container: HTMLElement,
  onFallback: () => void
) => Promise<MountedStageRef | null>;

export interface OperationAnimationOptions {
  controller: Pick<OperationController<unknown, unknown>, 'subscribe' | 'cancel'>;
  scene?: OperationSceneKind;
  modelId?: ModelId;
  force2D?: boolean;
  /** Keep the 3D stage mounted on idle/success (e.g. for interactive tool workbench). */
  persistentStage?: boolean;
  /** Hide the progress panel while idle or completed (show during active processing, errors, or cancel). */
  hideWhenIdle?: boolean;
  /** Optional stage mount override, intended for deterministic tests. */
  mountStage?: OperationStageMount;
}

export interface OperationAnimationHandle {
  dispose(): void;
}

export function resolveStageTheme(): StageTheme {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark') return 'dark';
  if (attr === 'light') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function mountOperationAnimation(
  container: HTMLElement,
  options: OperationAnimationOptions
): OperationAnimationHandle {
  const {
    controller,
    scene,
    modelId,
    force2D = false,
    persistentStage = false,
    hideWhenIdle = false,
    mountStage,
  } = options;

  const root = document.createElement('section');
  root.setAttribute('data-operation-animation', '');
  root.className = 'flex flex-col gap-3 rounded-[10px] border border-borderSubtle bg-surface p-4';

  const stageEl = document.createElement('div');
  stageEl.setAttribute('data-operation-stage-3d', '');
  stageEl.className =
    'relative h-56 sm:h-64 w-full overflow-hidden rounded-[10px] border border-borderSubtle bg-recessed';
  stageEl.hidden = true;

  const headerRow = document.createElement('div');
  headerRow.className = 'flex items-center justify-between gap-3';

  const statusGroup = document.createElement('div');
  statusGroup.className = 'flex min-w-0 items-center gap-2.5';

  const labelEl = document.createElement('span');
  labelEl.setAttribute('data-operation-label', '');
  labelEl.className = 'truncate text-sm font-medium text-ink';
  labelEl.textContent = 'Ready';

  const percentEl = document.createElement('span');
  percentEl.setAttribute('data-operation-percent', '');
  percentEl.className = 'font-mono text-[0.8125rem] tabular-nums text-muted';
  percentEl.hidden = true;

  const controlsGroup = document.createElement('div');
  controlsGroup.className = 'flex shrink-0 items-center gap-2';

  const soundBtn = document.createElement('button');
  soundBtn.type = 'button';
  soundBtn.setAttribute('data-operation-sound', '');
  soundBtn.setAttribute('aria-pressed', 'false');
  soundBtn.setAttribute('aria-label', 'Sound effects off');
  soundBtn.title = 'Toggle sound effects';
  soundBtn.className =
    'inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] border border-borderStrong bg-surface px-2.5 py-1.5 text-sm font-medium text-muted transition-colors hover:bg-recessed hover:text-ink';
  soundBtn.hidden = true;

  const renderSoundIcon = (enabled: boolean): void => {
    soundBtn.textContent = '';
    soundBtn.appendChild(
      enabled ? createVolumeOnIcon({ size: 20 }) : createVolumeOffIcon({ size: 20 })
    );
    soundBtn.setAttribute('aria-pressed', String(enabled));
    soundBtn.setAttribute('aria-label', enabled ? 'Sound effects on' : 'Sound effects off');
  };
  renderSoundIcon(false);

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.setAttribute('data-operation-cancel', '');
  cancelBtn.className =
    'cursor-pointer rounded-[6px] border border-borderStrong bg-surface px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-recessed';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.hidden = true;

  const trackEl = document.createElement('div');
  trackEl.setAttribute('role', 'progressbar');
  trackEl.setAttribute('aria-label', 'Operation progress');
  trackEl.setAttribute('aria-valuemin', '0');
  trackEl.setAttribute('aria-valuemax', '100');
  trackEl.className = 'h-1 w-full overflow-hidden rounded-full bg-recessed';

  const barEl = document.createElement('div');
  barEl.setAttribute('data-operation-bar', '');
  barEl.className = 'h-full rounded-full bg-brand transition-[width] duration-150';
  barEl.style.width = '0%';

  const errorBox = document.createElement('div');
  errorBox.setAttribute('role', 'alert');
  errorBox.setAttribute('data-operation-error', '');
  errorBox.className = 'rounded-[10px] bg-errorBg p-3 text-sm text-error';
  errorBox.hidden = true;

  const liveRegion = document.createElement('span');
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('role', 'status');

  statusGroup.append(labelEl, percentEl);
  controlsGroup.append(soundBtn, cancelBtn);
  headerRow.append(statusGroup, controlsGroup);
  trackEl.appendChild(barEl);
  root.append(stageEl, headerRow, trackEl, errorBox, liveRegion);
  container.appendChild(root);

  let disposed = false;
  let stageRef: MountedStageRef | null = null;
  let stageMountInFlight = false;
  let stageDisabled = false;
  let soundEnabled = false;

  const handleCancelClick = (): void => {
    controller.cancel();
  };
  cancelBtn.addEventListener('click', handleCancelClick);

  const handleSoundClick = (): void => {
    soundEnabled = !soundEnabled;
    stageRef?.setSoundEnabled?.(soundEnabled);
    renderSoundIcon(soundEnabled);
  };
  soundBtn.addEventListener('click', handleSoundClick);

  const teardown3D = (): void => {
    if (stageRef) {
      stageRef.dispose();
      stageRef = null;
    }
    stageEl.hidden = true;
    soundBtn.hidden = true;
  };

  const fallbackTo2D = (): void => {
    stageDisabled = true;
    teardown3D();
  };

  const ensure3DMounted = async (): Promise<void> => {
    if (
      disposed ||
      stageDisabled ||
      stageRef ||
      stageMountInFlight ||
      force2D ||
      (!scene && !modelId && !mountStage)
    ) {
      return;
    }

    if (isConstrainedHardware()) {
      stageDisabled = true;
      return;
    }
    if (prefersReducedMotion()) return;

    stageMountInFlight = true;
    try {
      if (mountStage) {
        stageEl.hidden = false;
        const handle = await mountStage(stageEl, fallbackTo2D);
        if (disposed || stageDisabled) {
          handle?.dispose();
          stageEl.hidden = true;
          return;
        }
        if (!handle) {
          fallbackTo2D();
          return;
        }
        handle.setSoundEnabled?.(soundEnabled);
        stageRef = handle;
        if (handle.setSoundEnabled) soundBtn.hidden = false;
        return;
      }

      const mod = await import('../animations/3d/index.ts');
      if (disposed || stageDisabled) return;

      stageEl.hidden = false;

      if (scene === 'compression') {
        const handle = await mod.mountCompressionStage(
          stageEl,
          controller,
          resolveStageTheme(),
          fallbackTo2D
        );
        if (disposed || stageDisabled) {
          handle?.dispose();
          stageEl.hidden = true;
          return;
        }
        if (!handle || !stageEl.querySelector('canvas')) {
          handle?.dispose();
          fallbackTo2D();
          return;
        }
        handle.setSoundEnabled(soundEnabled);
        stageRef = handle;
        soundBtn.hidden = false;
        return;
      }

      if (modelId) {
        const handle = await mod.mountModelPreview(
          stageEl,
          modelId,
          resolveStageTheme(),
          fallbackTo2D
        );
        if (disposed || stageDisabled) {
          handle.dispose();
          stageEl.hidden = true;
          return;
        }
        if (!stageEl.querySelector('canvas')) {
          handle.dispose();
          fallbackTo2D();
          return;
        }
        stageRef = handle;
      }
    } catch {
      fallbackTo2D();
    } finally {
      stageMountInFlight = false;
    }
  };

  const renderSnapshot = (snapshot: OperationSnapshot<unknown>): void => {
    const { state, progress, error } = snapshot;
    const isActive = state === 'preparing' || state === 'processing' || state === 'finalizing';

    if (hideWhenIdle) {
      root.hidden = state === 'idle' || state === 'success';
    }

    cancelBtn.hidden = !isActive;

    const displayLabel =
      progress.label ||
      (state === 'idle'
        ? 'Ready'
        : state === 'success'
          ? 'Done'
          : state === 'cancelled'
            ? 'Cancelled'
            : 'Processing…');
    labelEl.textContent = displayLabel;

    if (progress.ratio !== null) {
      const pct = Math.round(progress.ratio * 100);
      percentEl.textContent = `${pct}%`;
      percentEl.hidden = false;
      barEl.style.width = `${pct}%`;
      trackEl.setAttribute('aria-valuenow', String(pct));
    } else {
      percentEl.hidden = true;
      barEl.style.width = isActive ? '38%' : state === 'success' ? '100%' : '0%';
      trackEl.removeAttribute('aria-valuenow');
    }

    if (state === 'error' && error) {
      errorBox.textContent = error;
      errorBox.hidden = false;
    } else {
      errorBox.textContent = '';
      errorBox.hidden = true;
    }

    if (isActive || state === 'success' || state === 'cancelled') {
      liveRegion.textContent =
        progress.ratio !== null
          ? `${displayLabel} ${Math.round(progress.ratio * 100)}%`
          : displayLabel;
    } else if (state === 'idle') {
      liveRegion.textContent = '';
    }

    if (isActive || persistentStage) {
      void ensure3DMounted();
    } else if (state === 'idle' || state === 'cancelled' || state === 'error') {
      teardown3D();
    }
  };

  const unsubscribe = controller.subscribe(renderSnapshot);

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      cancelBtn.removeEventListener('click', handleCancelClick);
      soundBtn.removeEventListener('click', handleSoundClick);
      teardown3D();
      root.remove();
    },
  };
}
