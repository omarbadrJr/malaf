import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  detectImageMime,
  findLocalImage,
  normalizeImageLookupKey,
  resolvePdfImageSource,
} from '../../src/operations/markdown/markdown-images.ts';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../fixtures');

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

test('detectImageMime identifies PNG, JPEG, GIF, and WebP signatures only', () => {
  const png = new Uint8Array(fs.readFileSync(path.join(FIXTURES_DIR, 'sample-transparent.png')));
  assert.equal(detectImageMime(png), 'image/png');
  assert.equal(detectImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(detectImageMime(asciiBytes('GIF89a')), 'image/gif');
  assert.equal(detectImageMime(asciiBytes('GIF87a')), 'image/gif');
  assert.equal(detectImageMime(asciiBytes('RIFF\0\0\0\0WEBP')), 'image/webp');
  assert.equal(detectImageMime(asciiBytes('<svg></svg>')), null);
  assert.equal(detectImageMime(new Uint8Array()), null);
});

test('normalizeImageLookupKey and findLocalImage resolve relative paths and basenames', () => {
  assert.equal(normalizeImageLookupKey('./Assets/My%20Pic.PNG?v=2#top'), 'assets/my pic.png');
  assert.equal(normalizeImageLookupKey('C:\\Images\\logo.jpg'), 'c:/images/logo.jpg');

  const bytes = new Uint8Array([1, 2, 3]);
  const map = new Map([
    ['assets/my pic.png', { bytes }],
    ['diagram.png', { bytes }],
  ]);

  assert.equal(findLocalImage('./Assets/My%20Pic.PNG?cache=1', map)?.bytes, bytes);
  assert.equal(findLocalImage('nested/dir/Diagram.png', map)?.bytes, bytes);
  assert.equal(findLocalImage('missing.png', map), null);
  assert.equal(findLocalImage('diagram.png', undefined), null);
});

test('resolvePdfImageSource routes local, data, external, and unsupported sources safely', () => {
  const pngBytes = new Uint8Array(fs.readFileSync(path.join(FIXTURES_DIR, 'sample-transparent.png')));
  const pngBase64 = Buffer.from(pngBytes).toString('base64');
  const webpBase64 = Buffer.from('RIFF\0\0\0\0WEBP').toString('base64');
  const localImages = new Map([
    ['diagram.png', { bytes: pngBytes }],
    ['photo.webp', { bytes: asciiBytes('RIFF\0\0\0\0WEBP') }],
    ['broken.png', { bytes: asciiBytes('not-an-image') }],
  ]);

  const dataPng = resolvePdfImageSource(`data:image/png;base64,${pngBase64}`, undefined);
  assert.equal(dataPng.kind, 'direct');
  if (dataPng.kind === 'direct') {
    assert.equal(dataPng.format, 'png');
    assert.deepEqual(dataPng.bytes, pngBytes);
  }

  const dataWebp = resolvePdfImageSource(`data:image/webp;base64,${webpBase64}`, undefined);
  assert.equal(dataWebp.kind, 'transcode');
  if (dataWebp.kind === 'transcode') assert.equal(dataWebp.mime, 'image/webp');

  const localPng = resolvePdfImageSource('./diagram.png?v=1', localImages);
  assert.equal(localPng.kind, 'direct');
  if (localPng.kind === 'direct') assert.equal(localPng.format, 'png');

  const localWebp = resolvePdfImageSource('photo.webp', localImages);
  assert.equal(localWebp.kind, 'transcode');
  if (localWebp.kind === 'transcode') assert.equal(localWebp.mime, 'image/webp');

  assert.equal(resolvePdfImageSource('missing.png', localImages).kind, 'local-missing');
  assert.equal(resolvePdfImageSource('broken.png', localImages).kind, 'unsupported');
  assert.equal(resolvePdfImageSource('https://example.com/a.png', localImages).kind, 'external');
  assert.equal(resolvePdfImageSource('//example.com/a.png', localImages).kind, 'external');
  assert.equal(resolvePdfImageSource('data:image/svg+xml;base64,PHN2Zy8+', localImages).kind, 'unsupported');
  assert.equal(resolvePdfImageSource('javascript:alert(1)', localImages).kind, 'unsupported');
  assert.equal(resolvePdfImageSource('', localImages).kind, 'unsupported');
});
