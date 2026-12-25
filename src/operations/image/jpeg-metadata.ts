export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface StrippedJpegResult {
  bytes: Uint8Array;
  orientation: ExifOrientation;
  rawWidth: number;
  rawHeight: number;
  uprightWidth: number;
  uprightHeight: number;
  hadMetadataStripped: boolean;
}

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

const KEEP_MARKERS = new Set([
  0xc4, // DHT
  0xcc, // DAC
  0xdb, // DQT
  0xdc, // DNL
  0xdd, // DRI
]);

export function isJpegBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

function startsWithAscii(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function parseExifOrientation(payload: Uint8Array): ExifOrientation | null {
  if (payload.length < 14 || !startsWithAscii(payload, 'Exif\0\0')) {
    return null;
  }

  const tiffStart = 6;
  const b0 = payload[tiffStart];
  const b1 = payload[tiffStart + 1];
  let littleEndian: boolean;
  if (b0 === 0x49 && b1 === 0x49) {
    littleEndian = true;
  } else if (b0 === 0x4d && b1 === 0x4d) {
    littleEndian = false;
  } else {
    return null;
  }

  const dv = new DataView(
    payload.buffer,
    payload.byteOffset + tiffStart,
    payload.byteLength - tiffStart
  );
  if (dv.byteLength < 8 || dv.getUint16(2, littleEndian) !== 42) {
    return null;
  }

  const ifdOffset = dv.getUint32(4, littleEndian);
  if (ifdOffset < 8 || ifdOffset + 2 > dv.byteLength) {
    return null;
  }

  const entryCount = dv.getUint16(ifdOffset, littleEndian);
  const entriesStart = ifdOffset + 2;
  if (entriesStart + entryCount * 12 > dv.byteLength) {
    return null;
  }

  for (let i = 0; i < entryCount; i += 1) {
    const pos = entriesStart + i * 12;
    const tag = dv.getUint16(pos, littleEndian);
    if (tag !== 0x0112) continue;
    const fieldType = dv.getUint16(pos + 2, littleEndian);
    const count = dv.getUint32(pos + 4, littleEndian);
    if (fieldType !== 3 || count !== 1) return null;
    const val = dv.getUint16(pos + 8, littleEndian);
    if (val >= 1 && val <= 8) {
      return val as ExifOrientation;
    }
    return null;
  }

  return null;
}

function buildOrientationExifSegment(orientation: ExifOrientation): Uint8Array {
  return new Uint8Array([
    0xff, 0xe1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // TIFF LE header, IFD0 at 8
    0x01, 0x00, // 1 entry
    0x12, 0x01, // Tag 0x0112 (Orientation)
    0x03, 0x00, // Type SHORT (3)
    0x01, 0x00, 0x00, 0x00, // Count 1
    orientation, 0x00, 0x00, 0x00, // Value
    0x00, 0x00, 0x00, 0x00, // Next IFD = 0
  ]);
}

function buildSanitizedJfifSegment(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(18);
  out[0] = 0xff;
  out[1] = 0xe0;
  out[2] = 0x00;
  out[3] = 0x10;
  out.set(payload.subarray(0, 12), 4);
  out[16] = 0; // Xthumbnail
  out[17] = 0; // Ythumbnail
  return out;
}

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function stripJpegMetadata(
  input: Uint8Array,
  options?: { keepOrientationExif?: boolean }
): StrippedJpegResult | null {
  if (!isJpegBytes(input)) {
    return null;
  }

  const keepOrientationExif = options?.keepOrientationExif ?? true;
  const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);

  const app0Segments: Uint8Array[] = [];
  const otherSegments: Uint8Array[] = [];
  let orientation: ExifOrientation = 1;
  let foundOrientation = false;
  let rawWidth = 0;
  let rawHeight = 0;
  let sawSof = false;
  let sawEoi = false;
  let strippedAny = false;

  let pos = 2;
  let pendingMarker: number | null = null;

  while (pos <= input.length) {
    let marker: number;
    let markerStart: number;

    if (pendingMarker !== null) {
      marker = pendingMarker;
      markerStart = pos - 2;
      pendingMarker = null;
    } else {
      if (pos >= input.length) break;
      if (input[pos] !== 0xff) {
        return null;
      }
      markerStart = pos;
      while (pos < input.length && input[pos] === 0xff) {
        pos += 1;
      }
      if (pos >= input.length) {
        return null;
      }
      marker = input[pos] ?? 0;
      pos += 1;
    }

    if (marker === 0xd9) {
      sawEoi = true;
      if (pos < input.length) {
        strippedAny = true;
      }
      break;
    }

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      strippedAny = true;
      continue;
    }

    if (marker === 0xd8 || marker === 0x00) {
      return null;
    }

    if (pos + 2 > input.length) {
      return null;
    }
    const segLen = dv.getUint16(pos, false);
    if (segLen < 2 || pos + segLen > input.length) {
      return null;
    }

    const payloadStart = pos + 2;
    const segEnd = pos + segLen;
    const payload = input.subarray(payloadStart, segEnd);

    if (marker === 0xda) {
      // SOS header + entropy-coded scan bytes up to next real marker.
      const sosStart = markerStart;
      let scanIdx = segEnd;
      let foundNext = false;

      while (scanIdx < input.length) {
        if (input[scanIdx] !== 0xff) {
          scanIdx += 1;
          continue;
        }
        const runStart = scanIdx;
        let nextIdx = scanIdx + 1;
        while (nextIdx < input.length && input[nextIdx] === 0xff) {
          nextIdx += 1;
        }
        if (nextIdx >= input.length) {
          return null;
        }
        const nextByte = input[nextIdx] ?? 0;
        if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
          scanIdx = nextIdx + 1;
          continue;
        }
        otherSegments.push(input.subarray(sosStart, runStart));
        pos = nextIdx + 1;
        pendingMarker = nextByte;
        foundNext = true;
        break;
      }

      if (!foundNext) {
        return null;
      }
      continue;
    }

    if (SOF_MARKERS.has(marker)) {
      if (payload.length < 6) return null;
      rawHeight = dv.getUint16(payloadStart + 1, false);
      rawWidth = dv.getUint16(payloadStart + 3, false);
      sawSof = true;
      otherSegments.push(input.subarray(markerStart, segEnd));
    } else if (KEEP_MARKERS.has(marker)) {
      otherSegments.push(input.subarray(markerStart, segEnd));
    } else if (marker === 0xe0) {
      if (startsWithAscii(payload, 'JFIF\0') && payload.length >= 14) {
        const hasThumbnail =
          (payload[12] ?? 0) !== 0 || (payload[13] ?? 0) !== 0 || payload.length > 14;
        if (hasThumbnail) {
          strippedAny = true;
          app0Segments.push(buildSanitizedJfifSegment(payload));
        } else {
          app0Segments.push(input.subarray(markerStart, segEnd));
        }
      } else {
        strippedAny = true;
      }
    } else if (marker === 0xe1) {
      if (!foundOrientation && startsWithAscii(payload, 'Exif\0\0')) {
        const parsed = parseExifOrientation(payload);
        if (parsed !== null) {
          orientation = parsed;
          foundOrientation = true;
        }
      }
      strippedAny = true;
    } else if (marker === 0xe2) {
      if (startsWithAscii(payload, 'ICC_PROFILE\0')) {
        otherSegments.push(input.subarray(markerStart, segEnd));
      } else {
        strippedAny = true;
      }
    } else if (marker === 0xee) {
      if (startsWithAscii(payload, 'Adobe') && payload.length >= 12) {
        otherSegments.push(input.subarray(markerStart, segEnd));
      } else {
        strippedAny = true;
      }
    } else {
      // Strip COM (0xFE), IPTC/APP13 (0xED), APP3-APP12, APP15, and unknown metadata markers.
      strippedAny = true;
    }

    pos = segEnd;
  }

  if (!sawSof || !sawEoi || rawWidth <= 0 || rawHeight <= 0) {
    return null;
  }

  const chunks: Uint8Array[] = [new Uint8Array([0xff, 0xd8]), ...app0Segments];
  if (keepOrientationExif && orientation !== 1) {
    chunks.push(buildOrientationExifSegment(orientation));
  }
  chunks.push(...otherSegments, new Uint8Array([0xff, 0xd9]));

  const bytes = concatChunks(chunks);
  const rotated = orientation >= 5;

  return {
    bytes,
    orientation,
    rawWidth,
    rawHeight,
    uprightWidth: rotated ? rawHeight : rawWidth,
    uprightHeight: rotated ? rawWidth : rawHeight,
    hadMetadataStripped: strippedAny,
  };
}
