import type TurndownService from 'turndown';
import { assertNotAborted } from '../image/shared.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import {
  getTurndownConstructor,
  sanitizeHtmlToFragment,
} from './markdown-engine.ts';
import type {
  HtmlToMarkdownInput,
  HtmlToMarkdownOptions,
  HtmlToMarkdownResult,
} from './markdown-types.ts';
import {
  buildMarkdownOutputFilename,
  computeTextStats,
} from './markdown-utils.ts';

function normalizeCellText(raw: string): string {
  return raw
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');
}

function addMarkdownExtensionRules(
  service: TurndownService,
  options: HtmlToMarkdownOptions
): void {
  service.addRule('strikethrough', {
    filter: ['del', 's'],
    replacement(content: string): string {
      const inner = content.trim();
      return inner ? `~~${inner}~~` : '';
    },
  });

  service.addRule('taskListCheckbox', {
    filter(node: HTMLElement): boolean {
      return (
        node.nodeName === 'INPUT' &&
        (node.getAttribute('type') ?? '').toLowerCase() === 'checkbox'
      );
    },
    replacement(_content: string, node: HTMLElement): string {
      const checked =
        node.hasAttribute('checked') ||
        (typeof HTMLInputElement !== 'undefined' &&
          node instanceof HTMLInputElement &&
          node.checked);
      return checked ? '[x] ' : '[ ] ';
    },
  });

  if (options.codeBlockStyle === 'fenced') {
    service.addRule('fencedLanguageCodeBlock', {
      filter(node: HTMLElement): boolean {
        return (
          node.nodeName === 'PRE' &&
          node.firstElementChild?.nodeName === 'CODE'
        );
      },
      replacement(_content: string, node: HTMLElement): string {
        const codeEl = node.firstElementChild;
        if (!codeEl) return '';
        const className = codeEl.getAttribute('class') ?? '';
        const langMatch = className.match(/\blanguage-([a-z0-9_-]+)/i);
        const lang = langMatch?.[1] ?? '';
        const rawCode = (codeEl.textContent ?? '').replace(/\n+$/g, '');
        const fence = rawCode.includes('```') ? '~~~~' : '```';
        return `\n\n${fence}${lang}\n${rawCode}\n${fence}\n\n`;
      },
    });
  }

  service.addRule('gfmTable', {
    filter(node: HTMLElement): boolean {
      return node.nodeName === 'TABLE';
    },
    replacement(_content: string, node: HTMLElement): string {
      const rowEls = Array.from(node.querySelectorAll('tr'));
      if (rowEls.length === 0) return '';

      const matrix: string[][] = [];
      for (const tr of rowEls) {
        const cells = Array.from(tr.children).filter(
          (child) => child.nodeName === 'TH' || child.nodeName === 'TD'
        );
        if (cells.length === 0) continue;
        matrix.push(cells.map((cell) => normalizeCellText(cell.textContent ?? '')));
      }

      if (matrix.length === 0) return '';
      const colCount = Math.max(...matrix.map((row) => row.length), 1);
      const padRow = (row: string[]): string[] => {
        const copy = row.slice(0, colCount);
        while (copy.length < colCount) copy.push('');
        return copy;
      };

      const headerRow = padRow(matrix[0] ?? []);
      const separatorRow = Array.from({ length: colCount }, () => '---');
      const lines = [
        `| ${headerRow.join(' | ')} |`,
        `| ${separatorRow.join(' | ')} |`,
      ];

      for (let i = 1; i < matrix.length; i += 1) {
        const bodyRow = padRow(matrix[i] ?? []);
        lines.push(`| ${bodyRow.join(' | ')} |`);
      }

      return `\n\n${lines.join('\n')}\n\n`;
    },
  });

  if (!options.preserveLinks) {
    service.addRule('stripLinksKeepText', {
      filter: 'a',
      replacement(content: string): string {
        return content;
      },
    });
  }
}

export async function convertSanitizedHtmlToMarkdown(
  sanitizedInput: string | DocumentFragment,
  input: HtmlToMarkdownInput,
  ctx: OperationContext
): Promise<HtmlToMarkdownResult> {
  assertNotAborted(ctx.signal);

  const inputBytes = new TextEncoder().encode(input.html).length;
  ctx.reportProgress({
    ratio: 0.65,
    label: 'Converting to Markdown…',
  });

  const TurndownCtor = await getTurndownConstructor();
  const service = new TurndownCtor({
    headingStyle: input.options.headingStyle,
    bulletListMarker: input.options.bulletListMarker,
    codeBlockStyle: input.options.codeBlockStyle,
    emDelimiter: '*',
    strongDelimiter: '**',
    hr: '---',
  });

  addMarkdownExtensionRules(service, input.options);

  const rawMarkdown = service.turndown(sanitizedInput).trim();
  const markdown = rawMarkdown ? `${rawMarkdown}\n` : '';
  const stats = computeTextStats(markdown);

  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const filename = buildMarkdownOutputFilename(
    input.sourceName,
    'converted',
    'md'
  );

  ctx.reportProgress({
    ratio: 1,
    label: 'Ready',
  });

  return {
    blob,
    filename,
    markdown,
    inputBytes,
    outputBytes: blob.size,
    lineCount: stats.lines,
  };
}

export async function convertHtmlToMarkdown(
  input: HtmlToMarkdownInput,
  ctx: OperationContext
): Promise<HtmlToMarkdownResult> {
  assertNotAborted(ctx.signal);

  ctx.reportProgress({
    ratio: 0.2,
    label: 'Sanitizing HTML input…',
  });

  // Always sanitize untrusted HTML into a detached DOM fragment before converting.
  const sanitizedFragment = await sanitizeHtmlToFragment(input.html, 'export');
  return convertSanitizedHtmlToMarkdown(sanitizedFragment, input, ctx);
}
