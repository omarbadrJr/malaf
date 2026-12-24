export interface RenderedMermaidPng {
  dataUrl: string;
  width: number;
  height: number;
}

const MAX_CACHE_ENTRIES = 24;
const MAX_RASTER_EDGE = 2400;
const MAX_RASTER_AREA = 4_000_000;
const RASTER_SCALE = 2;

const pngCache = new Map<string, RenderedMermaidPng>();
let renderQueue: Promise<unknown> = Promise.resolve();
let renderSeq = 0;

function parseSvgDimension(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith('%')) return null;
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function prepareSvgForRasterization(rawSvg: string): {
  svg: string;
  width: number;
  height: number;
} | null {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(rawSvg, 'image/svg+xml');
  if (parsed.querySelector('parsererror')) {
    return null;
  }

  const svgEl = parsed.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') {
    return null;
  }

  // Strip any foreignObject or script nodes defensively (Mermaid 13 core emits pure SVG text).
  for (const node of Array.from(svgEl.querySelectorAll('foreignObject, script'))) {
    node.remove();
  }

  // Strip any @import rules from embedded <style> tags so rasterization stays zero-network.
  for (const styleEl of Array.from(svgEl.querySelectorAll('style'))) {
    const css = styleEl.textContent ?? '';
    if (/@import/i.test(css)) {
      styleEl.textContent = css.replace(/@import\b[^;]*;?/gi, '');
    }
  }

  let width: number | null = null;
  let height: number | null = null;

  const viewBox = svgEl.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (
      parts.length === 4 &&
      parts[2] !== undefined &&
      parts[3] !== undefined &&
      Number.isFinite(parts[2]) &&
      Number.isFinite(parts[3]) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      width = parts[2];
      height = parts[3];
    }
  }

  if (width === null) {
    width = parseSvgDimension(svgEl.getAttribute('width'));
  }
  if (height === null) {
    height = parseSvgDimension(svgEl.getAttribute('height'));
  }

  const logicalW = Math.max(1, Math.round(width ?? 640));
  const logicalH = Math.max(1, Math.round(height ?? 360));

  svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svgEl.setAttribute('width', String(logicalW));
  svgEl.setAttribute('height', String(logicalH));
  if (!viewBox) {
    svgEl.setAttribute('viewBox', `0 0 ${logicalW} ${logicalH}`);
  }

  const serialized = new XMLSerializer().serializeToString(svgEl);
  return { svg: serialized, width: logicalW, height: logicalH };
}

function rasterizeSvgToPng(
  svg: string,
  logicalWidth: number,
  logicalHeight: number
): Promise<RenderedMermaidPng | null> {
  return new Promise<RenderedMermaidPng | null>((resolve) => {
    let settled = false;
    const edgeScale = Math.min(
      RASTER_SCALE,
      MAX_RASTER_EDGE / Math.max(1, logicalWidth, logicalHeight)
    );
    const scaledArea = logicalWidth * edgeScale * (logicalHeight * edgeScale);
    const areaClamp =
      scaledArea > MAX_RASTER_AREA ? Math.sqrt(MAX_RASTER_AREA / scaledArea) : 1;
    const finalScale = Math.max(0.25, edgeScale * areaClamp);
    const canvasW = Math.max(1, Math.round(logicalWidth * finalScale));
    const canvasH = Math.max(1, Math.round(logicalHeight * finalScale));

    const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const blobUrl = URL.createObjectURL(svgBlob);
    const canvas = document.createElement('canvas');

    const finish = (result: RenderedMermaidPng | null): void => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(blobUrl);
      canvas.width = 0;
      canvas.height = 0;
      resolve(result);
    };

    const img = new Image();
    img.onload = () => {
      try {
        canvas.width = canvasW;
        canvas.height = canvasH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvasW, canvasH);
        const dataUrl = canvas.toDataURL('image/png');
        if (!dataUrl.startsWith('data:image/png;base64,')) {
          finish(null);
          return;
        }
        finish({ dataUrl, width: logicalWidth, height: logicalHeight });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = blobUrl;
  });
}

async function renderMermaidUncached(
  source: string,
  isDarkBg: boolean
): Promise<RenderedMermaidPng | null> {
  const mermaid = (await import('mermaid')).default;

  // Mermaid 13.0.0 removed `htmlLabels` because core emits pure SVG text labels only (zero <foreignObject>).
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: isDarkBg ? 'dark' : 'default',
    fontFamily: 'Helvetica, Arial, sans-serif',
  });

  renderSeq += 1;
  const renderId = `vf-mermaid-${renderSeq}`;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.visibility = 'hidden';
  host.style.pointerEvents = 'none';
  document.body.appendChild(host);

  try {
    const result = await mermaid.render(renderId, source, host);
    const prepared = prepareSvgForRasterization(result.svg);
    if (!prepared) return null;
    return await rasterizeSvgToPng(prepared.svg, prepared.width, prepared.height);
  } catch {
    return null;
  } finally {
    host.remove();
    document.getElementById(renderId)?.remove();
    document.getElementById(`d${renderId}`)?.remove();
  }
}

export async function renderMermaidToPng(
  source: string,
  isDarkBg: boolean
): Promise<RenderedMermaidPng | null> {
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof DOMParser === 'undefined' ||
    typeof XMLSerializer === 'undefined'
  ) {
    return null;
  }

  const cacheKey = `${isDarkBg ? 'dark' : 'light'}\0${trimmed}`;
  const cached = pngCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const task = renderQueue.then(async (): Promise<RenderedMermaidPng | null> => {
    const hit = pngCache.get(cacheKey);
    if (hit) return hit;

    const rendered = await renderMermaidUncached(trimmed, isDarkBg);
    if (rendered) {
      if (pngCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = pngCache.keys().next().value;
        if (oldestKey !== undefined) {
          pngCache.delete(oldestKey);
        }
      }
      pngCache.set(cacheKey, rendered);
    }
    return rendered;
  });

  renderQueue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

export async function renderMermaidToPngDataUrl(
  source: string,
  isDarkBg: boolean
): Promise<string | null> {
  const rendered = await renderMermaidToPng(source, isDarkBg);
  return rendered ? rendered.dataUrl : null;
}
