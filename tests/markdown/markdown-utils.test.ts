import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildMarkdownOutputFilename,
  buildStandaloneHtmlDocument,
  computeTextStats,
  createHeadingSlugger,
  decodeBase64Bytes,
  escapeHtml,
  extractDocumentTitle,
  isDarkHexColor,
  isPdfSymbolCodePoint,
  isSafeExportImageUrl,
  isSafeLinkUrl,
  isSafePreviewImageUrl,
  isWinAnsiCodePoint,
  normalizeHexColor,
  parseDataImageUrl,
  parseHexColorToRgb,
  readTextFileSafely,
  sanitizeTextForWinAnsi,
  segmentTextForPdfFonts,
  slugifyMarkdownHeading,
  validateHtmlFile,
  validateMarkdownFile,
} from '../../src/operations/markdown/markdown-utils.ts';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../fixtures');

test('isSafeLinkUrl blocks javascript, vbscript, data, control chars, and protocol-relative URLs', () => {
  assert.equal(isSafeLinkUrl('https://malaf.omarbadr.tech/docs'), true);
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

  const fallback = sanitizeTextForWinAnsi('⚠ ℝ ə');
  assert.equal(fallback.text, '[!] R e');
  assert.equal(fallback.substitutedCount, 3);

  const clean = sanitizeTextForWinAnsi('Simple Latin-1: naïve — “quoted” €5');
  assert.equal(clean.substitutedCount, 0);

  const tree = sanitizeTextForWinAnsi('StudentID_FullName.zip\n├── report.pdf\n└── code/\n    └── index.php');
  assert.equal(
    tree.text,
    'StudentID_FullName.zip\n|-- report.pdf\n`-- code/\n    `-- index.php'
  );
});

test('box-drawing characters fall back to aligned ASCII for directory trees', () => {
  const tree = 'src/\n├── app.ts\n│   └── main.ts\n└── index.ts';
  const res = sanitizeTextForWinAnsi(tree);
  assert.equal(res.text, 'src/\n|-- app.ts\n|   `-- main.ts\n`-- index.ts');
  assert.equal(res.substitutedCount, 10);
});

test('segmentTextForPdfFonts keeps Greek and math glyphs in Symbol font runs and falls back cleanly', () => {
  for (const sym of ['α', '∑', '≤', '→', '∞', '∈']) {
    const code = sym.codePointAt(0);
    assert.ok(code !== undefined && isPdfSymbolCodePoint(code), `Expected Symbol support for ${sym}`);
  }
  for (const nonSym of ['A', 'é', 'ℝ', '⚠']) {
    const code = nonSym.codePointAt(0);
    assert.ok(code !== undefined && !isPdfSymbolCodePoint(code), `Did not expect Symbol support for ${nonSym}`);
  }

  const mathText = 'x ≤ ∑ α → ∞';
  const segmented = segmentTextForPdfFonts(mathText);
  assert.equal(segmented.substitutedCount, 0);
  assert.equal(segmented.runs.map((r) => r.text).join(''), mathText);
  assert.ok(segmented.runs.some((r) => r.fontKind === 'symbol'));
  assert.ok(segmented.runs.some((r) => r.fontKind === 'winansi'));

  const extra = segmentTextForPdfFonts('ℝ ℕ ℤ ℂ ℚ ə ⚠');
  assert.equal(extra.substitutedCount, 7);
  assert.deepEqual(extra.runs, [{ fontKind: 'winansi', text: 'R N Z C Q e [!]' }]);
});

test('heading slugs dedupe predictably and match GitHub-style fragments', () => {
  assert.equal(slugifyMarkdownHeading('  Café & Résumé: 2026! '), 'café--résumé-2026');
  assert.equal(slugifyMarkdownHeading('???'), '');
  const slug = createHeadingSlugger();
  assert.equal(slug('Overview'), 'overview');
  assert.equal(slug('Overview'), 'overview-1');
  assert.equal(slug('Overview'), 'overview-2');
  assert.equal(slug('???'), 'section');
  assert.equal(slug('???'), 'section-1');
});

test('parseDataImageUrl and decodeBase64Bytes handle supported raster data URLs safely', () => {
  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const parsed = parseDataImageUrl(`data:image/png;base64,${pngBase64}`);
  assert.ok(parsed);
  assert.equal(parsed.mime, 'image/png');
  assert.deepEqual(Array.from(parsed.bytes.slice(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(parseDataImageUrl('data:image/svg+xml;base64,PHN2Zy8+'), null);
  assert.equal(parseDataImageUrl('data:image/png;base64,'), null);
  assert.equal(parseDataImageUrl('data:image/png;base64,==='), null);
  assert.equal(parseDataImageUrl('data:image/png;base64,a=b='), null);
  assert.equal(parseDataImageUrl('https://example.com/a.png'), null);
  assert.deepEqual(Array.from(decodeBase64Bytes('SGVs\nbG8=')), [72, 101, 108, 108, 111]);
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
