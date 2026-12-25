import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPdfMarkdown,
  buildPdfMarkdownFilename,
  cleanFormulaAlt,
  collectStructInfo,
  extractPdfPage,
  extractPdfPageText,
  foldPdfText,
  mathMlToLatex,
} from '../../src/operations/pdf/pdf-to-markdown.ts';

test('extractPdfPageText keeps PDF.js text order and line endings while skipping marked content', () => {
  const text = extractPdfPageText([
    { str: 'Course notes ', hasEOL: false },
    { str: 'for students', hasEOL: true },
    { type: 'beginMarkedContent', id: 'artifact-1' },
    { str: 'Page footer', hasEOL: true },
  ]);

  assert.equal(text, 'Course notes for students\nPage footer');
});

test('buildPdfMarkdown keeps original page numbers as Markdown headings', () => {
  const markdown = buildPdfMarkdown([
    'Course notes\nChapter 1',
    '',
    'Chapter 3',
  ]);

  assert.equal(
    markdown,
    '## Page 1\n\nCourse notes\nChapter 1\n\n## Page 3\n\nChapter 3\n'
  );
});

test('buildPdfMarkdown returns empty output when every page has no selectable text', () => {
  assert.equal(buildPdfMarkdown(['', '  ', '\n']), '');
});

test('buildPdfMarkdownFilename replaces the PDF extension and sanitizes unsafe names', () => {
  assert.equal(buildPdfMarkdownFilename('course.notes.PDF'), 'course.notes.md');
  assert.equal(buildPdfMarkdownFilename('   '), 'document.md');
  assert.equal(buildPdfMarkdownFilename('week/one.pdf'), 'week_one.md');
});

test('foldPdfText folds math alphanumeric but keeps x² and ℝ', () => {
  assert.equal(foldPdfText('𝒙𝟏 𝑥² ℝ −∗ඍŋ➢'), 'x1 x² ℝ -*∑η-');
});

test('mathMlToLatex converts subscripts and fractions', () => {
  const xml = '<math><mfrac><mrow><msub><mi>&#x1D465;</mi><mn>1</mn></msub></mrow><mrow><mn>2</mn></mrow></mfrac></math>';
  assert.equal(mathMlToLatex(xml), '\\frac{x_{1}}{2}');
});

test('cleanFormulaAlt makes spoken math readable', () => {
  assert.equal(cleanFormulaAlt('x sub , k plus 1 end subscript equals y'), 'x_{k + 1} = y');
});

test('extractPdfPage uses Formula MathML, drops short artifact footer, warns on images', () => {
  const struct = collectStructInfo({
    role: 'Root',
    children: [{
      role: 'Formula',
      alt: 'x sub 1',
      mathML: '<math><msub><mi>x</mi><mn>1</mn></msub></math>',
      children: [{ type: 'content', id: 'mc1' }],
    }],
  });
  const item = (str: string, x: number, y: number, h = 12) => ({
    str, hasEOL: false, width: str.length * 6, height: h, transform: [h, 0, 0, h, x, y],
  });
  const result = extractPdfPage([
    { type: 'beginMarkedContentProps', id: null, tag: 'Artifact' },
    item('Course footer 1', 40, 28, 10),
    { type: 'endMarkedContent' },
    item('Value', 40, 700),
    { type: 'beginMarkedContentProps', id: 'mc1', tag: 'Formula' },
    item('𝑥1', 90, 700),
    { type: 'endMarkedContent' },
    item('done', 130, 700),
  ], struct, 1);
  assert.equal(result.text, 'Value $x_{1}$ done');
  assert.equal(result.mathMlCount, 1);
  assert.ok(result.warnings.some((w) => w.includes('image')));
  assert.ok(result.warnings.some((w) => w.includes('footer artifact')));
});

test('extractPdfPage reconstructs subscripts and glued spaces by position', () => {
  const item = (str: string, x: number, y: number, h: number, w: number) => ({
    str, hasEOL: false, width: w, height: h, transform: [h, 0, 0, h, x, y],
  });
  const result = extractPdfPage([
    item('𝑥', 40, 700, 14, 8),
    item('1', 48, 697, 10, 5),
    item('and', 53, 700, 14, 22),
    item('=number', 90, 700, 14, 50),
  ]);
  assert.equal(result.text, 'x_1 and = number');
});

test('buildPdfMarkdown appends per-page warnings', () => {
  assert.equal(
    buildPdfMarkdown(['Text'], [['Image not converted.']]),
    '## Page 1\n\nText\n\n> ⚠ Image not converted.\n'
  );
});

test('foldPdfText maps Unicode subscript letters U+2090-U+209C accurately', () => {
  assert.equal(
    foldPdfText('xₐ xₑ xₒ xₓ xₔ xₕ xₖ xₗ xₘ xₙ xₚ xₛ xₜ'),
    'x_a x_e x_o x_x x_ə x_h x_k x_l x_m x_n x_p x_s x_t'
  );
});

test('mathMlToLatex handles namespaces, single quotes, PIs, comments, operators, annotation-xml, and invalid entities', () => {
  assert.equal(
    mathMlToLatex(
      "<?xml version=\"1.0\"?><mml:math><!-- c --><mml:mfrac><mml:mi mathvariant='italic'>a</mml:mi><mml:mn>2</mml:mn></mml:mfrac></mml:math>"
    ),
    '\\frac{a}{2}'
  );
  assert.equal(mathMlToLatex('<math><mo>∑</mo><mi>x</mi></math>'), '\\sum x');
  assert.equal(
    mathMlToLatex(
      '<math><munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><mi>x</mi></math>'
    ),
    '\\sum_{i=1}^{n}x'
  );
  assert.equal(
    mathMlToLatex(
      '<math><semantics><mi>x</mi><annotation-xml encoding="MathML-Content"><ci>x</ci></annotation-xml></semantics></math>'
    ),
    'x'
  );
  assert.equal(mathMlToLatex('<math><mi>&#x999999;</mi><mn>&#99999999;</mn></math>'), '&#x999999;&#99999999;');
});

test('cleanFormulaAlt closes simple and bounded subscripts and respects word boundaries', () => {
  assert.equal(cleanFormulaAlt('x sub 1'), 'x_{1}');
  assert.equal(
    cleanFormulaAlt('w sub 1 x sub 1 plus w sub 2 x sub 2'),
    'w_{1} x_{1} + w_{2} x_{2}'
  );
  assert.equal(
    cleanFormulaAlt('x sub 1 plus y sub , k plus 1 end subscript'),
    'x_{1} + y_{k + 1}'
  );
  assert.equal(cleanFormulaAlt('cap A and recap B'), 'A and recap B');
});

test('extractPdfPage deduplicates multi-MCID Formula and finds nested Span content', () => {
  const item = (str: string, x: number, y: number, h = 12) => ({
    str, hasEOL: false, width: str.length * 6, height: h, transform: [h, 0, 0, h, x, y],
  });
  const multiStruct = collectStructInfo({
    role: 'Root',
    children: [{
      role: 'Formula',
      mathML: '<math><msub><mi>x</mi><mn>1</mn></msub></math>',
      children: [
        { type: 'content', id: 'mc1' },
        { type: 'content', id: 'mc2' },
      ],
    }],
  });
  const multiResult = extractPdfPage([
    { type: 'beginMarkedContentProps', id: 'mc1', tag: 'Formula' },
    item('x', 40, 700),
    { type: 'endMarkedContent' },
    { type: 'beginMarkedContentProps', id: 'mc2', tag: 'Formula' },
    item('1', 48, 697),
    { type: 'endMarkedContent' },
  ], multiStruct);
  assert.equal(multiResult.text, '$x_{1}$');
  assert.equal(multiResult.formulaCount, 1);
  assert.equal(multiResult.mathMlCount, 1);

  const nestedStruct = collectStructInfo({
    role: 'Root',
    children: [{
      role: 'Formula',
      mathML: '<math><msub><mi>x</mi><mn>1</mn></msub></math>',
      children: [{
        role: 'Span',
        children: [{ type: 'content', id: 'mc-nested' }],
      }],
    }],
  });
  const nestedResult = extractPdfPage([
    { type: 'beginMarkedContentProps', id: 'mc-nested', tag: 'Span' },
    item('x1', 40, 700),
    { type: 'endMarkedContent' },
  ], nestedStruct);
  assert.equal(nestedResult.text, '$x_{1}$');
  assert.equal(nestedResult.formulaCount, 1);
});

test('extractPdfPage preserves all glyphs when a Formula has empty MathML and alt', () => {
  const struct = collectStructInfo({
    role: 'Root',
    children: [{
      role: 'Formula',
      mathML: '<math></math>',
      alt: '',
      children: [{ type: 'content', id: 'mc-empty' }],
    }],
  });
  const item = (str: string, x: number, y: number, h = 12, w = str.length * 6) => ({
    str, hasEOL: false, width: w, height: h, transform: [h, 0, 0, h, x, y],
  });
  const result = extractPdfPage([
    { type: 'beginMarkedContentProps', id: 'mc-empty', tag: 'Formula' },
    item('x', 40, 700, 12, 7),
    item('=', 52, 700, 12, 7),
    item('a', 64, 700, 12, 7),
    item('+', 76, 700, 12, 7),
    item('b', 88, 700, 12, 7),
    { type: 'endMarkedContent' },
  ], struct);
  assert.equal(result.text, 'x = a + b');
  assert.equal(result.warnings.filter((w) => w.includes('no MathML or alt text')).length, 1);
});

test('extractPdfPage keeps superscripts, combined x_1^2, and next-line scripts on their own lines', () => {
  const item = (str: string, x: number, y: number, h: number, w = str.length * 6) => ({
    str, hasEOL: false, width: w, height: h, transform: [h, 0, 0, h, x, y],
  });
  const result = extractPdfPage([
    item('x', 40, 700, 14, 8),
    item('1', 48, 696.5, 9, 5),
    item('2', 48, 706.5, 9, 5),
    item('y', 40, 686, 14, 8),
    item('2', 48, 692, 9, 5),
  ]);
  assert.equal(result.text, 'x_1^2\ny^2');
});

test('extractPdfPage ignores tall math symbol outliers when computing body baseline', () => {
  const item = (str: string, x: number, y: number, h: number, w = str.length * 6) => ({
    str, hasEOL: false, width: w, height: h, transform: [h, 0, 0, h, x, y],
  });
  const result = extractPdfPage([
    item('∑', 40, 696, 24, 14),
    item('sum', 60, 700, 12, 22),
    item('over', 86, 700, 12, 24),
    item('all', 114, 700, 12, 16),
    item('values', 134, 700, 12, 34),
  ]);
  assert.equal(result.text, '∑ sum over all values');
});

test('extractPdfPage tracks real formula width so 4 wide inline equations avoid false column warnings', () => {
  const children = [1, 2, 3, 4].map((i) => ({
    role: 'Formula',
    mathML: `<math><mi>f</mi><mo>(</mo><mi>x</mi><mo>)</mo><mo>=</mo><mn>${i}</mn></math>`,
    children: [{ type: 'content', id: `f${i}` }],
  }));
  const struct = collectStructInfo({ role: 'Root', children });
  const item = (str: string, x: number, y: number, w = 8, h = 12) => ({
    str, hasEOL: false, width: w, height: h, transform: [h, 0, 0, h, x, y],
  });
  const items: unknown[] = [];
  for (let i = 1; i <= 4; i += 1) {
    const y = 700 - i * 24;
    items.push(
      { type: 'beginMarkedContentProps', id: `f${i}`, tag: 'Formula' },
      item('f', 40, y, 6),
      item('(x)', 46, y, 40),
      item(`=${i}`, 86, y, 44),
      { type: 'endMarkedContent' },
      item('end', 134, y, 22)
    );
  }
  const result = extractPdfPage(items, struct);
  assert.equal(result.mathMlCount, 4);
  assert.ok(!result.warnings.some((w) => w.includes('multiple columns')));
});

test('extractPdfPage preserves URLs, hyphens, and wrapped parens while repairing swapped parens', () => {
  const item = (str: string, x: number, y: number, w = str.length * 6, h = 12) => ({
    str, hasEOL: false, width: w, height: h, transform: [h, 0, 0, h, x, y],
  });
  const result = extractPdfPage([
    item('https://example.com?page=intro&mode=dark', 40, 700),
    item('client-', 40, 680, 38),
    item('side', 78, 680, 24),
    item('Section 2) subject to (non-negative', 40, 660),
    item('Minimize )or Maximize(', 40, 640),
  ]);
  assert.equal(
    result.text,
    'https://example.com?page=intro&mode=dark\nclient-side\nSection 2) subject to (non-negative\nMinimize (or Maximize)'
  );
});

test('buildPdfMarkdown formats warning-only pages without extra blank lines and appends footer warnings', () => {
  assert.equal(
    buildPdfMarkdown([''], [['Image not converted.']]),
    '## Page 1\n\n> ⚠ Image not converted.\n'
  );
  assert.equal(
    buildPdfMarkdown(['Text'], undefined, ['2 repeated warnings on later pages were omitted.']),
    '## Page 1\n\nText\n\n> ⚠ 2 repeated warnings on later pages were omitted.\n'
  );
});
