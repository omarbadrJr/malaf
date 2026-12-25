import { assertNotAborted } from '../image/shared.ts';
import type {
  PdfBlock,
  PdfInlineMathImage,
  PdfInlineSpan,
  PdfListItemBlock,
} from './markdown-types.ts';

export interface RenderedMathSvg {
  svg: string;
  widthEx: number;
  heightEx: number;
  valignEx: number;
}

export interface MathRenderOptions {
  baseFontSize: number;
  primaryColorHex: string;
  mutedColorHex: string;
  linkColorHex: string;
  signal?: AbortSignal;
  renderSvg?: (tex: string, display: boolean) => Promise<RenderedMathSvg | null>;
  rasterizeSvg?: (
    svg: string,
    widthPt: number,
    heightPt: number,
    colorHex: string
  ) => Promise<Uint8Array | null>;
}

export interface MathRenderOutcome {
  blocks: PdfBlock[];
  renderedCount: number;
  failedCount: number;
}

interface MathJaxConverter {
  convert(tex: string, display: boolean): string;
}

const PRELOADED_STIX2_CHUNKS = new Set<string>([
  'latin',
  'shapes',
  'dingbats',
  'double-struck',
  'calligraphic',
  'arrows',
  'greek',
  'math',
  'symbols',
  'stretchy',
  'accents',
  'variants',
  'upright',
  'fraktur',
  'script',
  'sans-serif',
  'monospace',
]);

const HEADING_SCALES = [1.85, 1.5, 1.28, 1.12, 1.0, 0.92] as const;
const EX_TO_FONT_SIZE_RATIO = 0.48;
const MATH_RASTER_SCALE = 3.5;
const MAX_MATH_RASTER_EDGE = 2200;
const MAX_MATH_RASTER_PIXELS = 6_000_000;
const MAX_TEX_MACROS = 200;
const MAX_TEX_BUFFER_BYTES = 5 * 1024;

let mathJaxConverterPromise: Promise<MathJaxConverter> | null = null;

function listHasMath(items: readonly PdfListItemBlock[]): boolean {
  for (const item of items) {
    if (item.spans.some((span) => span.math)) return true;
    if (listHasMath(item.children)) return true;
  }
  return false;
}

export function hasMathContent(blocks: readonly PdfBlock[]): boolean {
  for (const block of blocks) {
    switch (block.kind) {
      case 'math':
        return true;
      case 'heading':
      case 'paragraph':
      case 'blockquote':
        if (block.spans.some((span) => span.math)) return true;
        break;
      case 'list':
        if (listHasMath(block.items)) return true;
        break;
      case 'table':
        if (block.headers.some((cell) => cell.some((span) => span.math))) return true;
        if (block.rows.some((row) => row.some((cell) => cell.some((span) => span.math)))) {
          return true;
        }
        break;
      case 'code':
      case 'image':
      case 'hr':
        break;
    }
  }
  return false;
}

export function parseMathSvgMetrics(markup: string): RenderedMathSvg | null {
  const svgStart = markup.indexOf('<svg');
  const svgEnd = markup.lastIndexOf('</svg>');
  if (svgStart === -1 || svgEnd === -1 || svgEnd <= svgStart) return null;

  const svg = markup.slice(svgStart, svgEnd + '</svg>'.length);
  const openTagEnd = svg.indexOf('>');
  if (openTagEnd === -1) return null;
  const openTag = svg.slice(0, openTagEnd + 1);

  const widthMatch = /\bwidth="([+-]?\d*\.?\d+)ex"/.exec(openTag);
  const heightMatch = /\bheight="([+-]?\d*\.?\d+)ex"/.exec(openTag);
  const valignMatch = /vertical-align:\s*([+-]?\d*\.?\d+)ex/.exec(openTag);

  const widthEx = widthMatch?.[1] ? Number.parseFloat(widthMatch[1]) : Number.NaN;
  const heightEx = heightMatch?.[1] ? Number.parseFloat(heightMatch[1]) : Number.NaN;
  const valignEx = valignMatch?.[1] ? Number.parseFloat(valignMatch[1]) : 0;

  if (
    !Number.isFinite(widthEx) ||
    !Number.isFinite(heightEx) ||
    !Number.isFinite(valignEx) ||
    widthEx <= 0 ||
    heightEx <= 0
  ) {
    return null;
  }

  return { svg, widthEx, heightEx, valignEx };
}

async function getMathJaxConverter(): Promise<MathJaxConverter> {
  if (!mathJaxConverterPromise) {
    mathJaxConverterPromise = (async (): Promise<MathJaxConverter> => {
      const [
        { mathjax },
        { TeX },
        { SVG },
        { liteAdaptor },
        { RegisterHTMLHandler },
        { MathJaxStix2Font },
      ] = await Promise.all([
        import('@mathjax/src/js/mathjax.js'),
        import('@mathjax/src/js/input/tex.js'),
        import('@mathjax/src/js/output/svg.js'),
        import('@mathjax/src/js/adaptors/liteAdaptor.js'),
        import('@mathjax/src/js/handlers/html.js'),
        import('@mathjax/mathjax-stix2-font/js/svg.js'),
      ]);

      await Promise.all([
        import('@mathjax/src/js/input/tex/base/BaseConfiguration.js'),
        import('@mathjax/src/js/input/tex/ams/AmsConfiguration.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/latin.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/shapes.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/dingbats.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/double-struck.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/calligraphic.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/arrows.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/greek.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/math.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/symbols.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/stretchy.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/accents.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/variants.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/upright.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/fraktur.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/script.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/sans-serif.js'),
        import('@mathjax/mathjax-stix2-font/js/svg/dynamic/monospace.js'),
      ]);

      class OfflineStix2Font extends MathJaxStix2Font {
        preloadRegisteredDynamicFiles(): void {
          for (const [name, entry] of Object.entries(OfflineStix2Font.dynamicFiles)) {
            if (PRELOADED_STIX2_CHUNKS.has(name) && typeof entry.setup === 'function') {
              entry.setup(this);
            }
          }
          // Strip unimported dynamic-chunk stubs so MathJax never triggers async retries
          // or leaks unhandled rejections in offline CSP environments.
          for (const variant of Object.values(this.variant)) {
            const chars = variant.chars as Record<string, unknown>;
            for (const [code, data] of Object.entries(chars)) {
              if (!Array.isArray(data)) {
                delete chars[code];
              }
            }
          }
          const delimiters = this.delimiters as Record<string, unknown>;
          for (const [code, data] of Object.entries(delimiters)) {
            if (data && typeof data === 'object' && 'file' in data) {
              delete delimiters[code];
            }
          }
        }
      }

      const adaptor = liteAdaptor();
      RegisterHTMLHandler(adaptor);
      const font = new OfflineStix2Font();
      font.preloadRegisteredDynamicFiles();

      const tex = new TeX({
        packages: ['base', 'ams'],
        maxMacros: MAX_TEX_MACROS,
        maxBuffer: MAX_TEX_BUFFER_BYTES,
        formatError: (_jax: unknown, err: unknown) => {
          throw err instanceof Error ? err : new Error('TeX parse error');
        },
      });
      const svg = new SVG({
        fontCache: 'none',
        fontData: font,
      });
      const document = mathjax.document('', {
        InputJax: tex,
        OutputJax: svg,
      });

      return {
        convert(sourceTex: string, display: boolean): string {
          tex.reset();
          const node = document.convert(sourceTex, { display });
          return adaptor.outerHTML(node);
        },
      };
    })();
  }
  return mathJaxConverterPromise;
}

export async function renderTexToSvg(
  tex: string,
  display: boolean
): Promise<RenderedMathSvg | null> {
  const trimmed = tex.trim();
  if (!trimmed) return null;
  try {
    const converter = await getMathJaxConverter();
    const html = converter.convert(trimmed, display);
    return parseMathSvgMetrics(html);
  } catch (err: unknown) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'retry' in err &&
      (err as { retry?: unknown }).retry instanceof Promise
    ) {
      void ((err as { retry: Promise<unknown> }).retry).catch(() => {});
    }
    return null;
  }
}

async function defaultRasterizeSvg(
  svgMarkup: string,
  widthPt: number,
  heightPt: number,
  colorHex: string
): Promise<Uint8Array | null> {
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
  if (!(widthPt > 0) || !(heightPt > 0)) return null;

  const coloredSvg = svgMarkup.replace(/currentColor/g, colorHex);
  const parsed = new DOMParser().parseFromString(coloredSvg, 'image/svg+xml');
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg') return null;

  const scale = Math.min(
    MATH_RASTER_SCALE,
    MAX_MATH_RASTER_EDGE / Math.max(widthPt, heightPt),
    Math.sqrt(MAX_MATH_RASTER_PIXELS / (widthPt * heightPt))
  );
  const targetWidth = Math.max(1, Math.round(widthPt * scale));
  const targetHeight = Math.max(1, Math.round(heightPt * scale));

  root.setAttribute('width', String(targetWidth));
  root.setAttribute('height', String(targetHeight));
  root.setAttribute('color', colorHex);
  if (!root.getAttribute('xmlns')) {
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  const serialized = new XMLSerializer().serializeToString(root);
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  let canvas: HTMLCanvasElement | null = null;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.decoding = 'async';
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Math SVG decode failed'));
      element.src = url;
    });

    canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas?.toBlob((result) => resolve(result), 'image/png');
    });
    if (!pngBlob) return null;
    return new Uint8Array(await pngBlob.arrayBuffer());
  } catch (err: unknown) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'retry' in err &&
      (err as { retry?: unknown }).retry instanceof Promise
    ) {
      void ((err as { retry: Promise<unknown> }).retry).catch(() => {});
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

export async function renderMathInPdfBlocks(
  blocks: readonly PdfBlock[],
  options: MathRenderOptions
): Promise<MathRenderOutcome> {
  if (!hasMathContent(blocks)) {
    return { blocks: [...blocks], renderedCount: 0, failedCount: 0 };
  }

  const renderSvg = options.renderSvg ?? renderTexToSvg;
  const rasterizeSvg = options.rasterizeSvg ?? defaultRasterizeSvg;
  const svgCache = new Map<string, RenderedMathSvg | null>();
  const rasterCache = new Map<string, Uint8Array | null>();

  let renderedCount = 0;
  let failedCount = 0;

  const resolveMathImage = async (
    tex: string,
    display: boolean,
    fontSize: number,
    colorHex: string
  ): Promise<PdfInlineMathImage | null> => {
    if (options.signal) assertNotAborted(options.signal);
    const trimmed = tex.trim();
    if (!trimmed) {
      failedCount += 1;
      return null;
    }

    const svgKey = `${display ? 'D' : 'I'}|${trimmed}`;
    let rendered: RenderedMathSvg | null;
    if (svgCache.has(svgKey)) {
      rendered = svgCache.get(svgKey) ?? null;
    } else {
      try {
        rendered = await renderSvg(trimmed, display);
      } catch {
        rendered = null;
      }
      svgCache.set(svgKey, rendered);
    }

    if (!rendered) {
      failedCount += 1;
      return null;
    }

    const exPt = fontSize * EX_TO_FONT_SIZE_RATIO;
    const widthPt = rendered.widthEx * exPt;
    const heightPt = rendered.heightEx * exPt;
    const valignPt = rendered.valignEx * exPt;

    const rasterKey = `${svgKey}|${colorHex}|${fontSize.toFixed(2)}`;
    let bytes: Uint8Array | null;
    if (rasterCache.has(rasterKey)) {
      bytes = rasterCache.get(rasterKey) ?? null;
    } else {
      try {
        bytes = await rasterizeSvg(rendered.svg, widthPt, heightPt, colorHex);
      } catch {
        bytes = null;
      }
      rasterCache.set(rasterKey, bytes);
    }

    if (!bytes) {
      failedCount += 1;
      return null;
    }

    renderedCount += 1;
    return { bytes, widthPt, heightPt, valignPt };
  };

  const mapSpans = async (
    spans: readonly PdfInlineSpan[],
    fontSize: number,
    defaultColorHex: string
  ): Promise<PdfInlineSpan[]> => {
    const out: PdfInlineSpan[] = [];
    for (const span of spans) {
      if (!span.math) {
        out.push(span);
        continue;
      }
      const colorHex = span.link ? options.linkColorHex : defaultColorHex;
      const mathImage = await resolveMathImage(span.text, false, fontSize, colorHex);
      out.push(mathImage ? { ...span, mathImage } : { ...span });
    }
    return out;
  };

  const mapListItems = async (
    items: readonly PdfListItemBlock[]
  ): Promise<PdfListItemBlock[]> => {
    const out: PdfListItemBlock[] = [];
    for (const item of items) {
      const spans = await mapSpans(item.spans, options.baseFontSize, options.primaryColorHex);
      const children =
        item.children.length > 0 ? await mapListItems(item.children) : [];
      out.push({ ...item, spans, children });
    }
    return out;
  };

  const output: PdfBlock[] = [];
  for (const block of blocks) {
    if (options.signal) assertNotAborted(options.signal);
    switch (block.kind) {
      case 'math': {
        const displaySize = options.baseFontSize * 1.05;
        const image = await resolveMathImage(
          block.tex,
          true,
          displaySize,
          options.primaryColorHex
        );
        output.push(image ? { ...block, image } : { ...block });
        break;
      }
      case 'heading': {
        const size = options.baseFontSize * (HEADING_SCALES[block.level - 1] ?? 1.0);
        output.push({
          ...block,
          spans: await mapSpans(block.spans, size, options.primaryColorHex),
        });
        break;
      }
      case 'paragraph':
        output.push({
          ...block,
          spans: await mapSpans(block.spans, options.baseFontSize, options.primaryColorHex),
        });
        break;
      case 'blockquote':
        output.push({
          ...block,
          spans: await mapSpans(block.spans, options.baseFontSize, options.mutedColorHex),
        });
        break;
      case 'list':
        output.push({
          ...block,
          items: await mapListItems(block.items),
        });
        break;
      case 'table': {
        const cellSize = Math.max(8, options.baseFontSize * 0.9);
        const headers: PdfInlineSpan[][] = [];
        for (const cell of block.headers) {
          headers.push(await mapSpans(cell, cellSize, options.primaryColorHex));
        }
        const rows: PdfInlineSpan[][][] = [];
        for (const row of block.rows) {
          const nextRow: PdfInlineSpan[][] = [];
          for (const cell of row) {
            nextRow.push(await mapSpans(cell, cellSize, options.primaryColorHex));
          }
          rows.push(nextRow);
        }
        output.push({ ...block, headers, rows });
        break;
      }
      case 'code':
      case 'image':
      case 'hr':
        output.push(block);
        break;
    }
  }

  return { blocks: output, renderedCount, failedCount };
}
