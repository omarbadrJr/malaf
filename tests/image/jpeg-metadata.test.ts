import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isJpegBytes,
  stripJpegMetadata,
  type ExifOrientation,
} from '../../src/operations/image/jpeg-metadata.ts';

function seg(marker: number, payload: Uint8Array): Uint8Array {
  const len = payload.byteLength + 2;
  const out = new Uint8Array(2 + len);
  out[0] = 0xff;
  out[1] = marker;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  out.set(payload, 4);
  return out;
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function buildExifWithOrientationAndGps(
  orientation: ExifOrientation,
  bigEndian = false
): Uint8Array {
  // TIFF header (8) + IFD0 count (2) + 2 entries (24) + next IFD (4) = 38; GPS IFD starts at 38
  const gpsSecret = ascii('GPS-SECRET-30.0444N-31.2357E');
  const buf = new Uint8Array(6 + 38 + gpsSecret.byteLength);
  buf.set(ascii('Exif\0\0'), 0);
  const dv = new DataView(buf.buffer, 6);
  const le = !bigEndian;
  buf[6] = bigEndian ? 0x4d : 0x49;
  buf[7] = bigEndian ? 0x4d : 0x49;
  dv.setUint16(2, 42, le);
  dv.setUint32(4, 8, le);
  dv.setUint16(8, 2, le); // 2 entries in IFD0
  // Entry 0: Orientation (0x0112), SHORT (3), count 1
  dv.setUint16(10, 0x0112, le);
  dv.setUint16(12, 3, le);
  dv.setUint32(14, 1, le);
  dv.setUint16(18, orientation, le);
  // Entry 1: GPSInfo IFD pointer (0x8825), LONG (4), count 1
  dv.setUint16(22, 0x8825, le);
  dv.setUint16(24, 4, le);
  dv.setUint32(26, 1, le);
  dv.setUint32(30, 38, le);
  dv.setUint32(34, 0, le);
  buf.set(gpsSecret, 6 + 38);
  return buf;
}

function buildSyntheticJpeg(options?: {
  orientation?: ExifOrientation;
  bigEndianExif?: boolean;
  progressive?: boolean;
  jfifThumbnail?: boolean;
  rawWidth?: number;
  rawHeight?: number;
}): {
  jpeg: Uint8Array;
  iccPayload: Uint8Array;
  adobePayload: Uint8Array;
  sofSegment: Uint8Array;
  scanBytes: Uint8Array;
} {
  const rawW = options?.rawWidth ?? 120;
  const rawH = options?.rawHeight ?? 80;
  const orientation = options?.orientation ?? 6;

  const jfif = new Uint8Array(options?.jfifThumbnail ? 17 : 14);
  jfif.set(ascii('JFIF\0'), 0);
  jfif[5] = 1;
  jfif[6] = 1;
  if (options?.jfifThumbnail) {
    jfif[12] = 1;
    jfif[13] = 1;
    jfif[14] = 0xaa;
    jfif[15] = 0xbb;
    jfif[16] = 0xcc;
  }

  const exifPayload = buildExifWithOrientationAndGps(
    orientation,
    options?.bigEndianExif ?? false
  );
  const xmpPayload = ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>XMP-SECRET</x:xmpmeta>');
  const iccPayload = concat(ascii('ICC_PROFILE\0'), new Uint8Array([1, 1, 0xde, 0xad, 0xbe, 0xef]));
  const iptcPayload = ascii('Photoshop 3.0\0IPTC-SECRET');
  const adobePayload = concat(ascii('Adobe'), new Uint8Array([0, 100, 0, 0, 0, 0, 0]));
  const comPayload = ascii('COM-SECRET-CAMERA-NOTE');

  const dqtPayload = new Uint8Array([0, ...new Array<number>(64).fill(1)]);
  const sofPayload = new Uint8Array([
    8, // precision
    (rawH >>> 8) & 0xff, rawH & 0xff,
    (rawW >>> 8) & 0xff, rawW & 0xff,
    3, // 3 components
    1, 0x22, 0,
    2, 0x11, 0,
    3, 0x11, 0,
  ]);
  const sofSegment = seg(options?.progressive ? 0xc2 : 0xc0, sofPayload);

  const sosHeader = seg(0xda, new Uint8Array([3, 1, 0, 2, 0, 3, 0, 0, 63, 0]));
  const scan1 = new Uint8Array([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0x78]);
  const scanBytes = options?.progressive
    ? concat(sosHeader, scan1, sosHeader, new Uint8Array([0x9a, 0xbc]))
    : concat(sosHeader, scan1);

  const trailing = ascii('TRAILING-SECRET-PAYLOAD');

  const jpeg = concat(
    new Uint8Array([0xff, 0xd8]),
    seg(0xe0, jfif),
    seg(0xe1, exifPayload),
    seg(0xe1, xmpPayload),
    seg(0xe2, iccPayload),
    seg(0xed, iptcPayload),
    seg(0xee, adobePayload),
    seg(0xfe, comPayload),
    seg(0xdb, dqtPayload),
    sofSegment,
    scanBytes,
    new Uint8Array([0xff, 0xd9]),
    trailing
  );

  return { jpeg, iccPayload, adobePayload, sofSegment, scanBytes };
}

function includesBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  return Buffer.from(haystack).includes(Buffer.from(needle));
}

test('stripJpegMetadata preserves pixels/ICC/Adobe/orientation while stripping GPS, XMP, IPTC, COM, JFIF thumbnail, and trailing bytes', () => {
  const { jpeg, iccPayload, adobePayload, sofSegment, scanBytes } = buildSyntheticJpeg({
    orientation: 6,
    jfifThumbnail: true,
    rawWidth: 120,
    rawHeight: 80,
  });

  assert.equal(isJpegBytes(jpeg), true);
  const result = stripJpegMetadata(jpeg, { keepOrientationExif: true });
  assert.ok(result);
  assert.equal(result.orientation, 6);
  assert.equal(result.rawWidth, 120);
  assert.equal(result.rawHeight, 80);
  assert.equal(result.uprightWidth, 80);
  assert.equal(result.uprightHeight, 120);
  assert.equal(result.hadMetadataStripped, true);
  assert.equal(result.bytes.byteOffset, 0);

  // Kept intact
  assert.ok(includesBytes(result.bytes, iccPayload));
  assert.ok(includesBytes(result.bytes, adobePayload));
  assert.ok(includesBytes(result.bytes, sofSegment));
  assert.ok(includesBytes(result.bytes, scanBytes));
  assert.equal(result.bytes[result.bytes.length - 2], 0xff);
  assert.equal(result.bytes[result.bytes.length - 1], 0xd9);

  // Minimal orientation EXIF preserved (36 bytes)
  assert.ok(includesBytes(result.bytes, ascii('Exif\0\0')));

  // Stripped completely
  for (const secret of [
    'GPS-SECRET',
    'XMP-SECRET',
    'IPTC-SECRET',
    'COM-SECRET',
    'TRAILING-SECRET',
  ]) {
    assert.equal(includesBytes(result.bytes, ascii(secret)), false, `Leaked ${secret}`);
  }
  assert.equal(includesBytes(result.bytes, new Uint8Array([0xaa, 0xbb, 0xcc])), false);
});

test('stripJpegMetadata with keepOrientationExif=false omits APP1 completely (PDF path)', () => {
  const { jpeg, iccPayload, adobePayload, scanBytes } = buildSyntheticJpeg({
    orientation: 6,
    bigEndianExif: true,
  });
  const result = stripJpegMetadata(jpeg, { keepOrientationExif: false });
  assert.ok(result);
  assert.equal(result.orientation, 6);
  assert.equal(result.uprightWidth, 80);
  assert.equal(result.uprightHeight, 120);
  assert.equal(includesBytes(result.bytes, ascii('Exif\0\0')), false);
  assert.equal(includesBytes(result.bytes, ascii('GPS-SECRET')), false);
  assert.ok(includesBytes(result.bytes, iccPayload));
  assert.ok(includesBytes(result.bytes, adobePayload));
  assert.ok(includesBytes(result.bytes, scanBytes));
});

test('stripJpegMetadata preserves progressive multi-scan JPEGs and rejects malformed inputs', () => {
  const { jpeg, scanBytes } = buildSyntheticJpeg({
    orientation: 1,
    progressive: true,
  });
  const result = stripJpegMetadata(jpeg, { keepOrientationExif: true });
  assert.ok(result);
  assert.equal(result.orientation, 1);
  assert.equal(includesBytes(result.bytes, ascii('Exif\0\0')), false);
  assert.ok(includesBytes(result.bytes, scanBytes));

  assert.equal(isJpegBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), false);
  assert.equal(stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x50])), null);
  assert.equal(stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null);
});
