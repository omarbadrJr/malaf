import type { Config as DomPurifyConfig, DOMPurify } from 'dompurify';
import type { Marked, Token } from 'marked';
import type TurndownService from 'turndown';
import {
  isSafeExportImageUrl,
  isSafeLinkUrl,
  isSafePreviewImageUrl,
} from './markdown-utils.ts';

export type SanitizeMode = 'preview' | 'export';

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
let domPurifyPromise: Promise<DOMPurify> | null = null;
let turndownCtorPromise: Promise<typeof TurndownService> | null = null;

export async function getMarked(): Promise<Marked> {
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

export async function lexMarkdownTokens(markdown: string): Promise<Token[]> {
  const marked = await getMarked();
  return marked.lexer(markdown);
}

export async function parseMarkdownRawHtml(markdown: string): Promise<string> {
  const marked = await getMarked();
  return marked.parse(markdown, { async: false });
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
  mode: SanitizeMode = 'preview'
): Promise<DocumentFragment> {
  const rawHtml = await parseMarkdownRawHtml(markdown);
  return sanitizeHtmlToFragment(rawHtml, mode);
}

export async function parseMarkdownToSanitizedHtml(
  markdown: string,
  mode: SanitizeMode = 'export'
): Promise<string> {
  const rawHtml = await parseMarkdownRawHtml(markdown);
  return sanitizeHtmlToString(rawHtml, mode);
}

function isCurrentDocumentDark(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return false;
  }
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark') return true;
  if (attr === 'light') return false;
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
}

export async function renderMarkdownPreview(
  markdown: string,
  container: HTMLElement
): Promise<void> {
  const fragment = await parseMarkdownToSanitizedFragment(markdown, 'preview');
  container.replaceChildren(fragment);

  const mermaidCodeNodes = Array.from(
    container.querySelectorAll<HTMLElement>('pre > code.language-mermaid')
  );
  if (mermaidCodeNodes.length === 0) return;

  const { renderMermaidToPng } = await import('./mermaid-renderer.ts');
  const dark = isCurrentDocumentDark();

  for (const codeEl of mermaidCodeNodes) {
    if (!codeEl.isConnected) continue;
    const source = codeEl.textContent ?? '';
    const rendered = await renderMermaidToPng(source, dark);
    if (!rendered || !codeEl.isConnected) continue;

    const preEl = codeEl.parentElement;
    if (!preEl || preEl.tagName.toLowerCase() !== 'pre' || !preEl.isConnected) continue;

    const figure = document.createElement('figure');
    figure.className = 'md-mermaid-figure';

    const img = document.createElement('img');
    img.className = 'md-mermaid-img';
    img.src = rendered.dataUrl;
    img.alt = 'Mermaid diagram';
    img.width = Math.max(1, Math.round(rendered.width));
    img.height = Math.max(1, Math.round(rendered.height));

    figure.appendChild(img);
    preEl.replaceWith(figure);
  }
}
