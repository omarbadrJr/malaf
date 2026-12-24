import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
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
  assert.equal(parsed.getCreator(), 'Vite-File');
  assert.equal(parsed.getProducer(), 'Vite-File (vite-file.omarbadr.tech)');
  assert.equal(Math.round(parsed.getPage(0).getWidth()), 595);
});

test('renderPdfBlocksToPdf paginates long documents across Letter pages cleanly and skips unsafe HTML/external images', async () => {
  const repeatedParagraphs = Array.from(
    { length: 65 },
    (_, i) => `Paragraph ${i + 1}: **Bold item** with *italic text* and unicode arrow → test.`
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
  assert.equal(xObjects.keys().length, 1);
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
