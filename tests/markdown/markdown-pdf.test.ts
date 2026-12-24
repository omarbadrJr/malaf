import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { lexMarkdownTokens } from '../../src/operations/markdown/markdown-engine.ts';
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

test('renderPdfBlocksToPdf attaches external /URI and internal forward #section /Dest link annotations', async () => {
  const filler = Array.from(
    { length: 42 },
    (_, i) => `Filler line ${i + 1} to push the target heading onto page two cleanly.`
  ).join('\n\n');

  const md = [
    '# Table of Contents',
    'Jump to [Target Section](#target-section) or visit [Vite-File](https://vite-file.omarbadr.tech).',
    filler,
    '## Target Section',
    'Reached destination.',
  ].join('\n\n');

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
    'Table of Contents',
    'toc.md',
    Buffer.byteLength(md)
  );

  assert.ok(result.pageCount >= 2, `Expected >= 2 pages, got ${result.pageCount}`);

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const page0 = parsed.getPage(0);
  const annots = page0.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  assert.ok(annots, 'Expected /Annots array on page 1');

  let foundUri = false;
  let foundDestToLaterPage = false;

  for (let i = 0; i < annots.size(); i += 1) {
    const annot = parsed.context.lookupMaybe(annots.get(i), PDFDict);
    if (!annot) continue;
    const subtype = annot.get(PDFName.of('Subtype'));
    assert.equal(subtype?.toString(), '/Link');

    const action = annot.lookupMaybe(PDFName.of('A'), PDFDict);
    if (action) {
      const s = action.get(PDFName.of('S'));
      const uri = action.lookupMaybe(PDFName.of('URI'), PDFString);
      if (s?.toString() === '/URI' && uri?.decodeText() === 'https://vite-file.omarbadr.tech') {
        foundUri = true;
      }
    }

    const dest = annot.lookupMaybe(PDFName.of('Dest'), PDFArray);
    if (dest && dest.size() >= 4) {
      const targetRef = dest.get(0);
      const fit = dest.get(1);
      if (
        fit?.toString() === '/XYZ' &&
        targetRef?.toString() === parsed.getPage(1).ref.toString()
      ) {
        foundDestToLaterPage = true;
      }
    }
  }

  assert.equal(foundUri, true, 'Expected external /URI /Link annotation on page 1');
  assert.equal(
    foundDestToLaterPage,
    true,
    'Expected internal forward #target-section /Dest /Link annotation targeting page 2'
  );
});

test('renderPdfBlocksToPdf embeds data-URI and localImages PNGs and falls back cleanly on Mermaid in Node', async () => {
  const pngBytes = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-landscape.png'));
  const dataUrl = `data:image/png;base64,${pngBytes.toString('base64')}`;

  const md = [
    '# Assets',
    `![Inline](${dataUrl})`,
    '![Local](./diagram.png)',
    '```mermaid',
    'flowchart LR',
    '  A[Start] --> B[End]',
    '```',
  ].join('\n\n');

  const tokens = await lexMarkdownTokens(md);
  const blocks = markdownTokensToPdfBlocks(tokens, { 'diagram.png': dataUrl });
  const result = await renderPdfBlocksToPdf(
    blocks,
    {
      pageSize: 'a4',
      margins: 'normal',
      fontScale: 'standard',
      includePageNumbers: true,
    },
    createTestContext(),
    'Assets',
    'assets.md',
    Buffer.byteLength(md),
    { 'diagram.png': dataUrl }
  );

  assert.equal(result.skippedExternalImageCount, 0);
  assert.equal(result.mermaidFallbackCount, 1);

  const parsed = await PDFDocument.load(new Uint8Array(await result.blob.arrayBuffer()), {
    updateMetadata: false,
  });
  const resources = parsed.getPage(0).node.lookupMaybe(PDFName.of('Resources'), PDFDict);
  const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  assert.ok(xObjects && xObjects.keys().length >= 2, 'Expected at least 2 embedded /Image XObjects');
});
