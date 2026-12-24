import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  checkCanvasPixelLimit,
  validateFileSize,
  validateFileType,
} from '../../src/operations/shared/file-validation.ts';
import { formatFileSize } from '../../src/utils/format-size.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const FIXTURES_DIR = path.resolve(import.meta.dirname, '../fixtures');

test('validateFileType accepts matching MIME or extension fallback', () => {
  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
  const allowedExts = ['.jpg', '.jpeg', '.png', '.webp'];

  const fakePng = new File([new Uint8Array([137, 80, 78, 71])], 'sample.png', {
    type: 'image/png',
  });
  assert.deepEqual(validateFileType(fakePng, allowedMimes, allowedExts), { ok: true });

  const emptyMimeJpg = new File([new Uint8Array([255, 216])], 'photo.JPG', { type: '' });
  assert.deepEqual(validateFileType(emptyMimeJpg, allowedMimes, allowedExts), { ok: true });

  const pdfFile = new File([new Uint8Array([37, 80, 68, 70])], 'doc.pdf', {
    type: 'application/pdf',
  });
  const res = validateFileType(pdfFile, allowedMimes, allowedExts);
  assert.equal(res.ok, false);
});

test('validateFileSize checks byte boundary', () => {
  const file = new File([new Uint8Array(1024)], 'small.png', { type: 'image/png' });
  assert.deepEqual(validateFileSize(file, 1024), { ok: true });
  const over = validateFileSize(file, 512);
  assert.equal(over.ok, false);
});

test('checkCanvasPixelLimit enforces mobile Safari ~16.7 MP ceiling with approved copy', () => {
  assert.deepEqual(checkCanvasPixelLimit(4000, 4175), { ok: true }); // exact 16,700,000

  const over = checkCanvasPixelLimit(5000, 5000);
  assert.equal(over.ok, false);
  if (!over.ok) {
    assert.match(over.message, /5000 × 5000 \(about 25\.0 MP\)/);
    assert.match(over.message, /below 16\.7 MP/);
  }

  assert.equal(checkCanvasPixelLimit(0, 100).ok, false);
  assert.equal(checkCanvasPixelLimit(Number.NaN, 100).ok, false);
});

test('formatFileSize formats with non-breaking space', () => {
  assert.equal(formatFileSize(500), '500\u00A0B');
  assert.equal(formatFileSize(1536), '1.5\u00A0KB');
});

test('deterministic test fixtures exist with valid headers and EXIF orientation tag', () => {
  const landscape = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-landscape.png'));
  assert.deepEqual(
    Array.from(landscape.subarray(0, 8)),
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  );
  // IHDR width=320, height=200
  assert.equal(landscape.readUInt32BE(16), 320);
  assert.equal(landscape.readUInt32BE(20), 200);

  const transparent = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-transparent.png'));
  assert.equal(transparent.readUInt32BE(16), 160);
  assert.equal(transparent.readUInt32BE(20), 120);

  const exif6 = fs.readFileSync(path.join(FIXTURES_DIR, 'sample-portrait-exif6.jpg'));
  // SOI + APP1 Exif header + Orientation=6
  assert.equal(exif6[0], 0xff);
  assert.equal(exif6[1], 0xd8);
  assert.equal(exif6[2], 0xff);
  assert.equal(exif6[3], 0xe1);
  assert.equal(exif6.subarray(6, 12).toString('ascii'), 'Exif\0\0');
  // Little-endian IFD0 tag 0x0112 (Orientation) with value 6
  assert.equal(exif6.readUInt16LE(20), 1);
  assert.equal(exif6.readUInt16LE(22), 0x0112);
  assert.equal(exif6.readUInt16LE(30), 6);

  const corrupt = fs.readFileSync(path.join(FIXTURES_DIR, 'corrupt-image.jpg'));
  assert.notEqual(corrupt[0], 0xff);
});

test('image tool HTML pages consistently state the 16.7 MP pixel limit', () => {
  const pages = [
    'crop-image.html',
    'resize-image.html',
    'convert-image.html',
    'compress-image.html',
    'images-to-pdf.html',
  ] as const;

  for (const page of pages) {
    const html = fs.readFileSync(path.join(ROOT_DIR, page), 'utf8');
    assert.match(
      html,
      /16\.7(?:\s|&nbsp;|\u00A0)MP/,
      `${page} should state the 16.7 MP pixel limit`
    );
    assert.doesNotMatch(
      html,
      /(?<![\d.])16(?:\s|&nbsp;|\u00A0)MP\b/,
      `${page} must not state a rounded 16-MP pixel limit`
    );
  }
});
