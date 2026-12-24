const SVG_NS = 'http://www.w3.org/2000/svg';

interface IconOptions {
  size?: 20 | 24;
  className?: string;
  decorative?: boolean;
}

function createSvg(
  children: Array<{ tag: string; attrs: Record<string, string> }>,
  options: IconOptions = {},
): SVGSVGElement {
  const { size = 20, className = '', decorative = true } = options;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  if (decorative) {
    svg.setAttribute('aria-hidden', 'true');
  }
  if (className) {
    svg.setAttribute('class', className);
  }

  for (const child of children) {
    const el = document.createElementNS(SVG_NS, child.tag);
    for (const [key, value] of Object.entries(child.attrs)) {
      el.setAttribute(key, value);
    }
    svg.appendChild(el);
  }

  return svg;
}

export function createMonitorIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '2.5', y: '3.5', width: '15', height: '10', rx: '2' } },
      { tag: 'path', attrs: { d: 'M7 16.5h6M10 13.5v3' } },
    ],
    options,
  );
}

export function createSunIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'circle', attrs: { cx: '10', cy: '10', r: '3.25' } },
      {
        tag: 'path',
        attrs: {
          d: 'M10 2.5v1.75M10 15.75v1.75M2.5 10h1.75M15.75 10h1.75M4.7 4.7l1.25 1.25M14.05 14.05l1.25 1.25M15.3 4.7l-1.25 1.25M5.95 14.05L4.7 15.3',
        },
      },
    ],
    options,
  );
}

export function createMoonIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      {
        tag: 'path',
        attrs: { d: 'M15.8 12.6A6.5 6.5 0 0 1 7.4 4.2a6.5 6.5 0 1 0 8.4 8.4Z' },
      },
    ],
    options,
  );
}

export function createDropzoneIcon(options?: IconOptions): SVGSVGElement {
  // Outline of Vite-File's two-sheet stack
  return createSvg(
    [
      {
        tag: 'path',
        attrs: { d: 'M6 5.5 4.2 5.9a1.8 1.8 0 0 0-1.35 2.15l1.65 7.6a1.8 1.8 0 0 0 2.15 1.35L9 16.5' },
      },
      {
        tag: 'path',
        attrs: { d: 'M7.5 4.5a1.8 1.8 0 0 1 1.8-1.8h4.2L17 6.2v9a1.8 1.8 0 0 1-1.8 1.8H9.3a1.8 1.8 0 0 1-1.8-1.8V4.5Z' },
      },
      { tag: 'path', attrs: { d: 'M13.5 2.7v3a1 1 0 0 0 1 1h2.5' } },
    ],
    options,
  );
}

export function createCropIcon(options?: IconOptions): SVGSVGElement {
  // Two offset corner brackets
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M6 2.5v10a1.5 1.5 0 0 0 1.5 1.5h10' } },
      { tag: 'path', attrs: { d: 'M2.5 6h10A1.5 1.5 0 0 1 14 7.5v10' } },
    ],
    options,
  );
}

export function createResizeIcon(options?: IconOptions): SVGSVGElement {
  // Sheet with diagonal corner handle
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '3', y: '3', width: '14', height: '14', rx: '2' } },
      { tag: 'path', attrs: { d: 'M13.5 6.5 6.5 13.5M10.5 6.5h3v3M9.5 13.5h-3v-3' } },
    ],
    options,
  );
}

export function createConvertIcon(options?: IconOptions): SVGSVGElement {
  // Sheet with format tag
  return createSvg(
    [
      {
        tag: 'path',
        attrs: { d: 'M5 3.5A1.5 1.5 0 0 1 6.5 2h4.8L15 5.7v2.8M11.2 2v3a1 1 0 0 0 1 1H15' },
      },
      { tag: 'path', attrs: { d: 'M5 3.5v13A1.5 1.5 0 0 0 6.5 18h2' } },
      { tag: 'rect', attrs: { x: '9', y: '11', width: '8', height: '6', rx: '1.5' } },
      { tag: 'path', attrs: { d: 'M11.5 14h3' } },
    ],
    options,
  );
}

export function createCompressIcon(options?: IconOptions): SVGSVGElement {
  // Sheet pressed between two bars
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M3.5 3.5h13M3.5 16.5h13' } },
      { tag: 'rect', attrs: { x: '5.5', y: '7', width: '9', height: '6', rx: '1.5' } },
      { tag: 'path', attrs: { d: 'M10 3.5V6M10 14v2.5' } },
    ],
    options,
  );
}

export function createMergeIcon(options?: IconOptions): SVGSVGElement {
  // Two sheets becoming one
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '2.5', y: '3', width: '7', height: '9', rx: '1.5' } },
      { tag: 'rect', attrs: { x: '10.5', y: '8', width: '7', height: '9', rx: '1.5' } },
      { tag: 'path', attrs: { d: 'M9.5 7.5h2.5v.5' } },
    ],
    options,
  );
}

export function createSplitIcon(options?: IconOptions): SVGSVGElement {
  // Sheet cut by a dashed line
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M5 7V4.5A1.5 1.5 0 0 1 6.5 3h7A1.5 1.5 0 0 1 15 4.5V7' } },
      { tag: 'path', attrs: { d: 'M5 13v2.5A1.5 1.5 0 0 0 6.5 17h7a1.5 1.5 0 0 0 1.5-1.5V13' } },
      { tag: 'path', attrs: { d: 'M2.5 10h3M8.5 10h3M14.5 10h3' } },
    ],
    options,
  );
}

export function createReorderIcon(options?: IconOptions): SVGSVGElement {
  // Stacked sheets with a swap
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '3', y: '3.5', width: '9', height: '5.5', rx: '1.5' } },
      { tag: 'rect', attrs: { x: '3', y: '11', width: '9', height: '5.5', rx: '1.5' } },
      { tag: 'path', attrs: { d: 'M15.5 5.5v9M13.8 7.2 15.5 5.5l1.7 1.7M13.8 12.8l1.7 1.7 1.7-1.7' } },
    ],
    options,
  );
}

export function createPdfToImagesIcon(options?: IconOptions): SVGSVGElement {
  // Sheet becoming an image frame
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M3.5 4A1.5 1.5 0 0 1 5 2.5h4.5L12 5v2' } },
      { tag: 'path', attrs: { d: 'M3.5 4v9.5A1.5 1.5 0 0 0 5 15h1.5' } },
      { tag: 'rect', attrs: { x: '8.5', y: '9', width: '8.5', height: '8', rx: '1.5' } },
      { tag: 'path', attrs: { d: 'm9.5 15.5 2.3-2.3 1.7 1.7 1.5-1.5 1.5 1.6' } },
    ],
    options,
  );
}

export function createPdfToMarkdownIcon(options?: IconOptions): SVGSVGElement {
  // PDF page with selectable text becoming Markdown.
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M3.5 4A1.5 1.5 0 0 1 5 2.5h4.5L12 5v2' } },
      { tag: 'path', attrs: { d: 'M3.5 4v10A1.5 1.5 0 0 0 5 15.5h2' } },
      { tag: 'path', attrs: { d: 'M5.5 8h4M5.5 10h2.5' } },
      { tag: 'path', attrs: { d: 'M11.5 9v7M15.5 9v7M10 11h7M10 14h7' } },
    ],
    options,
  );
}

export function createImagesToPdfIcon(options?: IconOptions): SVGSVGElement {
  // Image frame becoming a sheet
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '3', y: '3', width: '8.5', height: '7.5', rx: '1.5' } },
      { tag: 'path', attrs: { d: 'm4 9 2-2 1.8 1.6 1.2-1.1 1.5 1.5' } },
      {
        tag: 'path',
        attrs: { d: 'M9 12.5V16a1.5 1.5 0 0 0 1.5 1.5h5A1.5 1.5 0 0 0 17 16V9.8L14.2 7H13' },
      },
    ],
    options,
  );
}

export function createAlertIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'circle', attrs: { cx: '10', cy: '10', r: '7.5' } },
      { tag: 'path', attrs: { d: 'M10 6.5v4.25M10 13.5h.01' } },
    ],
    options,
  );
}

export function createFileImageIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '3', y: '3.5', width: '14', height: '13', rx: '2' } },
      { tag: 'circle', attrs: { cx: '7.5', cy: '8', r: '1.25' } },
      { tag: 'path', attrs: { d: 'm4 14.5 3.5-3.5 2.5 2.5 2.5-2.5 3.5 3.5' } },
    ],
    options,
  );
}

export function createFilePdfIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      {
        tag: 'path',
        attrs: { d: 'M4.5 4A1.5 1.5 0 0 1 6 2.5h5.2L15.5 6.8V16a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 16V4Z' },
      },
      { tag: 'path', attrs: { d: 'M11 2.5v3.3a1 1 0 0 0 1 1h3.5M7.5 11.5h5M7.5 14h3.5' } },
    ],
    options,
  );
}

export function createMarkdownToPdfIcon(options?: IconOptions): SVGSVGElement {
  // Sheet with # mark exporting to page
  return createSvg(
    [
      {
        tag: 'path',
        attrs: { d: 'M4.5 4A1.5 1.5 0 0 1 6 2.5h5.2L15.5 6.8V16a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 16V4Z' },
      },
      { tag: 'path', attrs: { d: 'M11 2.5v3.3a1 1 0 0 0 1 1h3.5' } },
      { tag: 'path', attrs: { d: 'M8.2 9.5v5M11.8 9.5v5M7 11h6M7 13.5h6' } },
    ],
    options,
  );
}

export function createMarkdownToHtmlIcon(options?: IconOptions): SVGSVGElement {
  // Sheet with <> code brackets
  return createSvg(
    [
      {
        tag: 'path',
        attrs: { d: 'M4.5 4A1.5 1.5 0 0 1 6 2.5h5.2L15.5 6.8V16a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 16V4Z' },
      },
      { tag: 'path', attrs: { d: 'M11 2.5v3.3a1 1 0 0 0 1 1h3.5' } },
      { tag: 'path', attrs: { d: 'm8.5 10.5-1.5 1.5 1.5 1.5M11.5 10.5l1.5 1.5-1.5 1.5' } },
    ],
    options,
  );
}

export function createMarkdownEditorIcon(options?: IconOptions): SVGSVGElement {
  // Split sheet with text lines and preview pane
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '2.5', y: '3.5', width: '15', height: '13', rx: '2' } },
      { tag: 'path', attrs: { d: 'M10 3.5v13M5 7h2.5M5 10h2.5M5 13h2M12.5 7.5h2.5M12.5 11h2.5' } },
    ],
    options,
  );
}

export function createHtmlToMarkdownIcon(options?: IconOptions): SVGSVGElement {
  // Code brackets converting into a # sheet
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'm4.5 7.5-2 2.5 2 2.5M7 7.5l2 2.5-2 2.5' } },
      {
        tag: 'path',
        attrs: { d: 'M10.5 4.5A1.5 1.5 0 0 1 12 3h4a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 16 17h-4a1.5 1.5 0 0 1-1.5-1.5v-11Z' },
      },
      { tag: 'path', attrs: { d: 'M13.2 8v4M15 8v4M12.2 9.2h3.8M12.2 11h3.8' } },
    ],
    options,
  );
}

export function createFileMarkdownIcon(options?: IconOptions): SVGSVGElement {
  return createMarkdownToPdfIcon(options);
}

export function createVolumeOnIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M3.5 8h2.8l3.7-3v10l-3.7-3H3.5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z' } },
      { tag: 'path', attrs: { d: 'M13.2 7.2a4 4 0 0 1 0 5.6' } },
      { tag: 'path', attrs: { d: 'M15.6 5.2a6.8 6.8 0 0 1 0 9.6' } },
    ],
    options,
  );
}

export function createVolumeOffIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M3.5 8h2.8l3.7-3v10l-3.7-3H3.5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z' } },
      { tag: 'path', attrs: { d: 'm13 7.5 4.5 5M17.5 7.5l-4.5 5' } },
    ],
    options,
  );
}

export function createRotateLeftIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M4.8 7A6 6 0 1 1 6.5 15.2' } },
      { tag: 'path', attrs: { d: 'M4.8 3.6V7h3.4' } },
    ],
    options,
  );
}

export function createRotateRightIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M15.2 7A6 6 0 1 0 13.5 15.2' } },
      { tag: 'path', attrs: { d: 'M15.2 3.6V7h-3.4' } },
    ],
    options,
  );
}

export function createFlipHorizontalIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M10 3v2M10 9v2M10 15v2' } },
      { tag: 'path', attrs: { d: 'M7.5 5.5 3.5 10l4 4.5V5.5Z' } },
      { tag: 'path', attrs: { d: 'M12.5 5.5 16.5 10l-4 4.5V5.5Z' } },
    ],
    options,
  );
}

export function createFlipVerticalIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M3 10h2M9 10h2M15 10h2' } },
      { tag: 'path', attrs: { d: 'M5.5 7.5 10 3.5l4.5 4H5.5Z' } },
      { tag: 'path', attrs: { d: 'M5.5 12.5 10 16.5l4.5-4H5.5Z' } },
    ],
    options,
  );
}

export function createUndoIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M4.5 8.5h8a4.25 4.25 0 1 1 0 8.5H9.5' } },
      { tag: 'path', attrs: { d: 'M7.5 5.5 4.5 8.5l3 3' } },
    ],
    options,
  );
}

export function createRedoIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'path', attrs: { d: 'M15.5 8.5h-8a4.25 4.25 0 1 0 0 8.5h3' } },
      { tag: 'path', attrs: { d: 'm12.5 5.5 3 3-3 3' } },
    ],
    options,
  );
}

export function createLockIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '4.5', y: '9', width: '11', height: '8', rx: '2' } },
      { tag: 'path', attrs: { d: 'M7 9V6.5a3 3 0 0 1 6 0V9' } },
    ],
    options,
  );
}

export function createUnlockIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '4.5', y: '9', width: '11', height: '8', rx: '2' } },
      { tag: 'path', attrs: { d: 'M7 9V6.5a3 3 0 0 1 5.6-1.5' } },
    ],
    options,
  );
}

export function createTrashIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      {
        tag: 'path',
        attrs: {
          d: 'M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 5.5l.7 10a1.5 1.5 0 0 0 1.5 1.5h4.6a1.5 1.5 0 0 0 1.5-1.5l.7-10M8.5 9v5M11.5 9v5',
        },
      },
    ],
    options,
  );
}

export function createCloseIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [{ tag: 'path', attrs: { d: 'm5 5 10 10M15 5 5 15' } }],
    options,
  );
}

export function createSearchIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'circle', attrs: { cx: '8.75', cy: '8.75', r: '4.75' } },
      { tag: 'path', attrs: { d: 'm12.25 12.25 4 4' } },
    ],
    options,
  );
}

export function createArrowUpIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [{ tag: 'path', attrs: { d: 'M10 15.5v-11M5.5 9 10 4.5 14.5 9' } }],
    options,
  );
}

export function createArrowDownIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [{ tag: 'path', attrs: { d: 'M10 4.5v11M5.5 11 10 15.5 14.5 11' } }],
    options,
  );
}

export function createGripIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [{ tag: 'path', attrs: { d: 'M6 6.5h8M6 10h8M6 13.5h8' } }],
    options,
  );
}

export function createPlusIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [{ tag: 'path', attrs: { d: 'M10 4.5v11M4.5 10h11' } }],
    options,
  );
}

export function createExtractIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      {
        tag: 'path',
        attrs: { d: 'M10.5 3.5H6A1.5 1.5 0 0 0 4.5 5v10A1.5 1.5 0 0 0 6 16.5h8a1.5 1.5 0 0 0 1.5-1.5v-4.5' },
      },
      { tag: 'path', attrs: { d: 'M10.5 9.5 16.5 3.5M12.5 3.5h4v4' } },
    ],
    options,
  );
}

export function createCopyIcon(options?: IconOptions): SVGSVGElement {
  return createSvg(
    [
      { tag: 'rect', attrs: { x: '7', y: '7', width: '9.5', height: '9.5', rx: '1.5' } },
      { tag: 'path', attrs: { d: 'M13 7V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v6.5A1.5 1.5 0 0 0 5 13h2' } },
    ],
    options,
  );
}
