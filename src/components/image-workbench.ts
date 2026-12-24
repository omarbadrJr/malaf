import { prefersReducedMotion } from '../animations/animation-config.ts';
import { clearFileHandoff, stageFileForToolHandoff } from '../utils/file-handoff.ts';
import { openStartOverDialog } from './dialog.ts';
import {
  createAlertIcon,
  createDropzoneIcon,
  createRedoIcon,
  createUndoIcon,
} from './icons.ts';
import { showToast } from './toast.ts';
import { TOOLS, getStartOverNewFileLabel, renderToolRow } from './tools.ts';

export type InlineAlertVariant = 'error' | 'warning' | 'info' | 'success';

const ALERT_CLASSES: Record<InlineAlertVariant, string> = {
  error: 'flex items-start gap-2.5 rounded-[10px] bg-errorBg p-3 text-sm text-error',
  warning: 'flex items-start gap-2.5 rounded-[10px] bg-warningBg p-3 text-sm text-warning',
  info: 'flex items-start gap-2.5 rounded-[10px] bg-brandSoft p-3 text-sm text-brand',
  success: 'flex items-start gap-2.5 rounded-[10px] bg-successBg p-3 text-sm text-success',
};

export function createInlineAlert(
  message: string,
  variant: InlineAlertVariant = 'error'
): HTMLDivElement {
  const box = document.createElement('div');
  box.setAttribute('role', variant === 'error' ? 'alert' : 'status');
  box.setAttribute('data-inline-alert', variant);
  box.className = ALERT_CLASSES[variant];

  const icon = createAlertIcon({ size: 20, className: 'mt-0.5 shrink-0' });
  const text = document.createElement('span');
  text.textContent = message;

  box.append(icon, text);
  return box;
}

export interface ImageDropzoneOptions {
  heading: string;
  ctaLabel: string;
  formatsText: string;
  errorMessage?: string;
  onFile: (file: File) => void;
}

export interface ImageDropzoneHandle {
  element: HTMLDivElement;
  dropLabel: HTMLLabelElement;
  setDragActive: (active: boolean) => void;
}

export function createImageDropzone(options: ImageDropzoneOptions): ImageDropzoneHandle {
  const { heading, ctaLabel, formatsText, errorMessage, onFile } = options;
  const reduceMotion = prefersReducedMotion();
  const hasError = Boolean(errorMessage);

  const wrap = document.createElement('div');
  wrap.className = 'max-w-[720px]';

  const stage = document.createElement('div');
  stage.className = 'relative isolate';

  const backSheet = document.createElement('div');
  backSheet.setAttribute('aria-hidden', 'true');
  backSheet.className = reduceMotion
    ? 'pointer-events-none absolute inset-0 -z-10 rounded-[14px] bg-recessed'
    : 'pointer-events-none absolute inset-0 -z-10 rounded-[14px] bg-recessed transition-transform duration-[180ms] -rotate-1 translate-x-1.5 translate-y-1.5';

  const dropLabel = document.createElement('label');
  dropLabel.setAttribute('data-tool-dropzone', '');
  dropLabel.className = [
    'dropzone-surface flex min-h-[180px] sm:min-h-[240px] cursor-pointer flex-col items-center justify-center gap-3 rounded-[14px] border-2 border-dashed bg-surface p-8 text-center transition-colors hover:border-brand focus-within:border-brand focus-within:bg-brandSoft',
    hasError ? 'border-error' : 'border-borderStrong',
  ].join(' ');

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';
  input.setAttribute('data-tool-file-input', '');
  input.className = 'sr-only';

  const iconWrap = document.createElement('span');
  iconWrap.className = 'text-brand';
  iconWrap.appendChild(createDropzoneIcon({ size: 24 }));

  const titleEl = document.createElement('p');
  titleEl.className = 'font-display text-lg font-semibold text-ink';
  titleEl.textContent = heading;

  const cta = document.createElement('span');
  cta.className =
    'inline-flex h-10 items-center rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover';
  cta.textContent = ctaLabel;

  const formats = document.createElement('p');
  formats.className = 'text-sm text-muted';
  formats.textContent = formatsText;

  dropLabel.append(input, iconWrap, titleEl, cta, formats);
  stage.append(backSheet, dropLabel);

  const privacy = document.createElement('p');
  privacy.className = 'mt-3 text-sm text-muted';
  privacy.textContent = 'Processed on your device. Never uploaded.';

  wrap.append(stage, privacy);

  if (errorMessage) {
    const alert = createInlineAlert(errorMessage, 'error');
    alert.classList.add('mt-3');
    wrap.appendChild(alert);
  }

  input.addEventListener('change', () => {
    const selected = input.files?.[0];
    if (selected) {
      onFile(selected);
    }
    input.value = '';
  });

  const setDragActive = (active: boolean): void => {
    if (active) {
      dropLabel.classList.remove(
        'border-dashed',
        'border-borderStrong',
        'border-error',
        'bg-surface'
      );
      dropLabel.classList.add('border-solid', 'border-brand', 'bg-brandSoft');
      if (!reduceMotion) {
        backSheet.classList.remove('-rotate-1', 'translate-x-1.5', 'translate-y-1.5');
        backSheet.classList.add('-rotate-[4deg]', 'translate-x-2', 'translate-y-2');
      }
    } else {
      dropLabel.classList.remove('border-solid', 'border-brand', 'bg-brandSoft');
      dropLabel.classList.add(
        'border-dashed',
        hasError ? 'border-error' : 'border-borderStrong',
        'bg-surface'
      );
      if (!reduceMotion) {
        backSheet.classList.remove('-rotate-[4deg]', 'translate-x-2', 'translate-y-2');
        backSheet.classList.add('-rotate-1', 'translate-x-1.5', 'translate-y-1.5');
      }
    }
  };

  return { element: wrap, dropLabel, setDragActive };
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlOptions<T extends string> {
  legend: string;
  name: string;
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
}

export interface SegmentedControlHandle<T extends string> {
  element: HTMLFieldSetElement;
  setValue: (value: T) => void;
}

export function createSegmentedControl<T extends string>(
  options: SegmentedControlOptions<T>
): SegmentedControlHandle<T> {
  let currentValue = options.value;

  const fieldset = document.createElement('fieldset');
  fieldset.className = 'flex flex-col gap-2 border-0 p-0 m-0';

  const legend = document.createElement('legend');
  legend.className = 'text-sm font-medium text-ink';
  legend.textContent = options.legend;

  const trackCols =
    options.options.length === 2
      ? 'grid-cols-2'
      : options.options.length === 3
        ? 'grid-cols-3'
        : 'grid-cols-4';
  const track = document.createElement('div');
  track.className = `grid ${trackCols} gap-1 rounded-[10px] bg-recessed p-1`;

  const labels: HTMLLabelElement[] = [];
  const radios: HTMLInputElement[] = [];

  const syncUI = (): void => {
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i];
      const radio = radios[i];
      if (!label || !radio) continue;
      const isSelected = radio.value === currentValue;
      radio.checked = isSelected;
      label.className = isSelected
        ? 'flex min-h-[32px] cursor-pointer items-center justify-center rounded-[6px] bg-surface px-1 py-1.5 text-center text-sm font-semibold leading-tight text-ink focus-within:outline focus-within:outline-2 focus-within:outline-brand focus-within:outline-offset-1'
        : 'flex min-h-[32px] cursor-pointer items-center justify-center rounded-[6px] px-1 py-1.5 text-center text-sm font-medium leading-tight text-muted transition-colors hover:text-ink focus-within:outline focus-within:outline-2 focus-within:outline-brand focus-within:outline-offset-1';
    }
  };

  for (const opt of options.options) {
    const label = document.createElement('label');
    label.setAttribute('data-segment-value', opt.value);

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = options.name;
    radio.value = opt.value;
    radio.checked = opt.value === currentValue;
    radio.className = 'sr-only';
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      currentValue = opt.value;
      syncUI();
      options.onChange(opt.value);
    });

    label.append(radio, document.createTextNode(opt.label));
    labels.push(label);
    radios.push(radio);
    track.appendChild(label);
  }

  fieldset.append(legend, track);
  syncUI();

  return {
    element: fieldset,
    setValue(next: T): void {
      currentValue = next;
      syncUI();
    },
  };
}

export interface QualityControlOptions {
  id: string;
  value: number;
  min?: number;
  max?: number;
  helpText: string;
  onChange: (percent: number, commit: boolean) => void;
}

export interface QualityControlHandle {
  element: HTMLDivElement;
  setValue: (percent: number) => void;
}

export function createQualityControl(options: QualityControlOptions): QualityControlHandle {
  const min = options.min ?? 10;
  const max = options.max ?? 95;
  let current = Math.min(max, Math.max(min, Math.round(options.value)));

  const group = document.createElement('div');
  group.className = 'flex flex-col gap-2';

  const header = document.createElement('div');
  header.className = 'flex items-center justify-between gap-2';

  const label = document.createElement('label');
  label.htmlFor = options.id;
  label.className = 'text-sm font-medium text-ink';
  label.textContent = 'Quality';

  const numberWrap = document.createElement('div');
  numberWrap.className = 'flex items-center gap-1';

  const numberInput = document.createElement('input');
  numberInput.type = 'number';
  numberInput.inputMode = 'numeric';
  numberInput.min = String(min);
  numberInput.max = String(max);
  numberInput.value = String(current);
  numberInput.setAttribute('aria-label', 'Quality percentage');
  numberInput.className =
    'w-16 rounded-[6px] border border-borderStrong bg-ground px-2 py-1 text-right font-mono text-[0.8125rem] tabular-nums text-ink';

  const pctUnit = document.createElement('span');
  pctUnit.className = 'font-mono text-[0.8125rem] text-muted';
  pctUnit.textContent = '%';

  numberWrap.append(numberInput, pctUnit);
  header.append(label, numberWrap);

  const rangeInput = document.createElement('input');
  rangeInput.id = options.id;
  rangeInput.type = 'range';
  rangeInput.min = String(min);
  rangeInput.max = String(max);
  rangeInput.step = '1';
  rangeInput.value = String(current);
  rangeInput.className = 'w-full accent-brand';

  const help = document.createElement('p');
  help.id = `${options.id}-help`;
  help.className = 'text-sm text-muted';
  help.textContent = options.helpText;
  rangeInput.setAttribute('aria-describedby', help.id);

  rangeInput.addEventListener('input', () => {
    current = Number(rangeInput.value);
    numberInput.value = String(current);
    options.onChange(current, false);
  });

  rangeInput.addEventListener('change', () => {
    current = Number(rangeInput.value);
    numberInput.value = String(current);
    options.onChange(current, true);
  });

  numberInput.addEventListener('change', () => {
    const raw = Number(numberInput.value);
    const parsed = Number.isFinite(raw) ? Math.min(max, Math.max(min, Math.round(raw))) : current;
    current = parsed;
    numberInput.value = String(parsed);
    rangeInput.value = String(parsed);
    options.onChange(parsed, true);
  });

  group.append(header, rangeInput, help);

  return {
    element: group,
    setValue(percent: number): void {
      current = Math.min(max, Math.max(min, Math.round(percent)));
      rangeInput.value = String(current);
      numberInput.value = String(current);
    },
  };
}

export interface BackgroundColorControlOptions {
  id: string;
  value: string;
  label?: string;
  helpText?: string;
  onChange: (hex: string, commit: boolean) => void;
}

export interface BackgroundColorControlHandle {
  element: HTMLDivElement;
  setValue: (hex: string) => void;
}

export function createBackgroundColorControl(
  options: BackgroundColorControlOptions
): BackgroundColorControlHandle {
  let current = /^#[0-9a-fA-F]{6}$/.test(options.value) ? options.value.toUpperCase() : '#FFFFFF';

  const wrap = document.createElement('div');
  wrap.className = 'flex flex-col gap-2';

  const label = document.createElement('label');
  label.htmlFor = options.id;
  label.className = 'text-sm font-medium text-ink';
  label.textContent = options.label ?? 'Background color (JPEG)';

  const row = document.createElement('div');
  row.className = 'flex items-center gap-2';

  const picker = document.createElement('input');
  picker.id = options.id;
  picker.type = 'color';
  picker.value = current;
  picker.className =
    'h-10 w-11 cursor-pointer rounded-[6px] border border-borderStrong bg-ground p-0.5';

  const hexInput = document.createElement('input');
  hexInput.type = 'text';
  hexInput.maxLength = 7;
  hexInput.value = current;
  hexInput.setAttribute('aria-label', 'Background hex color');
  hexInput.className =
    'w-28 rounded-[6px] border border-borderStrong bg-ground px-2.5 py-2 font-mono text-[0.8125rem] text-ink';

  const help = document.createElement('p');
  help.id = `${options.id}-help`;
  help.className = 'text-sm text-muted';
  help.textContent =
    options.helpText ??
    "JPEG doesn't support transparency. Transparent areas will use this background color.";
  picker.setAttribute('aria-describedby', help.id);
  hexInput.setAttribute('aria-describedby', help.id);

  picker.addEventListener('input', () => {
    current = picker.value.toUpperCase();
    hexInput.value = current;
    options.onChange(current, false);
  });

  picker.addEventListener('change', () => {
    current = picker.value.toUpperCase();
    hexInput.value = current;
    options.onChange(current, true);
  });

  hexInput.addEventListener('change', () => {
    const raw = hexInput.value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
      current = raw.toUpperCase();
      picker.value = current;
      hexInput.value = current;
      options.onChange(current, true);
    } else {
      hexInput.value = current;
    }
  });

  row.append(picker, hexInput);
  wrap.append(label, row, help);

  return {
    element: wrap,
    setValue(hex: string): void {
      if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
        current = hex.toUpperCase();
        picker.value = current;
        hexInput.value = current;
      }
    },
  };
}

export interface HistoryToolbarOptions {
  onUndo: () => void;
  onRedo: () => void;
  onRevert: () => void;
}

export interface HistoryToolbarHandle {
  element: HTMLDivElement;
  update: (state: { canUndo: boolean; canRedo: boolean; canRevert: boolean }) => void;
  announce: (message: string) => void;
}

export function createHistoryToolbar(options: HistoryToolbarOptions): HistoryToolbarHandle {
  const bar = document.createElement('div');
  bar.className =
    'flex flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-borderSubtle pt-2.5';

  const btnGroup = document.createElement('div');
  btnGroup.className = 'flex flex-wrap items-center gap-1.5';

  const btnClass =
    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-solid border-borderStrong bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-recessed disabled:cursor-not-allowed disabled:opacity-50';

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.setAttribute('data-history-undo', '');
  undoBtn.className = btnClass;
  undoBtn.append(createUndoIcon({ size: 20, className: 'h-4 w-4' }), document.createTextNode('Undo'));
  undoBtn.addEventListener('click', options.onUndo);

  const redoBtn = document.createElement('button');
  redoBtn.type = 'button';
  redoBtn.setAttribute('data-history-redo', '');
  redoBtn.className = btnClass;
  redoBtn.append(createRedoIcon({ size: 20, className: 'h-4 w-4' }), document.createTextNode('Redo'));
  redoBtn.addEventListener('click', options.onRedo);

  const revertBtn = document.createElement('button');
  revertBtn.type = 'button';
  revertBtn.setAttribute('data-history-revert', '');
  revertBtn.className =
    'inline-flex h-8 cursor-pointer items-center rounded-[6px] border-0 bg-transparent px-2.5 text-xs font-medium text-muted transition-colors hover:bg-recessed hover:text-ink disabled:cursor-not-allowed disabled:opacity-50';
  revertBtn.textContent = 'Revert';
  revertBtn.addEventListener('click', options.onRevert);

  const liveRegion = document.createElement('span');
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('role', 'status');

  btnGroup.append(undoBtn, redoBtn, revertBtn);
  bar.append(btnGroup, liveRegion);

  return {
    element: bar,
    update(state): void {
      undoBtn.disabled = !state.canUndo;
      redoBtn.disabled = !state.canRedo;
      revertBtn.disabled = !state.canRevert;
    },
    announce(message: string): void {
      liveRegion.textContent = message;
    },
  };
}

export function bindHistoryShortcuts(handlers: {
  onUndo: () => void;
  onRedo: () => void;
}): () => void {
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.altKey) return;
    if (!(event.metaKey || event.ctrlKey)) return;

    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }

    const key = event.key.toLowerCase();
    if (key === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        handlers.onRedo();
      } else {
        handlers.onUndo();
      }
    } else if (key === 'y' && !event.shiftKey) {
      event.preventDefault();
      handlers.onRedo();
    }
  };

  window.addEventListener('keydown', handleKeyDown);
  return () => {
    window.removeEventListener('keydown', handleKeyDown);
  };
}

export interface ResultCardOptions {
  title: string;
  sizeComparison: string;
  deltaText: string;
  deltaTone: 'success' | 'muted';
  dimensionsText?: string;
  downloadLabel: string;
  outputFile: File;
  currentToolId: string;
  onDownload: () => void;
  onEditAgain: () => void;
  onStartOver: () => void;
}

export function createResultCard(options: ResultCardOptions): DocumentFragment {
  const frag = document.createDocumentFragment();

  const title = document.createElement('h2');
  title.className =
    'font-display text-[1.375rem] font-semibold leading-[1.25] tracking-[-0.015em] text-ink';
  title.textContent = options.title;
  frag.appendChild(title);

  if (options.dimensionsText) {
    const dims = document.createElement('p');
    dims.setAttribute('data-result-dimensions', '');
    dims.className = 'font-mono text-[0.8125rem] tabular-nums text-muted';
    dims.textContent = options.dimensionsText;
    frag.appendChild(dims);
  }

  const sizeReadout = document.createElement('p');
  sizeReadout.setAttribute('data-result-size-comparison', '');
  sizeReadout.className = 'font-mono text-[0.8125rem] tabular-nums text-ink';
  sizeReadout.textContent = options.sizeComparison;

  const deltaNote = document.createElement('p');
  deltaNote.setAttribute('data-result-delta', '');
  if (options.deltaTone === 'success') {
    deltaNote.className = 'font-mono text-[0.8125rem] font-semibold tabular-nums text-success';
  } else {
    deltaNote.className = 'text-sm text-muted';
  }
  deltaNote.textContent = options.deltaText;

  const actions = document.createElement('div');
  actions.className = 'flex flex-col gap-2 pt-2';

  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.setAttribute('data-result-download', '');
  downloadBtn.className =
    'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px';
  downloadBtn.textContent = options.downloadLabel;
  downloadBtn.addEventListener('click', () => {
    options.onDownload();
    showToast(`Downloaded ${options.outputFile.name}`);
  });

  const editAgainBtn = document.createElement('button');
  editAgainBtn.type = 'button';
  editAgainBtn.setAttribute('data-result-edit-again', '');
  editAgainBtn.className =
    'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-recessed active:translate-y-px';
  editAgainBtn.textContent = 'Edit again';
  editAgainBtn.addEventListener('click', options.onEditAgain);

  const startOverBtn = document.createElement('button');
  startOverBtn.type = 'button';
  startOverBtn.setAttribute('data-result-start-over', '');
  startOverBtn.className =
    'h-10 w-full cursor-pointer rounded-[10px] border border-borderStrong bg-recessed px-4 text-sm font-semibold text-ink transition-colors hover:bg-surface active:translate-y-px';
  startOverBtn.textContent = 'Start over';
  startOverBtn.addEventListener('click', () => {
    const choiceConfig = getStartOverNewFileLabel(options.currentToolId);
    void openStartOverDialog({
      newFileLabel: choiceConfig.label,
      plural: choiceConfig.plural,
    }).then((choice) => {
      if (choice === 'new-file') {
        options.onStartOver();
      } else if (choice === 'home') {
        void clearFileHandoff().finally(() => {
          window.location.href = '/';
        });
      }
    });
  });

  actions.append(downloadBtn, editAgainBtn, startOverBtn);
  frag.append(sizeReadout, deltaNote, actions);

  const otherImageTools = TOOLS.filter(
    (tool) =>
      tool.category === 'image' &&
      tool.href !== null &&
      tool.id !== options.currentToolId
  );

  if (otherImageTools.length > 0) {
    const nextSection = document.createElement('div');
    nextSection.setAttribute('data-result-handoff-list', '');
    nextSection.className = 'flex flex-col gap-1.5 border-t border-borderSubtle pt-4';

    const nextHeading = document.createElement('h3');
    nextHeading.className = 'font-display text-sm font-semibold text-ink';
    nextHeading.textContent = 'Use in another tool';
    nextSection.appendChild(nextHeading);

    for (const tool of otherImageTools) {
      const row = renderToolRow(tool, true);
      if (row instanceof HTMLAnchorElement && tool.href) {
        const targetHref = tool.href;
        row.setAttribute('data-handoff-tool', tool.id);
        row.addEventListener('click', (event) => {
          if (
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            event.button !== 0
          ) {
            return;
          }
          event.preventDefault();
          void stageFileForToolHandoff(options.outputFile).finally(() => {
            window.location.href = targetHref;
          });
        });
      }
      nextSection.appendChild(row);
    }

    frag.appendChild(nextSection);
  }

  return frag;
}

export function createPanelActionBar(): HTMLDivElement {
  const actions = document.createElement('div');
  actions.className =
    'sticky bottom-0 z-10 -mx-5 -mb-5 mt-auto flex flex-col gap-2 rounded-b-[10px] border-t border-borderSubtle bg-surface px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:static lg:mx-0 lg:mb-0 lg:rounded-none lg:border-t-0 lg:bg-transparent lg:px-0 lg:pt-2 lg:pb-0';
  return actions;
}
