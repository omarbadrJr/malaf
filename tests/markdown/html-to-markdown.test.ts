import assert from 'node:assert/strict';
import test from 'node:test';
import { convertSanitizedHtmlToMarkdown } from '../../src/operations/markdown/html-to-markdown.ts';
import type { HtmlBulletMarker } from '../../src/operations/markdown/markdown-types.ts';
import type { OperationContext } from '../../src/operations/shared/operation-types.ts';

function createTestContext(): OperationContext {
  return {
    signal: new AbortController().signal,
    reportProgress() {},
  };
}

test('convertSanitizedHtmlToMarkdown emits plus (+) bullet markers when configured', async () => {
  const html = '<ul><li>First item</li><li>Second item</li></ul>';
  const result = await convertSanitizedHtmlToMarkdown(
    html,
    {
      html,
      sourceName: 'notes.html',
      options: {
        headingStyle: 'atx',
        bulletListMarker: '+',
        codeBlockStyle: 'fenced',
        preserveLinks: true,
      },
    },
    createTestContext()
  );

  assert.match(result.markdown, /^\+\s+First item$/m);
  assert.match(result.markdown, /^\+\s+Second item$/m);
  assert.doesNotMatch(result.markdown, /^[-*]\s+/m);
  assert.equal(result.filename, 'notes.md');
  assert.equal(result.blob.type, 'text/markdown;charset=utf-8');
  assert.equal(result.markdown.trimEnd().split('\n').length, 2);
  assert.equal(result.lineCount, 3); // computeTextStats counts the trailing newline
});

test('convertSanitizedHtmlToMarkdown supports hyphen (-), asterisk (*), and plus (+) bullet markers', async () => {
  const html = '<ul><li>Item</li></ul>';
  const cases: ReadonlyArray<{ marker: HtmlBulletMarker; pattern: RegExp }> = [
    { marker: '-', pattern: /^-\s+Item\n$/ },
    { marker: '*', pattern: /^\*\s+Item\n$/ },
    { marker: '+', pattern: /^\+\s+Item\n$/ },
  ];

  for (const { marker, pattern } of cases) {
    const result = await convertSanitizedHtmlToMarkdown(
      html,
      {
        html,
        sourceName: 'list.html',
        options: {
          headingStyle: 'atx',
          bulletListMarker: marker,
          codeBlockStyle: 'fenced',
          preserveLinks: true,
        },
      },
      createTestContext()
    );

    assert.match(result.markdown, pattern, `Expected ${marker} bullet marker in output`);
  }
});
