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
import { convertHtmlToMarkdown } from '../operations/markdown/html-to-markdown.ts';
import { sanitizeHtmlToFragment } from '../operations/markdown/markdown-engine.ts';
import type {
  HtmlBulletMarker,
  HtmlCodeBlockStyle,
  HtmlHeadingStyle,
  HtmlToMarkdownInput,
  HtmlToMarkdownResult,
} from '../operations/markdown/markdown-types.ts';
import {
  computeTextStats,
  readTextFileSafely,
} from '../operations/markdown/markdown-utils.ts';
import { triggerBlobDownload } from '../operations/shared/download.ts';
import { OperationController } from '../operations/shared/operation-controller.ts';
import { consumeFileFromHandoff } from '../utils/file-handoff.ts';
import { formatFileSize } from '../utils/format-size.ts';

type HtmlToMdTab = 'split' | 'markdown' | 'preview';

const HEADING_OPTIONS: ReadonlyArray<{ value: HtmlHeadingStyle; label: string }> = [
  { value: 'atx', label: 'ATX (#)' },
  { value: 'setext', label: 'Setext' },
];

const BULLET_OPTIONS: ReadonlyArray<{ value: HtmlBulletMarker; label: string }> = [
  { value: '-', label: 'Hyphen (-)' },
  { value: '*', label: 'Asterisk (*)' },
  { value: '+', label: 'Plus (+)' },
];

const CODE_OPTIONS: ReadonlyArray<{ value: HtmlCodeBlockStyle; label: string }> = [
  { value: 'fenced', label: 'Fenced' },
  { value: 'indented', label: 'Indented' },
];

const themeSwitchEl = document.querySelector<HTMLElement>('[data-theme-switch]');
if (themeSwitchEl) {
  mountThemeSwitch(themeSwitchEl);
}
mountSiteFooter();

const appRoot = document.querySelector<HTMLElement>('[data-html-to-markdown-app]');
if (appRoot) {
  mountHtmlToMarkdownApp(appRoot);
}

function mountHtmlToMarkdownApp(root: HTMLElement): void {
  const controller = new OperationController<HtmlToMarkdownInput, HtmlToMarkdownResult>();

  let loadToken = 0;
  let previewToken = 0;
  let previewDebounceTimer: number | null = null;
  let previewAbort: AbortController | null = null;
  let sourceName: string | undefined;
  let htmlText = '';
  let activeTab: HtmlToMdTab = 'split';
  let headingStyle: HtmlHeadingStyle = 'atx';
  let bulletListMarker: HtmlBulletMarker = '-';
  let codeBlockStyle: HtmlCodeBlockStyle = 'fenced';
  let preserveLinks = true;
  let latestResult: HtmlToMarkdownResult | null = null;
  let animHandle: OperationAnimationHandle | null = null;
  let dropzoneHandle: MarkdownDropzoneHandle | null = null;

  const cleanupWorkbench = (): void => {
    if (previewDebounceTimer !== null) {
      window.clearTimeout(previewDebounceTimer);
      previewDebounceTimer = null;
    }
    if (previewAbort) {
      previewAbort.abort();
      previewAbort = null;
    }
    if (animHandle) {
      animHandle.dispose();
      animHandle = null;
    }
  };

  const renderEmptyState = (errorMessage?: string): void => {
    cleanupWorkbench();
    sourceName = undefined;
    htmlText = '';
    latestResult = null;
    controller.reset();
    root.textContent = '';

    const dropzone = createMarkdownDropzone({
      heading: 'Drop an HTML file here',
      ctaLabel: 'Choose an HTML file',
      formatsText: 'HTML (.html, .htm) up to 5 MB',
      accept: '.html,.htm,text/html',
      pasteButtonLabel: 'Paste or type HTML',
      errorMessage,
      onFile(file) {
        void acceptHtmlFile(file);
      },
      onPasteMode() {
        sourceName = 'page.html';
        htmlText = '<h1>Sample heading</h1>\n<p>Paste HTML here, then choose <strong>Convert to Markdown</strong>.</p>';
        activeTab = 'split';
        latestResult = null;
        controller.reset();
        renderWorkbench(true);
      },
    });
    dropzoneHandle = dropzone;
    root.appendChild(dropzone.element);
  };

  const acceptHtmlFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const token = ++loadToken;
    try {
      const content = await readTextFileSafely(file, 'HTML');
      if (token !== loadToken) return;
      cleanupWorkbench();
      sourceName = file.name;
      htmlText = content;
      activeTab = 'split';
      latestResult = null;
      controller.reset();
      renderWorkbench(false);
    } catch (error: unknown) {
      if (token !== loadToken) return;
      const msg =
        error instanceof Error && error.message
          ? error.message
          : "This file couldn't be read. It may be damaged or not really an HTML file. Try exporting it again.";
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
    mat.setAttribute('data-html-md-mat', '');
    mat.className =
      'flex min-h-[60vh] flex-col rounded-[14px] border border-borderSubtle bg-recessed p-4 sm:p-5';

    const matHeader = document.createElement('div');
    matHeader.className = 'mb-3 flex flex-wrap items-center justify-between gap-3';

    const fileMeta = document.createElement('div');
    fileMeta.className = 'min-w-0';

    const fileLabel = document.createElement('p');
    fileLabel.className = 'm-0 truncate text-sm font-semibold text-ink';
    fileLabel.textContent = sourceName ?? 'page.html';
    fileLabel.title = sourceName ?? 'page.html';

    const statsLine = document.createElement('p');
    statsLine.className = 'm-0 font-mono text-[0.8125rem] tabular-nums text-muted';

    const updateStats = (): void => {
      const stats = computeTextStats(htmlText);
      const nf = new Intl.NumberFormat('en-US');
      statsLine.textContent = `${nf.format(stats.lines)} lines, ${formatFileSize(stats.bytes)}`;
    };
    updateStats();

    fileMeta.append(fileLabel, statsLine);

    const viewSwitch = createSegmentedControl<HtmlToMdTab>({
      legend: 'View mode',
      name: 'html-md-view',
      options: [
        { value: 'split', label: 'Split' },
        { value: 'markdown', label: 'Markdown' },
        { value: 'preview', label: 'HTML preview' },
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
    viewSwitch.element.className = 'w-full max-w-[21rem] sm:w-[21rem] shrink-0 border-0 p-0 m-0';

    matHeader.append(fileMeta, viewSwitch.element);

    const panesWrap = document.createElement('div');
    panesWrap.className = 'grid flex-1 gap-3';

    const sourceWrap = document.createElement('div');
    sourceWrap.className = 'flex min-w-0 flex-col gap-1.5';
    const sourceHeading = document.createElement('span');
    sourceHeading.className = 'text-xs font-medium text-muted';
    sourceHeading.textContent = 'HTML input';

    const sourceArea = document.createElement('textarea');
    sourceArea.setAttribute('data-html-md-source', '');
    sourceArea.setAttribute('aria-label', 'HTML source text');
    sourceArea.spellcheck = false;
    sourceArea.value = htmlText;
    sourceArea.placeholder = 'Paste HTML markup here…';
    sourceArea.className =
      'min-h-[50vh] w-full flex-1 resize-y rounded-[10px] border border-borderStrong bg-surface p-4 font-mono text-[0.875rem] leading-[1.6] text-ink';
    sourceWrap.append(sourceHeading, sourceArea);

    const mdWrap = document.createElement('div');
    mdWrap.className = 'flex min-w-0 flex-col gap-1.5';
    const mdHeading = document.createElement('span');
    mdHeading.className = 'text-xs font-medium text-muted';
    mdHeading.textContent = 'Live Markdown output';

    const mdPre = document.createElement('pre');
    mdPre.className =
      'm-0 min-h-[50vh] w-full flex-1 overflow-x-auto whitespace-pre-wrap break-words rounded-[10px] border border-borderSubtle bg-surface p-4 font-mono text-[0.875rem] leading-[1.6] text-ink';
    const mdCode = document.createElement('code');
    mdCode.setAttribute('data-html-md-output-code', '');
    mdPre.appendChild(mdCode);
    mdWrap.append(mdHeading, mdPre);

    const previewPane = document.createElement('div');
    previewPane.setAttribute('data-html-md-preview', '');
    previewPane.className =
      'md-prose min-h-[50vh] w-full flex-1 rounded-[10px] border border-borderSubtle bg-surface p-5 sm:p-6';

    panesWrap.append(sourceWrap, mdWrap, previewPane);

    const statusAnnouncement = document.createElement('p');
    statusAnnouncement.className = 'sr-only';
    statusAnnouncement.setAttribute('aria-live', 'polite');

    const refreshTabContent = async (announce = false): Promise<void> => {
      const token = ++previewToken;
      if (previewAbort) {
        previewAbort.abort();
      }
      const ac = new AbortController();
      previewAbort = ac;

      if (activeTab === 'preview') {
        const frag = await sanitizeHtmlToFragment(htmlText, 'preview');
        if (token !== previewToken || ac.signal.aborted) return;
        previewPane.replaceChildren(frag);
      }

      if (activeTab === 'split' || activeTab === 'markdown') {
        if (latestResult) {
          mdCode.textContent = latestResult.markdown;
          return;
        }
        const tempRes = await convertHtmlToMarkdown(
          {
            html: htmlText,
            sourceName,
            options: {
              headingStyle,
              bulletListMarker,
              codeBlockStyle,
              preserveLinks,
            },
          },
          {
            signal: ac.signal,
            reportProgress() {},
          }
        );
        if (token !== previewToken || ac.signal.aborted) return;
        mdCode.textContent = tempRes.markdown;
        if (announce) {
          statusAnnouncement.textContent = 'Markdown preview updated.';
        }
      }
    };

    const scheduleMarkdownPreview = (delayMs = 0, announce = true): void => {
      if (previewDebounceTimer !== null) {
        window.clearTimeout(previewDebounceTimer);
        previewDebounceTimer = null;
      }
      if (delayMs <= 0) {
        void refreshTabContent(announce);
        return;
      }
      previewDebounceTimer = window.setTimeout(() => {
        previewDebounceTimer = null;
        void refreshTabContent(announce);
      }, delayMs);
    };

    const syncTabs = (announce = false): void => {
      syncLayoutMode();
      if (activeTab === 'split') {
        panesWrap.className = resultSlot.hidden
          ? 'grid flex-1 gap-3 lg:grid-cols-2'
          : 'grid flex-1 gap-3 xl:grid-cols-2';
        sourceWrap.hidden = false;
        mdWrap.hidden = false;
        previewPane.hidden = true;
      } else if (activeTab === 'markdown') {
        panesWrap.className = 'grid flex-1 grid-cols-1 gap-3';
        sourceWrap.hidden = true;
        mdWrap.hidden = false;
        previewPane.hidden = true;
      } else {
        panesWrap.className = 'grid flex-1 grid-cols-1 gap-3';
        sourceWrap.hidden = true;
        mdWrap.hidden = true;
        previewPane.hidden = false;
      }
      void refreshTabContent(announce);
    };

    mat.append(matHeader, panesWrap);

    const stageHost = document.createElement('div');
    animHandle = mountOperationAnimation(stageHost, {
      controller,
      force2D: true,
      hideWhenIdle: true,
    });

    leftCol.append(mat, stageHost);

    const panel = document.createElement('aside');
    panel.setAttribute('data-html-md-panel', '');
    panel.className =
      'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5';

    const errorSlot = document.createElement('div');
    const settingsBody = document.createElement('div');
    settingsBody.className = 'flex flex-col gap-5';
    const controlsGrid = document.createElement('div');
    controlsGrid.className = 'flex flex-col gap-5';
    const linksActionGroup = document.createElement('div');
    linksActionGroup.className = 'flex flex-col gap-5';

    const resultSlot = document.createElement('div');
    resultSlot.setAttribute('data-html-md-result', '');
    resultSlot.className = 'flex flex-col gap-3';
    resultSlot.hidden = true;

    const handleFormattingSettingChange = (): void => {
      latestResult = null;
      if (activeTab === 'preview') {
        activeTab = 'split';
        viewSwitch.setValue('split');
        syncTabs(true);
        return;
      }
      scheduleMarkdownPreview(0, true);
    };

    const headingControl = createSegmentedControl<HtmlHeadingStyle>({
      legend: 'Heading style',
      name: 'html-md-heading',
      options: HEADING_OPTIONS,
      value: headingStyle,
      onChange(next) {
        headingStyle = next;
        handleFormattingSettingChange();
      },
    });

    const bulletControl = createSegmentedControl<HtmlBulletMarker>({
      legend: 'Bullet marker',
      name: 'html-md-bullet',
      options: BULLET_OPTIONS,
      value: bulletListMarker,
      onChange(next) {
        bulletListMarker = next;
        handleFormattingSettingChange();
      },
    });

    const codeControl = createSegmentedControl<HtmlCodeBlockStyle>({
      legend: 'Code blocks',
      name: 'html-md-code',
      options: CODE_OPTIONS,
      value: codeBlockStyle,
      onChange(next) {
        codeBlockStyle = next;
        handleFormattingSettingChange();
      },
    });

    const linksWrap = document.createElement('label');
    linksWrap.className =
      'flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink';
    const linksCheck = document.createElement('input');
    linksCheck.type = 'checkbox';
    linksCheck.setAttribute('data-html-md-preserve-links', '');
    linksCheck.checked = preserveLinks;
    linksCheck.className = 'h-4 w-4 accent-brand';
    linksCheck.addEventListener('change', () => {
      preserveLinks = linksCheck.checked;
      handleFormattingSettingChange();
    });
    linksWrap.append(
      linksCheck,
      document.createTextNode('Keep safe hyperlinks')
    );

    const emptyHint = document.createElement('p');
    emptyHint.className = 'm-0 text-sm text-muted';
    emptyHint.textContent = 'Enter HTML markup before converting to Markdown.';

    const actionBar = createPanelActionBar();
    const sidebarActionBarClass = actionBar.className;
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-html-md-submit', '');
    submitBtn.className =
      'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';
    submitBtn.textContent = 'Convert to Markdown';

    const syncLayoutMode = (): void => {
      const isSplitTopBar = activeTab === 'split' && resultSlot.hidden;
      const activeEl =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const shouldRestorePanelFocus = Boolean(activeEl && panel.contains(activeEl));

      if (isSplitTopBar) {
        grid.className = 'grid grid-cols-1 items-start gap-4';
        if (panel.nextElementSibling !== leftCol) {
          grid.insertBefore(panel, leftCol);
        }
        panel.setAttribute('data-html-md-panel-position', 'top');
        panel.className =
          'flex flex-col gap-3 rounded-[10px] border border-borderSubtle bg-surface p-4 sm:px-5';
        settingsBody.className = 'flex flex-col gap-3';
        controlsGrid.className =
          'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)_minmax(0,1fr)_auto] xl:items-end';
        linksActionGroup.className =
          'flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center sm:justify-between sm:border-t sm:border-borderSubtle sm:pt-3 lg:col-span-3 xl:col-span-1 xl:justify-end xl:gap-4 xl:border-t-0 xl:pt-0';
        linksWrap.className =
          'flex min-h-[40px] cursor-pointer items-center gap-2.5 text-sm font-medium text-ink sm:whitespace-nowrap';
        actionBar.className = 'flex flex-col gap-1.5 sm:items-end';
        submitBtn.className =
          'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-5 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:whitespace-nowrap';
        emptyHint.className = 'm-0 text-sm text-muted xl:text-right';
        if (emptyHint.parentElement !== settingsBody) {
          settingsBody.appendChild(emptyHint);
        }
      } else {
        grid.className = 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]';
        if (leftCol.nextElementSibling !== panel) {
          grid.appendChild(panel);
        }
        panel.setAttribute('data-html-md-panel-position', 'side');
        panel.className =
          'flex flex-col gap-5 rounded-[10px] border border-borderSubtle bg-surface p-5';
        settingsBody.className = 'flex flex-col gap-5';
        controlsGrid.className = 'flex flex-col gap-5';
        linksActionGroup.className = 'flex flex-col gap-5';
        linksWrap.className =
          'flex min-h-[40px] cursor-pointer items-center gap-2.5 text-sm font-medium text-ink';
        actionBar.className = sidebarActionBarClass;
        submitBtn.className =
          'h-10 w-full cursor-pointer rounded-[10px] bg-brand px-4 text-sm font-semibold text-brandInk transition-colors hover:bg-brandHover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50';
        emptyHint.className = 'm-0 text-sm text-muted';
        if (emptyHint.parentElement !== actionBar) {
          actionBar.insertBefore(emptyHint, submitBtn);
        }
      }

      if (shouldRestorePanelFocus && activeEl && document.activeElement !== activeEl) {
        activeEl.focus({ preventScroll: true });
      }
    };

    const syncSubmitAvailability = (): void => {
      const hasContent = htmlText.trim().length > 0;
      submitBtn.disabled = !hasContent;
      emptyHint.hidden = hasContent;
    };

    sourceArea.addEventListener('input', () => {
      htmlText = sourceArea.value;
      latestResult = null;
      updateStats();
      syncSubmitAvailability();
      scheduleMarkdownPreview(80, false);
    });

    submitBtn.addEventListener('click', () => {
      if (!htmlText.trim()) return;
      errorSlot.textContent = '';
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.textContent = 'Converting…';

      void controller
        .run(
          {
            html: htmlText,
            sourceName,
            options: {
              headingStyle,
              bulletListMarker,
              codeBlockStyle,
              preserveLinks,
            },
          },
          convertHtmlToMarkdown
        )
        .then((res) => {
          submitBtn.removeAttribute('aria-busy');
          submitBtn.textContent = 'Convert to Markdown';
          syncSubmitAvailability();

          const snap = controller.getSnapshot();
          if (snap.state === 'error' && snap.error) {
            errorSlot.appendChild(createInlineAlert(snap.error, 'error'));
            return;
          }
          if (!res) return;

          latestResult = res;
          mdCode.textContent = res.markdown;
          const outputFile = new File([res.blob], res.filename, {
            type: 'text/markdown',
          });
          const nf = new Intl.NumberFormat('en-US');

          resultSlot.textContent = '';
          resultSlot.appendChild(
            createMarkdownResultCard({
              title: 'Converted to Markdown',
              summaryText: `${nf.format(res.lineCount)} ${res.lineCount === 1 ? 'line' : 'lines'}`,
              sizeComparison: `${formatFileSize(res.inputBytes)} → ${formatFileSize(res.outputBytes)}`,
              downloadLabel: 'Download .md',
              outputFile,
              currentToolId: 'html-to-markdown',
              handoffToolIds: [
                'markdown-editor',
                'markdown-to-pdf',
                'markdown-to-html',
              ],
              copyConfig: {
                label: 'Copy Markdown',
                text: res.markdown,
                toastMessage: 'Copied Markdown to clipboard',
              },
              onDownload() {
                triggerBlobDownload(res.blob, res.filename);
              },
              onEditAgain() {
                latestResult = null;
                resultSlot.hidden = true;
                settingsBody.hidden = false;
                activeTab = 'split';
                viewSwitch.setValue('split');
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
          activeTab = 'markdown';
          viewSwitch.setValue('markdown');
          syncTabs();
          statusAnnouncement.textContent = `Converted ${res.filename}.`;
          resultSlot.querySelector<HTMLButtonElement>('[data-result-download]')?.focus();
        });
    });

    actionBar.append(emptyHint, submitBtn);
    linksActionGroup.append(linksWrap, actionBar);
    controlsGrid.append(
      headingControl.element,
      bulletControl.element,
      codeControl.element,
      linksActionGroup
    );
    settingsBody.append(controlsGrid);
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
    label: 'Drop an HTML file to convert',
    onDragChange(active) {
      dropzoneHandle?.setDragActive(active);
    },
    onDropFiles(files) {
      const picked = selectSingleDroppedFile(files, 'HTML to Markdown', 'HTML file');
      if (picked) {
        void acceptHtmlFile(picked);
      }
    },
  });

  renderEmptyState();
  void consumeFileFromHandoff().then((handoffFile) => {
    if (handoffFile) {
      void acceptHtmlFile(handoffFile);
    }
  });
}
