import { assertNotAborted } from '../image/shared.ts';
import { bytesToPngDataUrl } from './markdown-images.ts';
import type { PdfBlock } from './markdown-types.ts';

export interface MermaidDiagramContext {
  index: number;
  isDark: boolean;
  backgroundColor: string;
}

export interface MermaidBlockRenderOptions {
  backgroundColor: string;
  isDark: boolean;
  signal?: AbortSignal;
  renderDiagram?: (
    code: string,
    context: MermaidDiagramContext
  ) => Promise<string | null>;
}

export interface MermaidBlockRenderOutcome {
  blocks: PdfBlock[];
  renderedCount: number;
  failedCount: number;
}

const MAX_MERMAID_RASTER_EDGE = 2200;
const MAX_MERMAID_RASTER_PIXELS = 6_000_000;

let mermaidModulePromise: Promise<typeof import('mermaid')> | null = null;
let mermaidRenderCounter = 0;

function isMermaidCodeBlock(block: PdfBlock): block is Extract<PdfBlock, { kind: 'code' }> {
  return block.kind === 'code' && block.language.trim().toLowerCase() === 'mermaid';
}

async function getMermaid(): Promise<typeof import('mermaid')> {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid');
  }
  return mermaidModulePromise;
}

async function rasterizeSvgToPngDataUrl(
  svg: string,
  width: number,
  height: number,
  backgroundColor: string
): Promise<string | null> {
  if (
    typeof document === 'undefined' ||
    typeof DOMParser === 'undefined' ||
    typeof XMLSerializer === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }

  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg') return null;

  let viewBoxWidth = 0;
  let viewBoxHeight = 0;
  const viewBox = root.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox
      .trim()
      .split(/[\s,]+/)
      .map((value) => Number.parseFloat(value));
    if (parts.length === 4) {
      viewBoxWidth = parts[2] ?? 0;
      viewBoxHeight = parts[3] ?? 0;
    }
  }

  const intrinsicWidth = width > 0 ? width : viewBoxWidth;
  const intrinsicHeight = height > 0 ? height : viewBoxHeight;
  if (!(intrinsicWidth > 0) || !(intrinsicHeight > 0)) return null;

  root.setAttribute('width', String(intrinsicWidth));
  root.setAttribute('height', String(intrinsicHeight));
  if (!root.getAttribute('xmlns')) {
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  const serialized = new XMLSerializer().serializeToString(root);
  const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  let canvas: HTMLCanvasElement | null = null;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.decoding = 'async';
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Mermaid SVG decode failed'));
      element.src = url;
    });

    const scale = Math.min(
      2,
      MAX_MERMAID_RASTER_EDGE / Math.max(intrinsicWidth, intrinsicHeight),
      Math.sqrt(MAX_MERMAID_RASTER_PIXELS / (intrinsicWidth * intrinsicHeight))
    );
    const targetWidth = Math.max(1, Math.round(intrinsicWidth * scale));
    const targetHeight = Math.max(1, Math.round(intrinsicHeight * scale));

    canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas?.toBlob((result) => resolve(result), 'image/png');
    });
    if (!pngBlob) return null;
    const bytes = new Uint8Array(await pngBlob.arrayBuffer());
    return bytesToPngDataUrl(bytes);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

async function defaultRenderMermaidDiagram(
  code: string,
  context: MermaidDiagramContext
): Promise<string | null> {
  if (
    typeof document === 'undefined' ||
    typeof DOMParser === 'undefined' ||
    typeof Image === 'undefined'
  ) {
    return null;
  }

  const mermaidModule = await getMermaid();
  const mermaid = mermaidModule.default;
  const theme = context.isDark ? 'dark' : 'default';
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'stricter',
    theme,
    fontFamily: 'Helvetica, Arial, sans-serif',
    imageLabels: false,
    suppressErrorRendering: true,
    logLevel: 'error',
  });

  mermaidRenderCounter += 1;
  const renderId = `vitefile-mermaid-${context.index}-${mermaidRenderCounter}`;
  const result = await mermaid.render(renderId, code);
  const svg = result.svg;
  if (!svg) return null;
  return rasterizeSvgToPngDataUrl(
    svg,
    result.width,
    result.height,
    context.backgroundColor
  );
}

export async function renderMermaidBlocksToImages(
  blocks: readonly PdfBlock[],
  options: MermaidBlockRenderOptions
): Promise<MermaidBlockRenderOutcome> {
  const hasMermaid = blocks.some(isMermaidCodeBlock);
  if (!hasMermaid) {
    return { blocks: [...blocks], renderedCount: 0, failedCount: 0 };
  }

  const renderDiagram = options.renderDiagram ?? defaultRenderMermaidDiagram;
  const output: PdfBlock[] = [];
  let renderedCount = 0;
  let failedCount = 0;

  for (let index = 0; index < blocks.length; index += 1) {
    if (options.signal) assertNotAborted(options.signal);
    const block = blocks[index];
    if (!block) continue;

    if (!isMermaidCodeBlock(block)) {
      output.push(block);
      continue;
    }

    try {
      const src =
        block.text.trim().length > 0
          ? await renderDiagram(block.text, {
              index,
              isDark: options.isDark,
              backgroundColor: options.backgroundColor,
            })
          : null;
      if (src) {
        output.push({ kind: 'image', alt: 'Mermaid diagram', src });
        renderedCount += 1;
      } else {
        output.push(block);
        failedCount += 1;
      }
    } catch {
      output.push(block);
      failedCount += 1;
    }
  }

  return { blocks: output, renderedCount, failedCount };
}
