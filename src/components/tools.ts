import {
  createCompressIcon,
  createConvertIcon,
  createCropIcon,
  createHtmlToMarkdownIcon,
  createImagesToPdfIcon,
  createMarkdownEditorIcon,
  createMarkdownToHtmlIcon,
  createMarkdownToPdfIcon,
  createMergeIcon,
  createPdfToImagesIcon,
  createPdfToMarkdownIcon,
  createReorderIcon,
  createResizeIcon,
  createSplitIcon,
} from './icons.ts';

export type ToolCategory = 'image' | 'pdf' | 'markdown';
export type DroppedFileKind = 'image' | 'pdf' | 'markdown' | 'html';

export interface ToolDefinition {
  id: string;
  name: string;
  category: ToolCategory;
  description: string;
  formats: string;
  href: string | null;
  keywords?: readonly string[];
  icon: () => SVGSVGElement;
}

export function getToolSearchTokens(query: string): string[] {
  return query
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function getToolSearchHaystack(tool: ToolDefinition): string {
  return [tool.name, tool.description, tool.formats, tool.category, ...(tool.keywords ?? [])]
    .join(' ')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
}

export const TOOLS: readonly ToolDefinition[] = [
  {
    id: 'crop-image',
    name: 'Crop Image',
    category: 'image',
    description: 'Trim to preset aspect ratios, rotate 90°, or flip your image.',
    formats: 'JPG, PNG, WebP',
    href: '/crop-image',
    keywords: ['trim', 'aspect ratio', 'rotate', 'flip', 'photo'],
    icon: () => createCropIcon({ size: 24 }),
  },
  {
    id: 'resize-image',
    name: 'Resize Image',
    category: 'image',
    description: 'Scale by pixels or percentage while keeping aspect ratio.',
    formats: 'JPG, PNG, WebP',
    href: '/resize-image',
    keywords: ['scale', 'dimensions', 'pixels', 'percentage', 'aspect ratio'],
    icon: () => createResizeIcon({ size: 24 }),
  },
  {
    id: 'convert-image',
    name: 'Convert Image',
    category: 'image',
    description: 'Switch between JPEG, PNG, and WebP locally on your device.',
    formats: 'JPG, PNG, WebP',
    href: '/convert-image',
    keywords: ['jpeg', 'jpg', 'png', 'webp', 'format'],
    icon: () => createConvertIcon({ size: 24 }),
  },
  {
    id: 'compress-image',
    name: 'Compress Image',
    category: 'image',
    description: 'Reduce file size with adjustable quality and live size comparison.',
    formats: 'JPG, WebP',
    href: '/compress-image',
    keywords: ['reduce', 'size', 'quality', 'optimize'],
    icon: () => createCompressIcon({ size: 24 }),
  },
  {
    id: 'merge-pdf',
    name: 'Merge PDF',
    category: 'pdf',
    description: 'Combine multiple PDF documents into one ordered file.',
    formats: 'PDF',
    href: '/merge-pdf',
    keywords: ['combine', 'join', 'documents'],
    icon: () => createMergeIcon({ size: 24 }),
  },
  {
    id: 'split-pdf',
    name: 'Split PDF',
    category: 'pdf',
    description: 'Extract page ranges or split individual pages into a ZIP.',
    formats: 'PDF',
    href: '/split-pdf',
    keywords: ['extract', 'pages', 'range', 'zip'],
    icon: () => createSplitIcon({ size: 24 }),
  },
  {
    id: 'reorder-pdf',
    name: 'Reorder & Rotate',
    category: 'pdf',
    description: 'Rearrange, rotate, or delete pages with pointer or keyboard.',
    formats: 'PDF',
    href: '/reorder-pdf',
    keywords: ['organize', 'rotate', 'delete', 'pages', 'sort'],
    icon: () => createReorderIcon({ size: 24 }),
  },
  {
    id: 'pdf-to-images',
    name: 'PDF to Images',
    category: 'pdf',
    description: 'Export PDF pages as PNG or JPEG images in a ZIP.',
    formats: 'PDF',
    href: '/pdf-to-images',
    keywords: ['export', 'png', 'jpeg', 'jpg', 'pages'],
    icon: () => createPdfToImagesIcon({ size: 24 }),
  },
  {
    id: 'pdf-to-markdown',
    name: 'PDF to Markdown',
    category: 'pdf',
    description: 'Extract selectable PDF text and save it as a Markdown file.',
    formats: 'PDF',
    href: '/pdf-to-markdown',
    keywords: ['extract', 'text', 'md', 'convert'],
    icon: () => createPdfToMarkdownIcon({ size: 24 }),
  },
  {
    id: 'images-to-pdf',
    name: 'Images to PDF',
    category: 'pdf',
    description: 'Combine JPG, PNG, or WebP images into a single PDF.',
    formats: 'JPG, PNG, WebP',
    href: '/images-to-pdf',
    keywords: ['combine', 'jpg', 'jpeg', 'png', 'webp'],
    icon: () => createImagesToPdfIcon({ size: 24 }),
  },
  {
    id: 'markdown-to-pdf',
    name: 'Markdown to PDF',
    category: 'markdown',
    description: 'Convert Markdown documents into a clean PDF locally.',
    formats: 'MD',
    href: '/markdown-to-pdf',
    keywords: ['convert', 'export', 'document'],
    icon: () => createMarkdownToPdfIcon({ size: 24 }),
  },
  {
    id: 'markdown-to-html',
    name: 'Markdown to HTML',
    category: 'markdown',
    description: 'Export clean semantic HTML from Markdown files.',
    formats: 'MD',
    href: '/markdown-to-html',
    keywords: ['convert', 'export', 'semantic'],
    icon: () => createMarkdownToHtmlIcon({ size: 24 }),
  },
  {
    id: 'markdown-editor',
    name: 'Markdown Editor',
    category: 'markdown',
    description: 'Write Markdown with live preview and local .md download.',
    formats: 'MD',
    href: '/markdown-editor',
    keywords: ['write', 'preview', 'edit', 'download'],
    icon: () => createMarkdownEditorIcon({ size: 24 }),
  },
  {
    id: 'html-to-markdown',
    name: 'HTML to Markdown',
    category: 'markdown',
    description: 'Convert HTML files back into clean Markdown.',
    formats: 'HTML',
    href: '/html-to-markdown',
    keywords: ['convert', 'markup', 'md'],
    icon: () => createHtmlToMarkdownIcon({ size: 24 }),
  },
];

export function getToolsForFileKind(
  kind: DroppedFileKind,
  fileCount = 1,
): readonly ToolDefinition[] {
  if (kind === 'image') {
    if (fileCount > 1) {
      return TOOLS.filter((tool) => tool.id === 'images-to-pdf');
    }
    return TOOLS.filter((tool) => tool.category === 'image' || tool.id === 'images-to-pdf');
  }
  if (kind === 'pdf') {
    if (fileCount > 1) {
      return TOOLS.filter((tool) => tool.id === 'merge-pdf');
    }
    return TOOLS.filter((tool) => tool.category === 'pdf' && tool.id !== 'images-to-pdf');
  }
  if (kind === 'html') {
    return TOOLS.filter((tool) => tool.id === 'html-to-markdown');
  }
  return TOOLS.filter((tool) => tool.category === 'markdown' && tool.id !== 'html-to-markdown');
}

const START_OVER_LABELS: Readonly<Record<string, { label: string; plural: boolean }>> = {
  'crop-image': { label: 'Crop new file', plural: false },
  'resize-image': { label: 'Resize new file', plural: false },
  'convert-image': { label: 'Convert new file', plural: false },
  'compress-image': { label: 'Compress new file', plural: false },
  'merge-pdf': { label: 'Merge new files', plural: true },
  'split-pdf': { label: 'Split new file', plural: false },
  'reorder-pdf': { label: 'Reorder new file', plural: false },
  'pdf-to-images': { label: 'Export new file', plural: false },
  'pdf-to-markdown': { label: 'Convert new file', plural: false },
  'images-to-pdf': { label: 'Combine new files', plural: true },
  'markdown-to-pdf': { label: 'Convert new file', plural: false },
  'markdown-to-html': { label: 'Convert new file', plural: false },
  'html-to-markdown': { label: 'Convert new file', plural: false },
};

export function getStartOverNewFileLabel(toolId: string): { label: string; plural: boolean } {
  return START_OVER_LABELS[toolId] ?? { label: 'Open new file', plural: false };
}

export function renderToolRow(tool: ToolDefinition, compact = false): HTMLElement {
  const isAvailable = tool.href !== null;
  const row = document.createElement(isAvailable ? 'a' : 'div');
  row.dataset['toolId'] = tool.id;
  if (!compact) {
    row.setAttribute('data-anim', 'tool-row');
  }

  if (isAvailable && row instanceof HTMLAnchorElement && tool.href) {
    row.href = tool.href;
    row.className = compact
      ? 'group flex items-start gap-3 rounded-[10px] border border-transparent px-3 py-2.5 text-ink no-underline transition-colors hover:border-borderSubtle hover:bg-ground'
      : 'group flex items-start gap-3.5 rounded-[10px] border border-transparent p-4 text-ink no-underline transition-colors hover:border-borderSubtle hover:bg-surface';
  } else {
    row.className = compact
      ? 'flex items-start gap-3 rounded-[10px] border border-transparent px-3 py-2.5 text-muted'
      : 'flex items-start gap-3.5 rounded-[10px] border border-transparent p-4 text-muted';
  }

  const categoryColorClass =
    tool.category === 'image'
      ? 'text-image'
      : tool.category === 'pdf'
        ? 'text-pdf'
        : 'text-markdown';
  const iconWrap = document.createElement('span');
  iconWrap.className = `mt-0.5 shrink-0 transition-transform duration-150 ${categoryColorClass} ${isAvailable ? 'group-hover:scale-110 group-hover:-rotate-3' : ''}`;
  if (!isAvailable) {
    iconWrap.classList.add('opacity-75');
  }
  iconWrap.appendChild(tool.icon());

  const body = document.createElement('div');
  body.className = 'min-w-0 flex-1';

  const title = document.createElement('h3');
  title.className = isAvailable
    ? 'font-display text-base font-semibold text-ink'
    : 'font-display text-base font-semibold text-muted';
  title.textContent = tool.name;

  const desc = document.createElement('p');
  desc.className = 'mt-0.5 text-sm text-muted';
  desc.textContent = tool.description;

  body.appendChild(title);
  if (!compact) {
    body.appendChild(desc);
  }

  const meta = document.createElement('span');
  meta.className = compact
    ? 'ml-auto shrink-0 self-center text-xs text-muted'
    : 'hidden shrink-0 self-center text-sm text-muted sm:inline';
  meta.textContent = isAvailable ? tool.formats : 'Coming soon';

  row.append(iconWrap, body, meta);

  if (!isAvailable && !compact) {
    const mobileMeta = document.createElement('span');
    mobileMeta.className = 'mt-1.5 inline-block text-xs text-muted sm:hidden';
    mobileMeta.textContent = 'Coming soon';
    body.appendChild(mobileMeta);
  }

  return row;
}
