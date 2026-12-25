import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  checkMarkdownTranscodeImageLimit,
  detectImageMime,
  findLocalImage,
  normalizeImageLookupKey,
  readWebpOrGifDimensions,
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

test('readWebpOrGifDimensions and checkMarkdownTranscodeImageLimit reject oversized images without downscaling', () => {
  // GIF89a 6000x4000 (24 MP) -> exceeds mobile 16.7 MP, fits desktop 50 MP
  const gif = new Uint8Array(10);
  gif.set(asciiBytes('GIF89a'), 0);
  gif[6] = 6000 & 0xff;
  gif[7] = (6000 >>> 8) & 0xff;
  gif[8] = 4000 & 0xff;
  gif[9] = (4000 >>> 8) & 0xff;
  assert.deepEqual(readWebpOrGifDimensions(gif, 'image/gif'), { width: 6000, height: 4000 });
  assert.equal(checkMarkdownTranscodeImageLimit(gif, 'image/gif', 'big.gif', 'desktop').ok, true);
  const gifMobile = checkMarkdownTranscodeImageLimit(gif, 'image/gif', 'big.gif', 'mobile');
  assert.equal(gifMobile.ok, false);
  if (!gifMobile.ok) {
    assert.match(gifMobile.message, /big\.gif is 6000 × 4000/);
    assert.match(gifMobile.message, /16\.7 MP limit/);
  }

  // WebP VP8X 8000x7000 (56 MP) -> exceeds desktop 50 MP
  const vp8x = new Uint8Array(30);
  vp8x.set(asciiBytes('RIFF'), 0);
  vp8x.set(asciiBytes('WEBP'), 8);
  vp8x.set(asciiBytes('VP8X'), 12);
  const wm1 = 7999;
  const hm1 = 6999;
  vp8x[24] = wm1 & 0xff;
  vp8x[25] = (wm1 >>> 8) & 0xff;
  vp8x[26] = (wm1 >>> 16) & 0xff;
  vp8x[27] = hm1 & 0xff;
  vp8x[28] = (hm1 >>> 8) & 0xff;
  vp8x[29] = (hm1 >>> 16) & 0xff;
  assert.deepEqual(readWebpOrGifDimensions(vp8x, 'image/webp'), { width: 8000, height: 7000 });
  assert.equal(checkMarkdownTranscodeImageLimit(vp8x, 'image/webp', 'huge.webp', 'desktop').ok, false);

  // WebP VP8L 640x480
  const vp8l = new Uint8Array(30);
  vp8l.set(asciiBytes('RIFF'), 0);
  vp8l.set(asciiBytes('WEBP'), 8);
  vp8l.set(asciiBytes('VP8L'), 12);
  vp8l[20] = 0x2f;
  const packed = (639) | (479 << 14);
  vp8l[21] = packed & 0xff;
  vp8l[22] = (packed >>> 8) & 0xff;
  vp8l[23] = (packed >>> 16) & 0xff;
  vp8l[24] = (packed >>> 24) & 0xff;
  assert.deepEqual(readWebpOrGifDimensions(vp8l, 'image/webp'), { width: 640, height: 480 });

  // WebP VP8 keyframe 320x240
  const vp8 = new Uint8Array(30);
  vp8.set(asciiBytes('RIFF'), 0);
  vp8.set(asciiBytes('WEBP'), 8);
  vp8.set(asciiBytes('VP8 '), 12);
  vp8[23] = 0x9d;
  vp8[24] = 0x01;
  vp8[25] = 0x2a;
  vp8[26] = 320 & 0xff;
  vp8[27] = (320 >>> 8) & 0xff;
  vp8[28] = 240 & 0xff;
  vp8[29] = (240 >>> 8) & 0xff;
  assert.deepEqual(readWebpOrGifDimensions(vp8, 'image/webp'), { width: 320, height: 240 });
});
