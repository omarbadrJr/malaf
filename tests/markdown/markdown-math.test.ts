import assert from 'node:assert/strict';
import test from 'node:test';
import { lexMarkdownTokens, parseMarkdownRawHtml } from '../../src/operations/markdown/markdown-engine.ts';
import { markdownTokensToPdfBlocks } from '../../src/operations/markdown/markdown-to-pdf.ts';

test('lexMarkdownTokens with math:true protects inline underscores and double backslashes', async () => {
  const md = 'Value $x_{1}$ and $(a)_{1} + (b)_{2}$ and matrix $1 & 2 \\\\ 3 & 4$.';
  const tokens = await lexMarkdownTokens(md, { math: true });
  const blocks = markdownTokensToPdfBlocks(tokens);

  assert.equal(blocks.length, 1);
  const para = blocks[0];
  assert.equal(para?.kind, 'paragraph');
  const mathSpans = para.spans.filter((s) => s.math);
  assert.deepEqual(
    mathSpans.map((s) => s.text),
    ['x_{1}', '(a)_{1} + (b)_{2}', '1 & 2 \\\\ 3 & 4']
  );
  assert.ok(!para.spans.some((s) => s.italic), 'Underscores inside math must not italicize');
});

test('lexMarkdownTokens with math:true parses display $$...$$ and fenced ```math blocks', async () => {
  const md = [
    '$$',
    '\\frac{a}{b}',
    '$$',
    '',
    '$$a + b$$',
    '',
    '```math',
    '\\sum_{i=1}^n x_i',
    '```',
  ].join('\n');

  const tokens = await lexMarkdownTokens(md, { math: true });
  const blocks = markdownTokensToPdfBlocks(tokens);

  assert.deepEqual(blocks, [
    { kind: 'math', tex: '\\frac{a}{b}' },
    { kind: 'math', tex: 'a + b' },
    { kind: 'math', tex: '\\sum_{i=1}^n x_i' },
  ]);
});

test('lexMarkdownTokens with math:true leaves currency, cross-paragraph $, escapes, empty $ $, and code spans untouched', async () => {
  const cases = [
    'Total is $5 and tax is $10 (save $2.50).',
    'Price: $5\n\nNext: $10',
    'Literal \\$x\\$ is not math.',
    'Empty $ $ is not math.',
    'Inline code `$x_{1}$` stays code.',
  ];

  for (const md of cases) {
    const tokens = await lexMarkdownTokens(md, { math: true });
    const blocks = markdownTokensToPdfBlocks(tokens);
    const hasMath = blocks.some(
      (b) => b.kind === 'math' || ('spans' in b && b.spans.some((s) => s.math))
    );
    assert.equal(hasMath, false, `Unexpected math parsed in: ${JSON.stringify(md)}`);
  }
});

test('parseMarkdownRawHtml defaults to math:false so editor/HTML output stays unchanged', async () => {
  const html = await parseMarkdownRawHtml('Value $x_{1}$');
  assert.ok(!html.includes('language-math'));

  const mathHtml = await parseMarkdownRawHtml('Value $x_{1}$', { math: true });
  assert.ok(mathHtml.includes('<code class="language-math">x_{1}</code>'));
});
