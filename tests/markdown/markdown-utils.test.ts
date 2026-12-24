import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildMarkdownOutputFilename,
  buildStandaloneHtmlDocument,
  computeTextStats,
  escapeHtml,
  extractDocumentTitle,
  isDarkHexColor,
  isSafeExportImageUrl,
  isSafeLinkUrl,
  isSafePreviewImageUrl,
  isWinAnsiCodePoint,
  normalizeHexColor,
  normalizeMarkdownTreeBlocks,
  parseHexColorToRgb,
  readTextFileSafely,
  sanitizeTextForWinAnsi,
  validateHtmlFile,
  validateMarkdownFile,
} from '../../src/operations/markdown/markdown-utils.ts';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../fixtures');

test('isSafeLinkUrl blocks javascript, vbscript, data, control chars, and protocol-relative URLs', () => {
  assert.equal(isSafeLinkUrl('https://vite-file.omarbadr.tech/docs'), true);
  assert.equal(isSafeLinkUrl('http://example.com'), true);
  assert.equal(isSafeLinkUrl('mailto:help@example.com'), true);
  assert.equal(isSafeLinkUrl('tel:+15551234567'), true);
  assert.equal(isSafeLinkUrl('#key-features'), true);
  assert.equal(isSafeLinkUrl('/supported-formats'), true);
  assert.equal(isSafeLinkUrl('guide/intro.md'), true);

  assert.equal(isSafeLinkUrl('javascript:alert(1)'), false);
  assert.equal(isSafeLinkUrl('  JaVa\tScRiPt:alert(1)'), false);
  assert.equal(isSafeLinkUrl('vbscript:msgbox(1)'), false);
  assert.equal(isSafeLinkUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeLinkUrl('//evil.example.com/payload'), false);
  assert.equal(isSafeLinkUrl(''), false);
});

test('image URL validators distinguish offline preview safety from export URLs', () => {
  const dataPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const svgData = 'data:image/svg+xml;base64,PHN2Zy8+';

  assert.equal(isSafePreviewImageUrl(dataPng), true);
  assert.equal(isSafePreviewImageUrl('https://example.com/photo.png'), false);
  assert.equal(isSafePreviewImageUrl(svgData), false);

  assert.equal(isSafeExportImageUrl(dataPng), true);
  assert.equal(isSafeExportImageUrl('https://example.com/photo.png'), true);
  assert.equal(isSafeExportImageUrl(svgData), false);
  assert.equal(isSafeExportImageUrl('javascript:alert(1)'), false);
});

test('validateMarkdownFile, validateHtmlFile, and readTextFileSafely enforce type and binary NUL guards', async () => {
  const mdBytes = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-notes.md'));
  const validMd = new File([mdBytes], 'sample-notes.md', { type: 'text/markdown' });
  assert.deepEqual(validateMarkdownFile(validMd), { ok: true });
  const readMd = await readTextFileSafely(validMd, 'Markdown');
  assert.ok(readMd.includes('# Release Notes'));

  const htmlBytes = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-page.html'));
  const validHtml = new File([htmlBytes], 'sample-page.html', { type: 'text/html' });
  assert.deepEqual(validateHtmlFile(validHtml), { ok: true });
  const readHtml = await readTextFileSafely(validHtml, 'HTML');
  assert.ok(readHtml.includes('<h1>Project Overview</h1>'));

  const wrongExt = new File(['hello'], 'notes.png', { type: 'image/png' });
  assert.equal(validateMarkdownFile(wrongExt).ok, false);
  assert.equal(validateHtmlFile(validMd).ok, false);

  const disguisedBinary = new File([new Uint8Array([0x25, 0x50, 0x00, 0x46])], 'fake.md', {
    type: 'text/markdown',
  });
  await assert.rejects(() => readTextFileSafely(disguisedBinary, 'Markdown'), {
    message: /couldn't be read/,
  });
});

test('escapeHtml, filenames, titles, text stats, and standalone HTML wrapper', () => {
  assert.equal(
    escapeHtml('<script>"test" & \'x\'</script>'),
    '&lt;script&gt;&quot;test&quot; &amp; &#39;x&#39;&lt;/script&gt;'
  );
  assert.equal(buildMarkdownOutputFilename('README.markdown', 'doc', 'pdf'), 'README.pdf');
  assert.equal(buildMarkdownOutputFilename('', 'notes', 'md'), 'notes.md');
  assert.equal(extractDocumentTitle('  # Weekly Update\n\nBody', 'raw.md'), 'Weekly Update');
  assert.equal(extractDocumentTitle('No heading here', 'notes.md'), 'notes');

  const stats = computeTextStats('One two\nthree four five');
  assert.equal(stats.words, 5);
  assert.equal(stats.lines, 2);

  const docHtml = buildStandaloneHtmlDocument('<p>Hello</p>', '<script>Title</script>', true);
  assert.ok(docHtml.includes('<title>&lt;script&gt;Title&lt;/script&gt;</title>'));
  assert.ok(docHtml.includes('<style>'));
  assert.ok(docHtml.includes('<p>Hello</p>'));
});

test('sanitizeTextForWinAnsi maps symbols cleanly and preserves Latin-1 + Windows-1252', () => {
  assert.equal(isWinAnsiCodePoint('A'.codePointAt(0)!), true);
  assert.equal(isWinAnsiCodePoint('é'.codePointAt(0)!), true);
  assert.equal(isWinAnsiCodePoint('—'.codePointAt(0)!), true);

  const res = sanitizeTextForWinAnsi('Step A → Step B ✓ café — 日本語');
  assert.equal(res.text, 'Step A -> Step B [x] café — ???');
  assert.equal(res.substitutedCount, 5);

  const treeRes = sanitizeTextForWinAnsi('├── report.pdf\n│   └── style.css');
  assert.equal(treeRes.text, '|-- report.pdf\n|   `-- style.css');
  assert.equal(treeRes.substitutedCount, 7);

  const clean = sanitizeTextForWinAnsi('Simple Latin-1: naïve — “quoted” €5');
  assert.equal(clean.substitutedCount, 0);
});

test('normalizeHexColor, parseHexColorToRgb, isDarkHexColor, and filename sanitization work accurately', () => {
  assert.equal(normalizeHexColor(undefined), '#FFFFFF');
  assert.equal(normalizeHexColor('bad-hex', '#fdf6e3'), '#FDF6E3');
  assert.equal(normalizeHexColor('#abc'), '#AABBCC');
  assert.equal(normalizeHexColor('1c1a17'), '#1C1A17');

  const darkRgb = parseHexColorToRgb('#1C1A17');
  assert.ok(darkRgb.r < 0.15 && darkRgb.g < 0.15 && darkRgb.b < 0.15);
  assert.equal(isDarkHexColor('#1C1A17'), true);
  assert.equal(isDarkHexColor('#FDF6E3'), false);
  assert.equal(isDarkHexColor('#FFFFFF'), false);

  assert.equal(
    buildMarkdownOutputFilename('Quarterly/Report:2026?.md', 'document', 'pdf'),
    'Quarterly_Report_2026_.pdf'
  );
});

test('normalizeMarkdownTreeBlocks wraps the exact Issue #72 StudentID_FullName.zip Unicode tree in a fenced code block', () => {
  const input = [
    '## Required submission structure',
    '',
    'Create the project so the final ZIP has this structure, with no',
    'extra enclosing folder:',
    '',
    'StudentID_FullName.zip',
    '├── report.pdf',
    '└── code/',
    '    ├── index.php',
    '    ├── add_book.php',
    '    ├── update_book.php',
    '    ├── delete_book.php',
    '    ├── add_note.php',
    '    ├── db.php',
    '    ├── database.sql',
    '    ├── css/',
    '    │   └── style.css',
    '    └── js/',
    '        └── script.js',
  ].join('\n');

  const expected = [
    '## Required submission structure',
    '',
    'Create the project so the final ZIP has this structure, with no',
    'extra enclosing folder:',
    '',
    '```text',
    'StudentID_FullName.zip',
    '├── report.pdf',
    '└── code/',
    '    ├── index.php',
    '    ├── add_book.php',
    '    ├── update_book.php',
    '    ├── delete_book.php',
    '    ├── add_note.php',
    '    ├── db.php',
    '    ├── database.sql',
    '    ├── css/',
    '    │   └── style.css',
    '    └── js/',
    '        └── script.js',
    '```',
  ].join('\n');

  assert.equal(normalizeMarkdownTreeBlocks(input), expected);
});

test('normalizeMarkdownTreeBlocks wraps ASCII tree connectors including vertical spacer bridges', () => {
  const input = [
    'project/',
    '|-- src/',
    '|   |-- index.ts',
    '|   `-- utils.ts',
    '`-- README.md',
    '',
    '.',
    '+-- app/',
    '|',
    '\\-- tests/',
  ].join('\n');

  const expected = [
    '```text',
    'project/',
    '|-- src/',
    '|   |-- index.ts',
    '|   `-- utils.ts',
    '`-- README.md',
    '```',
    '',
    '```text',
    '.',
    '+-- app/',
    '|',
    '\\-- tests/',
    '```',
  ].join('\n');

  assert.equal(normalizeMarkdownTreeBlocks(input), expected);
});

test('normalizeMarkdownTreeBlocks leaves already-fenced trees untouched across backtick, tilde, and 4-backtick fences', () => {
  const input = [
    '```',
    'root/',
    '├── a.txt',
    '└── b.txt',
    '```',
    '',
    '~~~text',
    'project/',
    '|-- src/',
    '`-- index.ts',
    '~~~',
    '',
    '````markdown',
    '```',
    'nested/',
    '├── one.md',
    '└── two.md',
    '```',
    '````',
  ].join('\n');

  assert.equal(normalizeMarkdownTreeBlocks(input), input);
});

test('normalizeMarkdownTreeBlocks picks a backtick fence strictly longer than internal backtick runs', () => {
  const input = [
    'docs/',
    '├── ```snippet```',
    '└── guide.md',
  ].join('\n');

  const expected = [
    '````text',
    'docs/',
    '├── ```snippet```',
    '└── guide.md',
    '````',
  ].join('\n');

  assert.equal(normalizeMarkdownTreeBlocks(input), expected);
});

test('normalizeMarkdownTreeBlocks preserves headings, prose, lists, blockquotes, horizontal rules, tables, and single connectors', () => {
  const untouched = [
    '# Title',
    '',
    'Just a normal paragraph with **bold** and `inline code`.',
    '',
    '> Quote line one',
    '> Quote line two',
    '',
    '---',
    '***',
    '___',
    '',
    '- bullet one',
    '* bullet two',
    '+ bullet three',
    '1. ordered one',
    '',
    '| Name | Role |',
    '|---|---|',
    '| Ada | Engineer |',
    '',
    'Single stray line:',
    '├── only-one',
  ].join('\n');

  assert.equal(normalizeMarkdownTreeBlocks(untouched), untouched);

  const headingAboveTree = ['## Layout', '├── a.txt', '└── b.txt'].join('\n');
  assert.equal(
    normalizeMarkdownTreeBlocks(headingAboveTree),
    ['## Layout', '```text', '├── a.txt', '└── b.txt', '```'].join('\n')
  );

  const blockquoteAboveTree = ['> Header', '├── a.txt', '└── b.txt'].join('\n');
  assert.equal(
    normalizeMarkdownTreeBlocks(blockquoteAboveTree),
    ['> Header', '```text', '├── a.txt', '└── b.txt', '```'].join('\n')
  );

  const listAboveTree = ['- Item', '├── a.txt', '└── b.txt'].join('\n');
  assert.equal(
    normalizeMarkdownTreeBlocks(listAboveTree),
    ['- Item', '```text', '├── a.txt', '└── b.txt', '```'].join('\n')
  );

  const hrAboveTree = ['---', '├── a.txt', '└── b.txt'].join('\n');
  assert.equal(
    normalizeMarkdownTreeBlocks(hrAboveTree),
    ['---', '```text', '├── a.txt', '└── b.txt', '```'].join('\n')
  );

  const treeWithContinuationAndTrailingProse = [
    'app/',
    '├── src/',
    '    continued comment',
    '└── README.md',
    'After the tree.',
  ].join('\n');
  assert.equal(
    normalizeMarkdownTreeBlocks(treeWithContinuationAndTrailingProse),
    [
      '```text',
      'app/',
      '├── src/',
      '    continued comment',
      '└── README.md',
      '```',
      'After the tree.',
    ].join('\n')
  );
});
