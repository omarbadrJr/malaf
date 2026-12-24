import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'virtual:uno.css';
import '../styles/tokens.css';

import { mountGlobalFileDrop, selectSingleDroppedFile } from '../components/global-drop.ts';
import {
  createInlineAlert,
  createPanelActionBar,
  createSegmentedControl,
} from '../components/image-workbench.ts';
import {
  createMarkdownDropzone,
  createMarkdownResultCard,
  type MarkdownDropzoneHandle,
} from '../components/markdown-workbench.ts';
import {
  mountOperationAnimation,
  type OperationAnimationHandle,
} from '../components/operation-animation.ts';
import { mountSiteFooter } from '../components/site-footer.ts';
import { mountThemeSwitch } from '../components/theme-switch.ts';
import { renderMarkdownPreview } from '../operations/markdown/markdown-engine.ts';
import { convertMarkdownToHtml } from '../operations/markdown/markdown-to-html.ts';
import type {
  MarkdownHtmlMode,
  MarkdownToHtmlInput,
  MarkdownToHtmlResult,
} from '../operations/markdown/markdown-types.ts';
import {
  computeTextStats,
  readTextFileSafely,
} from '../operations/markdown/markdown-utils.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';
import { formatCount } from '../utils/pluralize.ts';

type HtmlWorkbenchTab = 'markdown' | 'preview' | 'html';

const MODE_OPTIONS: ReadonlyArray<{ value: MarkdownHtmlMode; label: string }> = [
  { value: 'standalone', label: 'Full page' },
  { value: 'fragment', label: 'Fragment' },
];

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-markdown-to-html-app]');
if (appRoot) {
  mountMarkdownToHtmlApp(appRoot);
}

function mountMarkdownToHtmlApp(root: HTMLElement): void {
  const controller = new OperationController<MarkdownToHtmlInput, MarkdownToHtmlResult>();

  let loadToken = 0;
  let previewToken = 0;
  let sourceName: string | undefined;
  let markdownText = '';
  let activeTab: HtmlWorkbenchTab = 'preview';
  let outputMode: MarkdownHtmlMode = 'standalone';
  let includeStyles = true;
  let customTitle = '';
  let latestResult: MarkdownToHtmlResult | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: MarkdownDropzoneHandle | null = null;

  const cleanupWorkbench = (): void => {
    if (animHandle) {
      animHandle.dispose();
      animHandle = null;
    }
  };

  const renderEmptyState = (errorMessage?: string): void => {
    cleanupWorkbench();
    sourceName = undefined;
    markdownText = '';
    customTitle = '';
    latestResult = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createMarkdownDropzone({
      heading: 'Drop a Markdown file here',
      ctaLabel: 'Choose a .md file',
      formatsText: 'Markdown (.md, .markdown) up to 5 MB',
      accept: '.md,.markdown,text/markdown,text/x-markdown',
      pasteButtonLabel: 'Paste or type Markdown',
      errorMessage,
      onFile(file) {
        void acceptMarkdownFile(file);
      },
      onPasteMode() {
        sourceName = 'document.md';
        markdownText = '# Hello\n\nWrite Markdown here, then choose **Convert to HTML**.';
        activeTab = 'markdown';
        latestResult = null;
        controller.reset();
        renderWorkbench(true);
      },
    });
    dropzoneHandle = dropzone;
    root.appendChild(dropzone.element);
  };

  const acceptMarkdownFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const token = ++loadToken;
    try {
      const content = await readTextFileSafely(file, 'Markdown');
      if (token !== loadToken) return;
      cleanupWorkbench();
      sourceName = file.name;
      markdownText = content;
      activeTab = 'preview';
      latestResult = null;
      controller.reset();
      renderWorkbench(false);
    } catch (error: unknown) {
      if (token !== loadToken) return;
      const msg =
        error instanceof Error && error.message
          ? error.message
          : "This file couldn't be read. It may be damaged or not really a Markdown file. Try exporting it again.";
      renderEmptyState(msg);
    }
  };

  const renderWorkbench = (focusTextarea: boolean): void => {
    dropzoneHandle = null;
    cleanupWorkbench();
    root.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';

    const leftCol = document.createElement('div');
    leftCol.className = 'flex min-w-0 flex-col gap-4';

    const mat = document.createElement('section');
    mat.className =
      'flex min-h-[60vh] flex-col rounded-[14px] border border-borderSubtle bg-recessed p-4 sm:p-5';

    const matHeader = document.createElement('div');
    matHeader.className = 'mb-3 flex flex-wrap items-center justify-between gap-3';

    const fileMeta = document.createElement('div');
    fileMeta.className = 'min-w-0';

    const fileLabel = document.createElement('p');
    fileLabel.className = 'm-0 truncate text-sm font-semibold text-ink';
    fileLabel.textContent = sourceName ?? 'document.md';
    fileLabel.title = sourceName ?? 'document.md';

    const statsLine = document.createElement('p');
    statsLine.className = 'm-0 font-mono text-[0.8125rem] tabular-nums text-muted';

    const updateStats = (): void => {
      const stats = computeTextStats(markdownText);
      statsLine.textContent = `${formatCount(stats.words, 'word')}, ${formatFileSize(stats.bytes)}`;
    };
    updateStats();

    fileMeta.append(fileLabel, statsLine);

    const viewSwitch = createSegmentedControl<HtmlWorkbenchTab>({
      legend: 'View mode',
      name: 'md-html-view',
      options: [
        { value: 'markdown', label: 'Markdown' },
        { value: 'preview', label: 'Preview' },
        { value: 'html', label: 'HTML' },
      ],
      value: activeTab,
      onChange(next) {
        activeTab = next;
        syncTabs();
      },
    });
    const legendEl = viewSwitch.element.querySelector('legend');
    if (legendEl) {
      legendEl.className = 'sr-only';
    }
    viewSwitch.element.className = 'w-64 shrink-0 border-0 p-0 m-0';

    matHeader.append(fileMeta, viewSwitch.element);

    const sourceArea = document.createElement('textarea');
    sourceArea.setAttribute('data-md-html-source', '');
    sourceArea.setAttribute('aria-label', 'Markdown source text');
    sourceArea.spellcheck = false;
    sourceArea.value = markdownText;
    sourceArea.placeholder = 'Write or paste Markdown here…';
    sourceArea.className =
      'min-h-[50vh] w-full flex-1 resize-y rounded-[10px] border border-borderStrong bg-surface p-4 font-mono text-[0.875rem] leading-[1.6] text-ink';

    const previewPane = document.createElement('div');
    previewPane.setAttribute('data-md-html-preview', '');
    previewPane.className =
      'md-prose min-h-[50vh] w-full flex-1 rounded-[10px] border border-borderSubtle bg-surface p-5 sm:p-6';

    const codePre = document.createElement('pre');
    codePre.className =
      'min-h-[50vh] w-full flex-1 overflow-x-auto rounded-[10px] border border-borderSubtle bg-surface p-4 font-mono text-[0.8125rem] leading-[1.6] text-ink';
    const codeEl = document.createElement('code');
    codeEl.setAttribute('data-md-html-output-code', '');
    codePre.appendChild(codeEl);

    const refreshPreviewAndCode = async (): Promise<void> => {
      const token = ++previewToken;
      if (activeTab === 'preview') {
        await renderMarkdownPreview(markdownText, previewPane);
      } else if (activeTab === 'html') {
        if (latestResult) {
          codeEl.textContent = latestResult.html;
        } else {
          const tempRes = await convertMarkdownToHtml(
            {
              markdown: markdownText,
              sourceName,
              options: {
                mode: outputMode,
                includeStyles,
                title: customTitle.trim() || undefined,
              },
            },
            {
              signal: new AbortController().signal,
              reportProgress() {},
            }
          );
          if (token !== previewToken) return;
          codeEl.textContent = tempRes.html;
        }
      }
    };

    const syncTabs = (): void => {
      sourceArea.hidden = activeTab !== 'markdown';
      previewPane.hidden = activeTab !== 'preview';
      codePre.hidden = activeTab !== 'html';
      if (activeTab !== 'markdown') {
        void refreshPreviewAndCode();
      }
    };

    mat.append(matHeader, sourceArea, previewPane, codePre);

    const stageHost = document.createElement('div');
    animHandle = mountOperationAnimation(stageHost, {
      controller,
      force2D: true,
      hideWhenIdle: true,
    });

    leftCol.append(mat, stageHost);

    const panel = document.createElement('aside');
    panel.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5';

    const errorSlot = document.createElement('div');
    const settingsBody = document.createElement('div');
    settingsBody.className = 'flex flex-col gap-5';

    const resultSlot = document.createElement('div');
    resultSlot.setAttribute('data-md-html-result', '');
    resultSlot.className = 'flex flex-col gap-3';
    resultSlot.hidden = true;

    const statusAnnouncement = document.createElement('p');
    statusAnnouncement.className = 'sr-only';
    statusAnnouncement.setAttribute('aria-live', 'polite');

    const refreshHtmlSettingPreview = (): void => {
      latestResult = null;
      if (activeTab === 'html') {
        void refreshPreviewAndCode();
      }
    };

    const modeControl = createSegmentedControl<MarkdownHtmlMode>({
      legend: 'Output format',
      name: 'md-html-mode',
      options: MODE_OPTIONS,
      value: outputMode,
      onChange(next) {
        outputMode = next;
        syncStandaloneControls();
        refreshHtmlSettingPreview();
      },
    });

    const standaloneGroup = document.createElement('div');
    standaloneGroup.className = 'flex flex-col gap-4';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'flex flex-col gap-1.5';
    const titleLabel = document.createElement('label');
    titleLabel.htmlFor = 'md-html-title';
    titleLabel.className = 'text-sm font-medium text-ink';
    titleLabel.textContent = 'Document title (optional)';
    const titleInput = document.createElement('input');
    titleInput.id = 'md-html-title';
    titleInput.type = 'text';
    titleInput.setAttribute('data-md-html-title-input', '');
    titleInput.placeholder = 'Detected from # heading or filename';
    titleInput.value = customTitle;
    titleInput.className =
      'h-10 rounded-[6px] border border-borderStrong bg-ground px-3 text-sm text-ink';
    titleInput.addEventListener('input', () => {
      customTitle = titleInput.value;
      refreshHtmlSettingPreview();
    });
    titleWrap.append(titleLabel, titleInput);

    const styleWrap = document.createElement('label');
    styleWrap.className =
      'flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink';
    const styleCheck = document.createElement('input');
    styleCheck.type = 'checkbox';
    styleCheck.setAttribute('data-md-html-styles', '');
    styleCheck.checked = includeStyles;
    styleCheck.className = 'h-4 w-4 accent-brand';
    styleCheck.addEventListener('change', () => {
      includeStyles = styleCheck.checked;
      refreshHtmlSettingPreview();
    });
    styleWrap.append(
      styleCheck,
      document.createTextNode('Include base readable CSS')
    );

    standaloneGroup.append(titleWrap, styleWrap);

    const syncStandaloneControls = (): void => {
      standaloneGroup.hidden = outputMode !== 'standalone';
    };
    syncStandaloneControls();

    const emptyHint = document.createElement('p');
    emptyHint.className = 'm-0 text-sm text-muted';
    emptyHint.textContent = 'Enter Markdown text before converting to HTML.';

    const actionBar = createPanelActionBar();
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-md-html-submit', '');
    submitBtn.className =
      'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';
    submitBtn.textContent = 'Convert to HTML';

    const syncSubmitAvailability = (): void => {
      const hasContent = markdownText.trim().length > 0;
      submitBtn.disabled = !hasContent;
      emptyHint.hidden = hasContent;
    };

    sourceArea.addEventListener('input', () => {
      markdownText = sourceArea.value;
      latestResult = null;
      updateStats();
      syncSubmitAvailability();
    });

    submitBtn.addEventListener('click', () => {
      if (!markdownText.trim()) return;
      errorSlot.textContent = '';
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.textContent = 'Converting…';

      void controller
        .run(
          {
            markdown: markdownText,
            sourceName,
            options: {
              mode: outputMode,
              includeStyles,
              title: customTitle.trim() || undefined,
            },
          },
          convertMarkdownToHtml
        )
        .then((res) => {
          submitBtn.removeAttribute('aria-busy');
          submitBtn.textContent = 'Convert to HTML';
          syncSubmitAvailability();

          const snap = controller.getSnapshot();
          if (snap.state === 'error' && snap.error) {
            errorSlot.appendChild(createInlineAlert(snap.error, 'error'));
            return;
          }
          if (!res) return;

          latestResult = res;
          codeEl.textContent = res.html;
          const outputFile = new File([res.blob], res.filename, {
            type: 'text/html',
          });

          resultSlot.textContent = '';
          resultSlot.appendChild(
            createMarkdownResultCard({
              title: 'Converted to HTML',
              summaryText: `${formatCount(res.wordCount, 'word')}, sanitized HTML`,
              sizeComparison: `${formatFileSize(res.inputBytes)} → ${formatFileSize(res.outputBytes)}`,
              downloadLabel: 'Download HTML',
              outputFile,
              currentToolId: 'markdown-to-html',
              handoffToolIds: ['html-to-markdown'],
              copyConfig: {
                label: 'Copy HTML',
                text: res.html,
                toastMessage: 'Copied HTML to clipboard',
              },
              onDownload() {
                triggerBlobDownload(res.blob, res.filename);
              },
              onEditAgain() {
                latestResult = null;
                resultSlot.hidden = true;
                settingsBody.hidden = false;
                activeTab = 'markdown';
                viewSwitch.setValue('markdown');
                syncTabs();
                sourceArea.focus();
              },
              onStartOver() {
                renderEmptyState();
              },
            })
          );

          settingsBody.hidden = true;
          resultSlot.hidden = false;
          activeTab = 'html';
          viewSwitch.setValue('html');
          syncTabs();
          statusAnnouncement.textContent = `Converted ${res.filename}.`;
          resultSlot.querySelector<HTMLButtonElement>('[data-result-download]')?.focus();
        });
    });

    actionBar.append(emptyHint, submitBtn);
    settingsBody.append(modeControl.element, standaloneGroup, actionBar);
    panel.append(errorSlot, settingsBody, resultSlot, statusAnnouncement);
    grid.append(leftCol, panel);
    root.appendChild(grid);

    syncTabs();
    syncSubmitAvailability();
    if (focusTextarea) {
      sourceArea.focus();
    }
  };

  mountGlobalFileDrop({
    label: 'Drop a Markdown file to convert',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'Markdown to HTML', 'Markdown file');
      if (picked) {
        void acceptMarkdownFile(picked);
      }
    },
  });

  renderEmptyState();
  void consumeFileFromHandoff().then((handoffFile) => {
    if (handoffFile) {
      void acceptMarkdownFile(handoffFile);
    }
  });
}
