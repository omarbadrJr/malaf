import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPdfMarkdown,
  buildPdfMarkdownFilename,
  extractPdfPageText,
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

import {
  cleanFormulaAlt,
  collectStructInfo,
  extractPdfPage,
  foldPdfText,
  mathMlToLatex,
} from '../../src/operations/pdf/pdf-to-markdown.ts';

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
