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
