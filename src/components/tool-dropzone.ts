import { prefersReducedMotion } from '../animations/animation-config.ts';
import { createAlertIcon, createDropzoneIcon } from './icons.ts';

export interface ToolDropzoneOptions {
  heading: string;
  ctaLabel: string;
  formatsText: string;
  accept: string;
  multiple?: boolean;
  errorMessage?: string;
  footerAction?: HTMLElement;
  onFiles: (files: File[]) => void;
}

export interface ToolDropzoneHandle {
  element: HTMLDivElement;
  dropLabel: HTMLLabelElement;
  setDragActive: (active: boolean) => void;
}

export function createToolDropzone(options: ToolDropzoneOptions): ToolDropzoneHandle {
  const {
    heading,
    ctaLabel,
    formatsText,
    accept,
    multiple = false,
    errorMessage,
    footerAction,
    onFiles,
  } = options;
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
  if (hasError) {
    dropLabel.setAttribute('data-error', 'true');
  }
  dropLabel.className = [
    'dropzone-surface flex min-h-[180px] sm:min-h-[240px] cursor-pointer flex-col items-center justify-center gap-3 rounded-[14px] border-2 border-dashed bg-surface p-8 text-center',
    hasError ? 'border-error' : 'border-borderStrong',
  ].join(' ');

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = Boolean(multiple);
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

  if (footerAction) {
    const footerRow = document.createElement('div');
    footerRow.className = 'mt-3 flex flex-wrap items-center justify-between gap-3';

    const privacy = document.createElement('p');
    privacy.className = 'm-0 text-sm text-muted';
    privacy.textContent = 'Processed on your device. Never uploaded.';

    footerRow.append(privacy, footerAction);
    wrap.append(stage, footerRow);
  } else {
    const privacy = document.createElement('p');
    privacy.className = 'mt-3 text-sm text-muted';
    privacy.textContent = 'Processed on your device. Never uploaded.';

    wrap.append(stage, privacy);
  }

  if (errorMessage) {
    const alert = document.createElement('div');
    alert.setAttribute('role', 'alert');
    alert.setAttribute('data-inline-alert', 'error');
    alert.className =
      'mt-3 flex items-start gap-2.5 rounded-[10px] bg-errorBg p-3 text-sm text-error';

    const icon = createAlertIcon({ size: 20, className: 'mt-0.5 shrink-0' });
    const text = document.createElement('span');
    text.textContent = errorMessage;

    alert.append(icon, text);
    wrap.appendChild(alert);
  }

  input.addEventListener('change', () => {
    const selected = input.files ? Array.from(input.files) : [];
    if (selected.length > 0) {
      onFiles(selected);
    }
    input.value = '';
  });

  const setDragActive = (active: boolean): void => {
    if (active) {
      dropLabel.setAttribute('data-drag-active', 'true');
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
      dropLabel.removeAttribute('data-drag-active');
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
