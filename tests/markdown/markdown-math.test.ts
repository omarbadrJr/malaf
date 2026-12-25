import assert from 'node:assert/strict';
import test from 'node:test';
import { lexMarkdownTokens, parseMarkdownRawHtml } from '../../src/operations/markdown/markdown-engine.ts';
import {
  hasMathContent,
  parseMathSvgMetrics,
  renderMathInPdfBlocks,
  renderTexToSvg,
} from '../../src/operations/markdown/markdown-math.ts';
import { markdownTokensToPdfBlocks } from '../../src/operations/markdown/markdown-to-pdf.ts';
import type { PdfBlock } from '../../src/operations/markdown/markdown-types.ts';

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
    '$HOME/$PATH',
    '${foo}/${bar}',
    '$5/$free',
    '$5-$x',
    '$5—$ten',
    '$50 each, $60 total',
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

test('lexMarkdownTokens with math:true accepts numeric coefficient math and preserves indented matrices', async () => {
  const inlineTokens = await lexMarkdownTokens('Terms $2 x$, $3 n + 1$, and $1.5 a$.', { math: true });
  const inlineBlocks = markdownTokensToPdfBlocks(inlineTokens);
  assert.equal(inlineBlocks[0]?.kind, 'paragraph');
  assert.deepEqual(
    inlineBlocks[0].spans.filter((s) => s.math).map((s) => s.text),
    ['2 x', '3 n + 1', '1.5 a']
  );

  const matrixMd = [
    '$$',
    '\\begin{pmatrix}',
    '  1 & 2 \\\\',
    '  3 & 4',
    '\\end{pmatrix}',
    '$$',
  ].join('\n');
  const matrixBlocks = markdownTokensToPdfBlocks(await lexMarkdownTokens(matrixMd, { math: true }));
  assert.equal(matrixBlocks.length, 1);
  assert.equal(matrixBlocks[0]?.kind, 'math');
  assert.ok(!matrixBlocks[0].tex.includes('```'), `Indented matrix corrupted: ${matrixBlocks[0].tex}`);

  const unclosedMd = '$$\nbroken start\n\nNormal paragraph.\n\n$$\na + b\n$$';
  const unclosedBlocks = markdownTokensToPdfBlocks(await lexMarkdownTokens(unclosedMd, { math: true }));
  assert.ok(unclosedBlocks.some((b) => b.kind === 'paragraph'));
  assert.deepEqual(unclosedBlocks[unclosedBlocks.length - 1], { kind: 'math', tex: 'a + b' });

  const escapedSingle = markdownTokensToPdfBlocks(
    await lexMarkdownTokens('$$\\$5 + x$$', { math: true })
  );
  assert.deepEqual(escapedSingle, [{ kind: 'math', tex: '\\$5 + x' }]);
});

test('renderTexToSvg handles latin accents, shapes, unimported chunks, labels, and maxMacros cleanly', async () => {
  const unhandled: unknown[] = [];
  const onRejection = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onRejection);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('NETWORK FORBIDDEN');
  };
  try {
    const cafe = await renderTexToSvg('\\text{café naïve über}', false);
    assert.ok(cafe && cafe.svg.includes('<path'), 'Expected accented latin text to render');

    const check = await renderTexToSvg('\\checkmark + \\spadesuit', false);
    assert.ok(check && check.svg.includes('<path'), 'Expected \\checkmark and \\spadesuit to render');

    // Unimported chunk (cyrillic): must not emit unhandled rejections or crash on 1st or 2nd call.
    await renderTexToSvg('\\text{привет}', false);
    await renderTexToSvg('\\text{привет}', false);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(unhandled.length, 0, `Unexpected unhandled rejections: ${String(unhandled[0])}`);

    // Repeated labels must not fail on second render.
    const labeled = '\\begin{equation}\\label{eq1} x = 1 \\end{equation}';
    assert.ok(await renderTexToSvg(labeled, true));
    assert.ok(await renderTexToSvg(labeled, true));

    // Recursive macro via DeclareMathOperator exercises maxMacros cap (AmsConfiguration).
    assert.equal(await renderTexToSvg('\\DeclareMathOperator{\\boom}{\\boom}\\boom', false), null);
  } finally {
    globalThis.fetch = originalFetch;
    process.off('unhandledRejection', onRejection);
  }
});

test('parseMarkdownRawHtml defaults to math:false so editor/HTML output stays unchanged', async () => {
  const html = await parseMarkdownRawHtml('Value $x_{1}$');
  assert.ok(!html.includes('language-math'));

  const mathHtml = await parseMarkdownRawHtml('Value $x_{1}$', { math: true });
  assert.ok(mathHtml.includes('<code class="language-math">x_{1}</code>'));
});

test('hasMathContent detects display math and inline math spans across all block types', () => {
  assert.equal(hasMathContent([{ kind: 'paragraph', spans: [{ text: 'plain' }] }]), false);
  assert.equal(hasMathContent([{ kind: 'math', tex: 'x^2' }]), true);
  assert.equal(
    hasMathContent([{ kind: 'heading', level: 2, spans: [{ text: 'x', math: true }] }]),
    true
  );
  assert.equal(
    hasMathContent([{ kind: 'blockquote', spans: [{ text: 'x', math: true }] }]),
    true
  );
  assert.equal(
    hasMathContent([
      {
        kind: 'list',
        ordered: false,
        items: [{ marker: '•', spans: [], children: [{ marker: '•', spans: [{ text: 'x', math: true }], children: [] }] }],
      },
    ]),
    true
  );
  assert.equal(
    hasMathContent([{ kind: 'table', headers: [[{ text: 'x', math: true }]], rows: [] }]),
    true
  );
});

test('parseMathSvgMetrics parses ex dimensions and vertical alignment cleanly', () => {
  const parsed = parseMathSvgMetrics(
    '<svg style="vertical-align: -1.432ex;" xmlns="http://www.w3.org/2000/svg" width="2.99ex" height="3.843ex" viewBox="0 -1155 1432 1841"><path d="M0 0"/></svg>'
  );
  assert.ok(parsed);
  assert.equal(parsed.widthEx, 2.99);
  assert.equal(parsed.heightEx, 3.843);
  assert.equal(parsed.valignEx, -1.432);
  assert.equal(parseMathSvgMetrics('<svg></svg>'), null);
  assert.equal(parseMathSvgMetrics('not an svg'), null);
});

test('renderTexToSvg renders LaTeX offline with zero network calls and rejects invalid or macro-bomb input', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('NETWORK FORBIDDEN');
  };
  try {
    for (const tex of [
      '\\frac{x_{1}}{2}',
      '\\sum_{i=1}^{n} x_{i} \\in \\mathbb{R}',
      '\\mathcal{O}(n \\log n)',
      '\\begin{pmatrix}1 & 2 \\\\ 3 & 4\\end{pmatrix}',
    ]) {
      const rendered = await renderTexToSvg(tex, tex.includes('sum') || tex.includes('pmatrix'));
      assert.ok(rendered, `Expected SVG output for ${tex}`);
      assert.ok(rendered.svg.includes('<path'), `Expected <path> in ${tex}`);
      assert.ok(!rendered.svg.includes('<use'), `Unexpected <use> reference in ${tex}`);
      assert.ok(
        !/https?:\/\//.test(rendered.svg.replaceAll('http://www.w3.org/2000/svg', '')),
        `Unexpected external URL in ${tex}`
      );
      assert.ok(rendered.widthEx > 0 && Number.isFinite(rendered.widthEx));
      assert.ok(rendered.heightEx > 0 && Number.isFinite(rendered.heightEx));
    }

    const frac = await renderTexToSvg('\\frac{x_{1}}{2}', false);
    assert.ok(frac && frac.valignEx <= 0);

    assert.equal(await renderTexToSvg('   ', false), null);
    assert.equal(await renderTexToSvg('\\frac{1}{', false), null);
    assert.equal(await renderTexToSvg('\\def\\a{\\a}\\a', false), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('renderMathInPdfBlocks skips non-math docs, caches duplicates, applies block colors, and handles failures', async () => {
  const plain: PdfBlock[] = [{ kind: 'paragraph', spans: [{ text: 'No math here' }] }];
  let svgCalls = 0;
  let rasterCalls = 0;

  const skipped = await renderMathInPdfBlocks(plain, {
    baseFontSize: 11,
    primaryColorHex: '#151821',
    mutedColorHex: '#525866',
    linkColorHex: '#2248E6',
    renderSvg: async () => {
      svgCalls += 1;
      return null;
    },
    rasterizeSvg: async () => {
      rasterCalls += 1;
      return null;
    },
  });
  assert.equal(svgCalls, 0);
  assert.equal(rasterCalls, 0);
  assert.equal(skipped.renderedCount, 0);
  assert.equal(skipped.failedCount, 0);

  const colorsSeen: string[] = [];
  const docBlocks: PdfBlock[] = [
    {
      kind: 'paragraph',
      spans: [
        { text: 'x_{1}', math: true },
        { text: ' and ' },
        { text: 'x_{1}', math: true },
      ],
    },
    { kind: 'blockquote', spans: [{ text: 'x_{1}', math: true }] },
    { kind: 'paragraph', spans: [{ text: 'x_{1}', math: true, link: true, href: '#eq' }] },
    { kind: 'math', tex: '\\bad' },
  ];
  const outcome = await renderMathInPdfBlocks(docBlocks, {
    baseFontSize: 11,
    primaryColorHex: '#151821',
    mutedColorHex: '#525866',
    linkColorHex: '#2248E6',
    renderSvg: async (tex) => {
      svgCalls += 1;
      if (tex === '\\bad') throw new Error('TeX error');
      return {
        svg: '<svg width="2ex" height="2ex" style="vertical-align: -0.5ex;"><path d="M0 0"/></svg>',
        widthEx: 2,
        heightEx: 2,
        valignEx: -0.5,
      };
    },
    rasterizeSvg: async (_svg, _w, _h, colorHex) => {
      rasterCalls += 1;
      colorsSeen.push(colorHex);
      return new Uint8Array([1, 2, 3]);
    },
  });

  // x_{1} SVG is rendered once and cached across colors; \bad is attempted once.
  assert.equal(svgCalls, 2);
  assert.equal(rasterCalls, 3);
  assert.deepEqual(colorsSeen, ['#151821', '#525866', '#2248E6']);
  assert.equal(outcome.renderedCount, 4);
  assert.equal(outcome.failedCount, 1);

  const firstPara = outcome.blocks[0];
  assert.equal(firstPara?.kind, 'paragraph');
  assert.ok(firstPara.spans[0]?.mathImage);
  assert.equal(firstPara.spans[0]?.mathImage?.bytes, firstPara.spans[2]?.mathImage?.bytes);

  const badBlock = outcome.blocks[3];
  assert.equal(badBlock?.kind, 'math');
  assert.equal(badBlock.image, undefined);
});
