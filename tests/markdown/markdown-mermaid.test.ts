import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMermaidBlocksToImages } from '../../src/operations/markdown/markdown-mermaid.ts';
import type { PdfBlock } from '../../src/operations/markdown/markdown-types.ts';

test('renderMermaidBlocksToImages leaves non-Mermaid documents untouched', async () => {
  const blocks: PdfBlock[] = [
    { kind: 'heading', level: 1, spans: [{ text: 'Title' }] },
    { kind: 'code', language: 'ts', text: 'const x = 1;' },
  ];
  let called = false;
  const outcome = await renderMermaidBlocksToImages(blocks, {
    backgroundColor: '#FFFFFF',
    isDark: false,
    renderDiagram: async () => {
      called = true;
      return 'data:image/png;base64,AAAA';
    },
  });

  assert.equal(called, false);
  assert.equal(outcome.renderedCount, 0);
  assert.equal(outcome.failedCount, 0);
  assert.deepEqual(outcome.blocks, blocks);
  assert.notEqual(outcome.blocks, blocks);
});

test('renderMermaidBlocksToImages replaces mermaid fences with rasterized images', async () => {
  const blocks: PdfBlock[] = [
    { kind: 'heading', level: 2, spans: [{ text: 'Flow' }] },
    { kind: 'code', language: 'Mermaid', text: 'graph TD\n  A --> B' },
    { kind: 'code', language: 'js', text: 'console.log(1)' },
    { kind: 'code', language: 'mermaid', text: 'sequenceDiagram\n  A->>B: Hi' },
  ];
  const contexts: Array<{ index: number; isDark: boolean; backgroundColor: string }> = [];
  const outcome = await renderMermaidBlocksToImages(blocks, {
    backgroundColor: '#141311',
    isDark: true,
    renderDiagram: async (_code, context) => {
      contexts.push(context);
      return `data:image/png;base64,DIAGRAM${contexts.length}`;
    },
  });

  assert.equal(outcome.renderedCount, 2);
  assert.equal(outcome.failedCount, 0);
  assert.equal(outcome.blocks.length, 4);
  assert.equal(outcome.blocks[0]?.kind, 'heading');
  assert.deepEqual(outcome.blocks[1], {
    kind: 'image',
    alt: 'Mermaid diagram',
    src: 'data:image/png;base64,DIAGRAM1',
  });
  assert.equal(outcome.blocks[2]?.kind, 'code');
  assert.deepEqual(outcome.blocks[3], {
    kind: 'image',
    alt: 'Mermaid diagram',
    src: 'data:image/png;base64,DIAGRAM2',
  });
  assert.deepEqual(contexts, [
    { index: 1, isDark: true, backgroundColor: '#141311' },
    { index: 3, isDark: true, backgroundColor: '#141311' },
  ]);
});

test('renderMermaidBlocksToImages keeps the code block when rendering fails or is empty', async () => {
  const failing: PdfBlock = { kind: 'code', language: 'mermaid', text: 'graph TD\n  X --> Y' };
  const empty: PdfBlock = { kind: 'code', language: 'mermaid', text: '   ' };
  let renderCalls = 0;

  const outcome = await renderMermaidBlocksToImages([failing, empty], {
    backgroundColor: '#FFFFFF',
    isDark: false,
    renderDiagram: async () => {
      renderCalls += 1;
      throw new Error('syntax error');
    },
  });

  assert.equal(renderCalls, 1);
  assert.equal(outcome.renderedCount, 0);
  assert.equal(outcome.failedCount, 2);
  assert.deepEqual(outcome.blocks, [failing, empty]);
});
