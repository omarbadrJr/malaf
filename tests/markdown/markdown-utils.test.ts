import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildMarkdownOutputFilename,
  buildStandaloneHtmlDocument,
  computeTextStats,
  createHeadingSlugger,
  escapeHtml,
  extractDocumentTitle,
  isDarkHexColor,
  isSafeExportImageUrl,
  isSafeLinkUrl,
  isSafePreviewImageUrl,
  isWinAnsiCodePoint,
  normalizeHexColor,
  parseHexColorToRgb,
  readTextFileSafely,
  resolveLocalImageDataUrl,
  sanitizeTextForWinAnsi,
  slugifyHeading,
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

test('sanitizeTextForWinAnsi maps box-drawing tree glyphs 1:1 and preserves WinAnsi middle dot', () => {
  assert.equal(isWinAnsiCodePoint(0x00b7), true);
  assert.equal(sanitizeTextForWinAnsi('a · b').substitutedCount, 0);

  const treeLines = [
    'project/',
    '├── report.pdf',
    '│   ├── summary.md',
    '│   └── notes.txt',
    '└── code/',
  ];
  const converted = treeLines.map((line) => sanitizeTextForWinAnsi(line));
  assert.deepEqual(
    converted.map((r) => r.text),
    [
      'project/',
      '|-- report.pdf',
      '|   |-- summary.md',
      '|   +-- notes.txt',
      '+-- code/',
    ]
  );
  for (let i = 0; i < treeLines.length; i += 1) {
    assert.equal(converted[i]?.text.length, treeLines[i]?.length);
  }
  assert.equal(
    sanitizeTextForWinAnsi('━═┃║┣╠┼╋╬┗╚┌┏╔┐┓╗┘┛╝┬┳╦┴┻╩┤┫╣').text,
    '--|||||||++++++++++++++++++++'
  );
});

test('slugifyHeading and createHeadingSlugger match GitHub-style anchors and deduplicate', () => {
  assert.equal(slugifyHeading('Key Features & API!'), 'key-features-api');
  assert.equal(slugifyHeading('  Hello   World -- 2026  '), 'hello-world----2026');
  assert.equal(slugifyHeading('***'), '');

  const slug = createHeadingSlugger();
  assert.equal(slug('Setup'), 'setup');
  assert.equal(slug('Setup'), 'setup-1');
  assert.equal(slug('Setup'), 'setup-2');
  assert.equal(slug('***'), 'section');
  assert.equal(slug('***'), 'section-1');
});

test('resolveLocalImageDataUrl matches relative paths and basenames while rejecting external URLs', () => {
  const pngA =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const pngB =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  const localImages = {
    'assets/diagram.png': pngA,
    'photo.jpg': pngB,
    'unsafe.png': 'https://example.com/nope.png',
  };

  assert.equal(resolveLocalImageDataUrl('./assets/diagram.png', localImages), pngA);
  assert.equal(resolveLocalImageDataUrl('/assets/diagram.png?v=1#top', localImages), pngA);
  assert.equal(resolveLocalImageDataUrl('./diagram.png', localImages), pngA);
  assert.equal(resolveLocalImageDataUrl('nested/dir/photo.jpg', localImages), pngB);
  assert.equal(resolveLocalImageDataUrl('https://example.com/diagram.png', localImages), null);
  assert.equal(resolveLocalImageDataUrl('//example.com/diagram.png', localImages), null);
  assert.equal(resolveLocalImageDataUrl('data:image/png;base64,AAAA', localImages), null);
  assert.equal(resolveLocalImageDataUrl('./unsafe.png', localImages), null);
  assert.equal(resolveLocalImageDataUrl('./missing.png', localImages), null);
});
