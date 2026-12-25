import type { Config as DomPurifyConfig, DOMPurify } from 'dompurify';
import type { Marked, Token, TokenizerAndRendererExtension } from 'marked';
import type TurndownService from 'turndown';
import {
  escapeHtml,
  isSafeExportImageUrl,
  isSafeLinkUrl,
  isSafePreviewImageUrl,
  preserveMarkdownTreeBlocks,
} from './markdown-utils.ts';

export type SanitizeMode = 'preview' | 'export';

export interface MarkdownParseOptions {
  math?: boolean;
}

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'blockquote',
  'pre',
  'code',
  'strong',
  'b',
  'em',
  'i',
  'del',
  's',
  'u',
  'mark',
  'sub',
  'sup',
  'ul',
  'ol',
  'li',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'input',
  'span',
  'div',
  'dl',
  'dt',
  'dd',
];

const FORBID_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'button',
  'select',
  'textarea',
  'svg',
  'math',
  'meta',
  'link',
  'base',
  'template',
  'noscript',
  'audio',
  'video',
  'source',
  'canvas',
  'applet',
];

const ALLOWED_ATTR = [
  'href',
  'title',
  'alt',
  'src',
  'width',
  'height',
  'colspan',
  'rowspan',
  'align',
  'type',
  'checked',
  'disabled',
  'start',
  'class',
];

const FORBID_ATTR = ['style', 'srcdoc', 'formaction', 'xlink:href'];

let markedInstancePromise: Promise<Marked> | null = null;
let markedWithMathPromise: Promise<Marked> | null = null;
let domPurifyPromise: Promise<DOMPurify> | null = null;
let turndownCtorPromise: Promise<typeof TurndownService> | null = null;

function isBackslashEscaped(src: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && src[i] === '\\'; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

const MATH_BLOCK_RE =
  /^\$\$(?:[ \t]*\n((?:(?!\n[ \t]*\n)[\s\S])+?)\n[ \t]*|[ \t]*((?:\\.|[^$\n])+?)[ \t]*)\$\$[ \t]*(?:\n|$)/;
const MATH_INLINE_RE = /^\$(?!\$)(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?![0-9])/;
const CURRENCY_LIKE_RE =
  /^\d+(?:\.\d+)?\s+(?:and|or|to|for|per|off|each|tax|total|fee|plus|minus|is|was|are|bill|bills|note|notes|coin|coins|dollar|dollars|buck|bucks|cent|cents|usd|eur|gbp)\b/i;
const SHELL_OR_RANGE_RE = /^(?:\d+(?:\.\d+)?|\{[A-Za-z_][\w]*\}|[A-Z_][A-Z0-9_]*)\s*[-–—/]$/;

const mathBlockExtension: TokenizerAndRendererExtension = {
  name: 'mathBlock',
  level: 'block',
  start(src: string): number {
    return src.indexOf('$$');
  },
  tokenizer(src: string) {
    const match = MATH_BLOCK_RE.exec(src);
    if (!match) return undefined;
    const tex = (match[1] ?? match[2] ?? '').trim();
    if (!tex) return undefined;
    return {
      type: 'mathBlock',
      raw: match[0],
      text: tex,
    };
  },
  renderer(token) {
    const tex = typeof token.text === 'string' ? token.text : '';
    return `<pre><code class="language-math">${escapeHtml(tex)}</code></pre>\n`;
  },
};

const mathInlineExtension: TokenizerAndRendererExtension = {
  name: 'mathInline',
  level: 'inline',
  start(src: string): number {
    let idx = src.indexOf('$');
    while (idx !== -1) {
      if (
        !isBackslashEscaped(src, idx) &&
        src[idx + 1] !== '$' &&
        src[idx + 1] !== undefined &&
        !/\s/.test(src[idx + 1] ?? '')
      ) {
        return idx;
      }
      idx = src.indexOf('$', idx + 1);
    }
    return -1;
  },
  tokenizer(src: string) {
    const match = MATH_INLINE_RE.exec(src);
    if (!match?.[1]) return undefined;
    const tex = match[1].trim();
    if (!tex || CURRENCY_LIKE_RE.test(tex) || SHELL_OR_RANGE_RE.test(tex)) return undefined;
    return {
      type: 'mathInline',
      raw: match[0],
      text: tex,
    };
  },
  renderer(token) {
    const tex = typeof token.text === 'string' ? token.text : '';
    return `<code class="language-math">${escapeHtml(tex)}</code>`;
  },
};

export async function getMarked(options?: MarkdownParseOptions): Promise<Marked> {
  if (options?.math) {
    if (!markedWithMathPromise) {
      markedWithMathPromise = import('marked').then(({ Marked: MarkedCtor }) => {
        const instance = new MarkedCtor({
          gfm: true,
          breaks: false,
        });
        instance.use({ extensions: [mathBlockExtension, mathInlineExtension] });
        return instance;
      });
    }
    return markedWithMathPromise;
  }
  if (!markedInstancePromise) {
    markedInstancePromise = import('marked').then(
      ({ Marked: MarkedCtor }) =>
        new MarkedCtor({
          gfm: true,
          breaks: false,
        })
    );
  }
  return markedInstancePromise;
}

export async function lexMarkdownTokens(
  markdown: string,
  options?: MarkdownParseOptions
): Promise<Token[]> {
  const marked = await getMarked(options);
  return marked.lexer(preserveMarkdownTreeBlocks(markdown, { preserveMath: Boolean(options?.math) }));
}

export async function parseMarkdownRawHtml(
  markdown: string,
  options?: MarkdownParseOptions
): Promise<string> {
  const marked = await getMarked(options);
  return marked.parse(
    preserveMarkdownTreeBlocks(markdown, { preserveMath: Boolean(options?.math) }),
    { async: false }
  );
}

async function getDomPurify(): Promise<DOMPurify> {
  if (!domPurifyPromise) {
    domPurifyPromise = import('dompurify').then((mod) => mod.default);
  }
  return domPurifyPromise;
}

export async function getTurndownConstructor(): Promise<typeof TurndownService> {
  if (!turndownCtorPromise) {
    turndownCtorPromise = import('turndown').then((mod) => mod.default);
  }
  return turndownCtorPromise;
}

function baseSanitizeConfig(): DomPurifyConfig {
  return {
    ALLOWED_TAGS,
    FORBID_TAGS,
    ALLOWED_ATTR,
    FORBID_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: true,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    WHOLE_DOCUMENT: false,
  };
}

function sanitizeElementClass(el: Element): void {
  const rawClass = el.getAttribute('class');
  if (!rawClass) return;

  const tag = el.tagName.toLowerCase();
  if (tag === 'code') {
    const langTokens = rawClass
      .split(/\s+/)
      .filter((token) => /^language-[a-z0-9_-]{1,32}$/i.test(token));
    if (langTokens.length > 0) {
      el.setAttribute('class', langTokens.join(' '));
      return;
    }
  } else if (tag === 'li') {
    if (rawClass.split(/\s+/).includes('task-list-item')) {
      el.setAttribute('class', 'task-list-item');
      return;
    }
  }

  el.removeAttribute('class');
}

function createBlockedImageNotice(doc: Document, alt: string): HTMLSpanElement {
  const notice = doc.createElement('span');
  notice.className = 'md-blocked-img';
  const cleanAlt = alt.trim();
  notice.textContent = cleanAlt
    ? `External image hidden for privacy: ${cleanAlt}`
    : 'External image hidden for privacy';
  return notice;
}

function hardenElementAttributes(el: Element, mode: SanitizeMode): void {
  sanitizeElementClass(el);

  const tag = el.tagName.toLowerCase();
  if (tag === 'a') {
    const href = el.getAttribute('href');
    if (href === null || !isSafeLinkUrl(href)) {
      el.removeAttribute('href');
      el.removeAttribute('target');
      el.removeAttribute('rel');
    } else if (/^https?:/i.test(href.trim())) {
      el.setAttribute('rel', 'noopener noreferrer');
      el.setAttribute('target', '_blank');
    } else {
      el.removeAttribute('target');
      el.removeAttribute('rel');
    }
    return;
  }

  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (type !== 'checkbox') {
      el.remove();
      return;
    }
    const isChecked = el.hasAttribute('checked');
    for (const attrName of el.getAttributeNames()) {
      el.removeAttribute(attrName);
    }
    el.setAttribute('type', 'checkbox');
    el.setAttribute('disabled', '');
    if (isChecked) {
      el.setAttribute('checked', '');
    }
    return;
  }

  if (tag === 'img') {
    const src = el.getAttribute('src') ?? '';
    const alt = el.getAttribute('alt') ?? '';
    if (mode === 'preview') {
      if (!isSafePreviewImageUrl(src)) {
        const doc = el.ownerDocument ?? document;
        el.replaceWith(createBlockedImageNotice(doc, alt));
      }
      return;
    }

    if (!isSafeExportImageUrl(src)) {
      el.removeAttribute('src');
    }
  }
}

export function hardenSanitizedFragment(
  fragment: DocumentFragment,
  mode: SanitizeMode
): DocumentFragment {
  const elements = Array.from(fragment.querySelectorAll('*'));
  for (const el of elements) {
    if (!el.isConnected && el.parentNode === null) continue;
    hardenElementAttributes(el, mode);
  }
  return fragment;
}

export async function sanitizeHtmlToFragment(
  dirtyHtml: string,
  mode: SanitizeMode
): Promise<DocumentFragment> {
  const purify = await getDomPurify();
  const fragment = purify.sanitize(dirtyHtml, {
    ...baseSanitizeConfig(),
    RETURN_DOM_FRAGMENT: true,
  });
  if (!fragment) {
    return document.createDocumentFragment();
  }
  return hardenSanitizedFragment(fragment, mode);
}

export async function sanitizeHtmlToString(
  dirtyHtml: string,
  mode: SanitizeMode
): Promise<string> {
  const purify = await getDomPurify();
  purify.removeAllHooks();
  purify.addHook('afterSanitizeElements', (currentNode) => {
    if (currentNode instanceof Element) {
      hardenElementAttributes(currentNode, mode);
    }
  });

  try {
    return purify.sanitize(dirtyHtml, baseSanitizeConfig());
  } finally {
    purify.removeAllHooks();
  }
}

export async function parseMarkdownToSanitizedFragment(
  markdown: string,
  mode: SanitizeMode = 'preview',
  options?: MarkdownParseOptions
): Promise<DocumentFragment> {
  const rawHtml = await parseMarkdownRawHtml(markdown, options);
  return sanitizeHtmlToFragment(rawHtml, mode);
}

export async function parseMarkdownToSanitizedHtml(
  markdown: string,
  mode: SanitizeMode = 'export'
): Promise<string> {
  const rawHtml = await parseMarkdownRawHtml(markdown);
  return sanitizeHtmlToString(rawHtml, mode);
}

export async function renderMarkdownPreview(
  markdown: string,
  container: HTMLElement
): Promise<void> {
  const fragment = await parseMarkdownToSanitizedFragment(markdown, 'preview');
  container.replaceChildren(fragment);
}
