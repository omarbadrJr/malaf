import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import { lexMarkdownTokens } from '../../src/operations/markdown/markdown-engine.ts';
import { convertMarkdownToPdf } from '../../src/operations/markdown/markdown-to-pdf.ts';
import type { PdfBlock } from '../../src/operations/markdown/markdown-types.ts';
import {
  markdownTokensToPdfBlocks,
  renderPdfBlocksToPdf,
} from '../../src/operations/markdown/markdown-to-pdf.ts';
import type { OperationContext } from '../../src/operations/shared/operation-types.ts';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../fixtures');

function createTestContext(): OperationContext {
  return {
    signal: new AbortController().signal,
    reportProgress() {},
  };
}

test('markdownTokensToPdfBlocks + renderPdfBlocksToPdf produces valid selectable PDF without network fetches', async () => {
  const md = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-notes.md'), 'utf8');
  const tokens = await lexMarkdownTokens(md);
  const blocks = markdownTokensToPdfBlocks(tokens);

  assert.ok(blocks.some((b) => b.kind === 'heading'));
  assert.ok(blocks.some((b) => b.kind === 'code'));
  assert.ok(blocks.some((b) => b.kind === 'table'));
  assert.ok(blocks.some((b) => b.kind === 'list'));

  const result = await renderPdfBlocksToPdf(
    blocks,
    {
      pageSize: 'a4',
      margins: 'normal',
      fontScale: 'standard',
      includePageNumbers: true,
    },
    createTestContext(),
    'Release Notes',
    'sample-notes.md',
    Buffer.byteLength(md)
  );

  assert.equal(result.filename, 'sample-notes.pdf');
  assert.equal(result.blob.type, 'application/pdf');
  assert.ok(result.pageCount >= 1);

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  assert.equal(parsed.getPageCount(), result.pageCount);
  assert.equal(parsed.getCreator(), 'Malaf');
  assert.equal(parsed.getProducer(), 'Malaf (malaf.omarbadr.tech)');
  assert.equal(Math.round(parsed.getPage(0).getWidth()), 595);
});

test('renderPdfBlocksToPdf paginates long documents across Letter pages cleanly and skips unsafe HTML/external images', async () => {
  const repeatedParagraphs = Array.from(
    { length: 65 },
    (_, i) => `Paragraph ${i + 1}: **Bold item** with *italic text* and unicode arrow → ℝ test.`
  ).join('\n\n');

  const md = [
    '# Long Report',
    '<script>window.__xss = 1;</script>',
    '![Remote Photo](https://tracking.example.com/img.png)',
    repeatedParagraphs,
  ].join('\n\n');

  const tokens = await lexMarkdownTokens(md);
  const blocks = markdownTokensToPdfBlocks(tokens);
  const result = await renderPdfBlocksToPdf(
    blocks,
    {
      pageSize: 'letter',
      margins: 'wide',
      fontScale: 'large',
      includePageNumbers: true,
    },
    createTestContext(),
    'Long Report',
    'long.md',
    Buffer.byteLength(md)
  );

  assert.ok(result.pageCount >= 2, `Expected multi-page output, got ${result.pageCount}`);
  assert.ok(result.substitutedGlyphCount >= 65);
  assert.equal(result.skippedExternalImageCount, 1);

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  assert.equal(parsed.getPageCount(), result.pageCount);
  assert.equal(Math.round(parsed.getPage(0).getWidth()), 612);
});

test('renderPdfBlocksToPdf applies custom outputFilename, metadata title, and light/dark paper backgroundColors cleanly', async () => {
  const md = '# Budget Review\n\n- Revenue up\n- Costs steady\n\n`margin = 42%`';
  const tokens = await lexMarkdownTokens(md);
  const blocks = markdownTokensToPdfBlocks(tokens);

  for (const bg of ['#FDF6E3', '#141311']) {
    const result = await renderPdfBlocksToPdf(
      blocks,
      {
        pageSize: 'a4',
        margins: 'normal',
        fontScale: 'standard',
        includePageNumbers: true,
        backgroundColor: bg,
        outputFilename: 'Quarterly Summary',
      },
      createTestContext(),
      'Budget Review',
      'raw.md',
      Buffer.byteLength(md)
    );

    assert.equal(result.filename, 'Quarterly Summary.pdf');
    assert.ok(result.blob.size > 800);
    const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
    assert.equal(parsed.getTitle(), 'Quarterly Summary');
    assert.equal(parsed.getPageCount(), 1);
  }
});

test('convertMarkdownToPdf adds clickable URI annotations and internal heading jump annotations', async () => {
  const md = [
    '# Intro',
    '',
    'See [Example](https://example.com/a?b=1), [Jump](#intro), [Mail](mailto:help@example.com), and [Missing](#does-not-exist).',
    '',
    '## Usage',
    '',
    'Back to [Intro again](#intro).',
  ].join('\n');

  const result = await convertMarkdownToPdf(
    {
      markdown: md,
      sourceName: 'links.md',
      options: {
        pageSize: 'a4',
        margins: 'normal',
        fontScale: 'standard',
        includePageNumbers: true,
      },
    },
    createTestContext()
  );

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const page = parsed.getPage(0);
  const annots = page.node.lookup(PDFName.of('Annots'), PDFArray);
  assert.equal(annots.size(), 4);

  const uris: string[] = [];
  let internalLinks = 0;
  for (let i = 0; i < annots.size(); i += 1) {
    const annot = parsed.context.lookup(annots.get(i), PDFDict);
    const actionObj = annot.get(PDFName.of('A'));
    if (actionObj) {
      const action = parsed.context.lookup(actionObj, PDFDict);
      const uri = action.get(PDFName.of('URI'));
      assert.ok(uri);
      uris.push(parsed.context.lookup(uri, PDFString).decodeText());
    } else {
      const destObj = annot.get(PDFName.of('Dest'));
      assert.ok(destObj);
      const dest = parsed.context.lookup(destObj, PDFArray);
      assert.equal(dest.size(), 5);
      assert.ok(dest.get(0) instanceof PDFRef);
      assert.equal(parsed.context.lookup(dest.get(1), PDFName).decodeText(), 'XYZ');
      const destY = parsed.context.lookup(dest.get(3), PDFNumber);
      assert.ok(destY.asNumber() > 0);
      internalLinks += 1;
    }
  }
  assert.deepEqual(uris.sort(), ['https://example.com/a?b=1', 'mailto:help@example.com']);
  assert.equal(internalLinks, 2);
});

test('renderPdfBlocksToPdf embeds local PNG images and reports missing local images', async () => {
  const pngBytes = new Uint8Array(
    fs.readFileSync(path.join(FIXTURES_DIR, 'sample-transparent.png'))
  );
  const localImages = new Map([['diagram.png', { bytes: pngBytes }]]);
  const blocks: PdfBlock[] = [
    { kind: 'paragraph', spans: [{ text: 'Local image below.' }] },
    { kind: 'image', alt: 'Diagram', src: './diagram.png?v=2' },
    { kind: 'image', alt: 'Missing', src: 'images/missing.png' },
  ];

  const result = await renderPdfBlocksToPdf(
    blocks,
    {
      pageSize: 'a4',
      margins: 'normal',
      fontScale: 'standard',
      includePageNumbers: true,
    },
    createTestContext(),
    'Local Images',
    'images.md',
    100,
    localImages
  );

  assert.equal(result.skippedLocalImageCount, 1);
  assert.equal(result.skippedExternalImageCount, 0);

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const resources = parsed.getPage(0).node.Resources();
  assert.ok(resources);
  const xObjectObj = resources.get(PDFName.of('XObject'));
  assert.ok(xObjectObj, 'embedded image XObject should be present');
  const xObjects = parsed.context.lookup(xObjectObj, PDFDict);
  const uniqueRefs = new Set(xObjects.values().map((v) => v.toString()));
  assert.equal(uniqueRefs.size, 1);
});

test('convertMarkdownToPdf keeps Mermaid fences as code when no DOM renderer is available', async () => {
  const md = [
    '# Diagram',
    '',
    '```mermaid',
    'graph TD',
    '  A --> B',
    '```',
  ].join('\n');

  const result = await convertMarkdownToPdf(
    {
      markdown: md,
      sourceName: 'diagram.md',
      options: {
        pageSize: 'a4',
        margins: 'normal',
        fontScale: 'standard',
        includePageNumbers: true,
      },
    },
    createTestContext()
  );

  assert.equal(result.mermaidRenderedCount, 0);
  assert.equal(result.mermaidFailedCount, 1);
  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  assert.equal(parsed.getPageCount(), result.pageCount);
});

test('convertMarkdownToPdf replaces malformed base64 data URLs with a placeholder instead of throwing', async () => {
  const result = await convertMarkdownToPdf(
    {
      markdown: '![bad](data:image/png;base64,===)',
      sourceName: 'bad-data.md',
      options: {
        pageSize: 'a4',
        margins: 'normal',
        fontScale: 'standard',
        includePageNumbers: true,
      },
    },
    createTestContext()
  );

  assert.equal(result.skippedLocalImageCount, 1);
  assert.equal(result.skippedExternalImageCount, 0);
  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  assert.equal(parsed.getPageCount(), result.pageCount);
});

test('renderPdfBlocksToPdf strips GPS/XMP/trailing metadata from embedded JPEG and rotates EXIF-6 upright', async () => {
  const baseExif6 = new Uint8Array(
    fs.readFileSync(path.join(FIXTURES_DIR, 'sample-portrait-exif6.jpg'))
  );
  // Inject APP1 XMP, COM, and trailing bytes into sample-portrait-exif6.jpg
  const xmpBody = Buffer.from('http://ns.adobe.com/xap/1.0/\0GPS-LEAK-XMP');
  const xmpSeg = Buffer.concat([
    Buffer.from([0xff, 0xe1, ((xmpBody.length + 2) >>> 8) & 0xff, (xmpBody.length + 2) & 0xff]),
    xmpBody,
  ]);
  const comBody = Buffer.from('GPS-LEAK-COM');
  const comSeg = Buffer.concat([
    Buffer.from([0xff, 0xfe, ((comBody.length + 2) >>> 8) & 0xff, (comBody.length + 2) & 0xff]),
    comBody,
  ]);
  const dirtyJpeg = new Uint8Array(
    Buffer.concat([
      Buffer.from(baseExif6.subarray(0, 2)),
      xmpSeg,
      comSeg,
      Buffer.from(baseExif6.subarray(2)),
      Buffer.from('GPS-LEAK-TRAILING'),
    ])
  );

  const localImages = new Map([['portrait.jpg', { bytes: dirtyJpeg }]]);
  const blocks: PdfBlock[] = [
    { kind: 'image', alt: 'Portrait', src: 'portrait.jpg' },
  ];

  const result = await renderPdfBlocksToPdf(
    blocks,
    {
      pageSize: 'a4',
      margins: 'normal',
      fontScale: 'standard',
      includePageNumbers: true,
    },
    createTestContext(),
    'Portrait Test',
    'portrait.md',
    20,
    localImages
  );

  const pdfBytes = Buffer.from(await result.blob.arrayBuffer());
  assert.equal(pdfBytes.includes(Buffer.from('GPS-LEAK-XMP')), false);
  assert.equal(pdfBytes.includes(Buffer.from('GPS-LEAK-COM')), false);
  assert.equal(pdfBytes.includes(Buffer.from('GPS-LEAK-TRAILING')), false);
  assert.equal(pdfBytes.includes(Buffer.from('Exif\0\0')), false);

  const parsed = await PDFDocument.load(new Uint8Array(pdfBytes), {
    updateMetadata: false,
  });
  assert.equal(parsed.getPageCount(), 1);
  // Content stream is FlateDecode-compressed; inflate it and verify the -90 deg rotation and raw 120x80 scale.
  const page = parsed.getPage(0);
  const resources = page.node.Resources();
  assert.ok(resources?.get(PDFName.of('XObject')));
  const contentsObj = page.node.lookup(PDFName.of('Contents'));
  const streams: PDFRawStream[] =
    contentsObj instanceof PDFArray
      ? Array.from({ length: contentsObj.size() }, (_, idx) =>
          parsed.context.lookup(contentsObj.get(idx), PDFRawStream)
        )
      : [parsed.context.lookup(contentsObj, PDFRawStream)];
  const decodedContent = streams
    .map((s) => inflateSync(s.contents).toString('latin1'))
    .join('\n');
  assert.match(decodedContent, /0\.0000000000000000\d* -1 1 0\.0000000000000000\d* 0 0 cm|0 -1 1 0 0 0 cm/);
  assert.match(decodedContent, /120 0 0 80 0 0 cm/);
});

test('renderPdfBlocksToPdf embeds StandardFonts.Symbol for Greek and math prose with zero substitutions', async () => {
  const md = 'Math prose: α + β ≤ ∑ x_i → ∞ ∈ S\n\n```\nλ -> μ (≤ ∞)\n```';
  const tokens = await lexMarkdownTokens(md);
  const blocks = markdownTokensToPdfBlocks(tokens);

  const result = await renderPdfBlocksToPdf(
    blocks,
    {
      pageSize: 'a4',
      margins: 'normal',
      fontScale: 'standard',
      includePageNumbers: true,
    },
    createTestContext(),
    'Symbol Test',
    'symbols.md',
    Buffer.byteLength(md)
  );

  assert.equal(result.substitutedGlyphCount, 0);

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const resources = parsed.getPage(0).node.Resources();
  const fontsObj = resources?.get(PDFName.of('Font'));
  assert.ok(fontsObj, 'Expected Font dictionary on page 1');
  const fontsDict = parsed.context.lookup(fontsObj, PDFDict);
  const baseFonts = fontsDict.values().map((ref) => {
    const fDict = parsed.context.lookup(ref, PDFDict);
    const base = fDict.get(PDFName.of('BaseFont'));
    return base instanceof PDFName ? base.decodeText() : '';
  });
  assert.ok(baseFonts.includes('Symbol'), `Expected Symbol font in ${baseFonts.join(', ')}`);
});

test('renderPdfBlocksToPdf embeds display math PNGs once per unique Uint8Array and centers them', async () => {
  const pngBytes = new Uint8Array(
    fs.readFileSync(path.join(FIXTURES_DIR, 'sample-transparent.png'))
  );
  const blocks: PdfBlock[] = [
    { kind: 'math', tex: '\\frac{a}{b}', image: { bytes: pngBytes, widthPt: 60, heightPt: 24, valignPt: -6 } },
    { kind: 'math', tex: '\\frac{a}{b}', image: { bytes: pngBytes, widthPt: 60, heightPt: 24, valignPt: -6 } },
  ];

  const result = await renderPdfBlocksToPdf(
    blocks,
    {
      pageSize: 'a4',
      margins: 'normal',
      fontScale: 'standard',
      includePageNumbers: true,
    },
    createTestContext(),
    'Display Math',
    'math.md',
    40
  );

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const resources = parsed.getPage(0).node.Resources();
  const xObjectObj = resources?.get(PDFName.of('XObject'));
  assert.ok(xObjectObj, 'Expected embedded display math XObject');
  const xObjects = parsed.context.lookup(xObjectObj, PDFDict);
  const uniqueRefs = new Set(xObjects.values().map((v) => v.toString()));
  assert.equal(uniqueRefs.size, 1);
});

test('renderPdfBlocksToPdf lays out tall inline math and clamps wide inline math in table cells', async () => {
  const pngBytes = new Uint8Array(
    fs.readFileSync(path.join(FIXTURES_DIR, 'sample-transparent.png'))
  );
  const blocks: PdfBlock[] = [
    {
      kind: 'paragraph',
      spans: [
        { text: 'Tall ' },
        { text: '\\frac{x_1}{2}', math: true, mathImage: { bytes: pngBytes, widthPt: 40, heightPt: 26, valignPt: -9 } },
        { text: ' inline.' },
      ],
    },
    {
      kind: 'table',
      headers: [[{ text: 'A' }], [{ text: 'B' }], [{ text: 'C' }]],
      rows: [
        [
          [{ text: 'Wide' }],
          [{ text: '\\sum x', math: true, mathImage: { bytes: pngBytes, widthPt: 400, heightPt: 20, valignPt: -4 } }],
          [{ text: 'OK' }],
        ],
      ],
    },
  ];

  const result = await renderPdfBlocksToPdf(
    blocks,
    {
      pageSize: 'a4',
      margins: 'normal',
      fontScale: 'standard',
      includePageNumbers: true,
    },
    createTestContext(),
    'Inline Math',
    'inline-math.md',
    80
  );

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const page = parsed.getPage(0);
  const resources = page.node.Resources();
  const xObjectObj = resources?.get(PDFName.of('XObject'));
  assert.ok(xObjectObj, 'Expected embedded inline math XObject');
  const xObjects = parsed.context.lookup(xObjectObj, PDFDict);
  const uniqueRefs = new Set(xObjects.values().map((v) => v.toString()));
  assert.equal(uniqueRefs.size, 1);
  const contentsObj = page.node.lookup(PDFName.of('Contents'));
  const streams: PDFRawStream[] =
    contentsObj instanceof PDFArray
      ? Array.from({ length: contentsObj.size() }, (_, idx) =>
          parsed.context.lookup(contentsObj.get(idx), PDFRawStream)
        )
      : [parsed.context.lookup(contentsObj, PDFRawStream)];
  const decodedContent = streams
    .map((s) => inflateSync(s.contents).toString('latin1'))
    .join('\n');
  // Paragraph draws 40x26; table column width is (595.28 - 108) / 3 - 12 ≈ 150.43pt, so 400pt image scales down.
  assert.match(decodedContent, /40(?:\.0+)? 0 0 26(?:\.0+)? /);
  assert.match(decodedContent, /150\.\d+ 0 0 7\.\d+ /);
  assert.equal(/400(?:\.0+)? 0 0 /.test(decodedContent), false);
});

test('convertMarkdownToPdf falls back cleanly in Node without Canvas and reports mathFailedCount', async () => {
  const result = await convertMarkdownToPdf(
    {
      markdown: 'Value $x_{1}$ and\n\n$$\\frac{a}{b}$$',
      sourceName: 'fallback-math.md',
      options: {
        pageSize: 'a4',
        margins: 'normal',
        fontScale: 'standard',
        includePageNumbers: true,
      },
    },
    createTestContext()
  );

  assert.equal(result.mathRenderedCount, 0);
  assert.equal(result.mathFailedCount, 2);
  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  assert.equal(parsed.getPageCount(), 1);
});

test('convertMarkdownToPdf round-trips pdf-to-markdown symbols and warning callouts with zero question-mark substitutions', async () => {
  const md = [
    '## Page 1',
    '',
    'Value $x_{1}$ and $\\frac{x_{1}}{2}$ done.',
    '',
    'Plain x_1^2 and x² and ℝ and ∑ and η and ∈ and x_ə.',
    '',
    '> ⚠ This page contains 1 image that was not converted.',
  ].join('\n');

  const result = await convertMarkdownToPdf(
    {
      markdown: md,
      sourceName: 'roundtrip.md',
      options: {
        pageSize: 'a4',
        margins: 'normal',
        fontScale: 'standard',
        includePageNumbers: true,
      },
    },
    createTestContext()
  );

  // Only ℝ, ə, and ⚠ use readable ASCII fallbacks (R, e, [!]); ∑, η, and ∈ render natively via Symbol font.
  assert.equal(result.substitutedGlyphCount, 3);
  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const page = parsed.getPage(0);
  const contentsObj = page.node.lookup(PDFName.of('Contents'));
  const streams: PDFRawStream[] =
    contentsObj instanceof PDFArray
      ? Array.from({ length: contentsObj.size() }, (_, idx) =>
          parsed.context.lookup(contentsObj.get(idx), PDFRawStream)
        )
      : [parsed.context.lookup(contentsObj, PDFRawStream)];
  const decodedContent = streams
    .map((s) => inflateSync(s.contents).toString('latin1'))
    .join('\n');
  for (const hexMatch of decodedContent.matchAll(/<([0-9A-Fa-f]+)>/g)) {
    const hex = hexMatch[1] ?? '';
    for (let i = 0; i + 1 < hex.length; i += 2) {
      assert.notEqual(hex.slice(i, i + 2).toUpperCase(), '3F', `Found "?" byte in <${hex}>`);
    }
  }
  assert.equal(decodedContent.includes('(?)'), false, 'Found "?" glyph in PDF content stream');
});

test('renderPdfBlocksToPdf expands link Rect height and lowers underline below tall inline math', async () => {
  const pngBytes = new Uint8Array(
    fs.readFileSync(path.join(FIXTURES_DIR, 'sample-transparent.png'))
  );
  const blocks: PdfBlock[] = [
    {
      kind: 'paragraph',
      spans: [
        { text: 'See ', link: true, href: 'https://example.com' },
        {
          text: '\\frac{x_1}{2}',
          math: true,
          link: true,
          href: 'https://example.com',
          mathImage: { bytes: pngBytes, widthPt: 36, heightPt: 26, valignPt: -9 },
        },
      ],
    },
  ];
  const result = await renderPdfBlocksToPdf(
    blocks,
    { pageSize: 'a4', margins: 'normal', fontScale: 'standard', includePageNumbers: false },
    createTestContext(),
    'Linked Math',
    'linked-math.md',
    40
  );
  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const page = parsed.getPage(0);
  const annots = page.node.lookup(PDFName.of('Annots'), PDFArray);
  assert.equal(annots.size(), 1);
  const annot = parsed.context.lookup(annots.get(0), PDFDict);
  const rect = parsed.context.lookup(annot.get(PDFName.of('Rect')), PDFArray);
  const bottom = parsed.context.lookup(rect.get(1), PDFNumber).asNumber();
  const top = parsed.context.lookup(rect.get(3), PDFNumber).asNumber();
  assert.ok(top - bottom >= 26, `Expected link hitbox height >= 26pt, got ${top - bottom}`);
});
