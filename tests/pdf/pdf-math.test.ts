import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync } from 'fflate';
import {
  ENCRYPTED_PDF_MESSAGE,
  UNREADABLE_PDF_MESSAGE,
  classifyPdfError,
} from '../../src/operations/pdf/pdf-errors.ts';
import {
  DEFAULT_PDF_IMAGE_PRESET_ID,
  PDF_IMAGE_PRESETS,
  buildPdfOutputFilename,
  computeImagePlacementOnPage,
  computeOrientedPdfImageDrawOptions,
  computePdfPagePixelDimensions,
  formatPageRanges,
  formatPdfOutputDimensionsSummary,
  normalizeRotation,
  parsePageRanges,
  preflightPdfToImages,
  reorderItems,
} from '../../src/operations/pdf/pdf-math.ts';
import { createZipBlob, deduplicateZipNames } from '../../src/utils/zip.ts';

test('parsePageRanges parses single pages, ranges, and rejects invalid inputs', () => {
  const valid = parsePageRanges('1-3, 5, 7-8', 10);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.groups, [[1, 2, 3], [5], [7, 8]]);
    assert.deepEqual(valid.flatPages, [1, 2, 3, 5, 7, 8]);
  }

  assert.equal(parsePageRanges('', 5).ok, false);
  assert.equal(parsePageRanges('0-2', 5).ok, false);
  assert.equal(parsePageRanges('1-6', 5).ok, false);
  assert.equal(parsePageRanges('4-2', 5).ok, false);
  assert.equal(parsePageRanges('abc', 5).ok, false);
  assert.equal(parsePageRanges('1,,3', 5).ok, false);
});

test('formatPageRanges collapses sorted contiguous page numbers', () => {
  assert.equal(formatPageRanges([]), '');
  assert.equal(formatPageRanges([5, 1, 2, 3, 7, 8, 2]), '1-3, 5, 7-8');
});

test('reorderItems moves elements immutably and clamps bounds', () => {
  assert.deepEqual(reorderItems(['a', 'b', 'c', 'd'], 2, 0), ['c', 'a', 'b', 'd']);
  assert.deepEqual(reorderItems(['a', 'b', 'c'], 0, 99), ['b', 'c', 'a']);
  assert.deepEqual(reorderItems(['only'], 0, 0), ['only']);
});

test('normalizeRotation wraps 90-degree increments cleanly', () => {
  assert.equal(normalizeRotation(0, 90), 90);
  assert.equal(normalizeRotation(270, 90), 0);
  assert.equal(normalizeRotation(0, -90), 270);
  assert.equal(normalizeRotation(90, -180), 270);
});

test('deduplicateZipNames and buildPdfOutputFilename produce clean unique names', () => {
  assert.deepEqual(
    deduplicateZipNames(['page.png', 'page.png', 'PAGE.PNG', 'other.pdf']),
    ['page.png', 'page (2).png', 'PAGE (3).PNG', 'other.pdf']
  );

  assert.equal(buildPdfOutputFilename('lecture.notes.pdf', 'merged', 'pdf'), 'lecture.notes-merged.pdf');
  assert.equal(buildPdfOutputFilename('slides.pdf', 'images', 'zip'), 'slides-images.zip');
});

test('computeImagePlacementOnPage handles fit, portrait/landscape auto-orientation, and margins', () => {
  const fit = computeImagePlacementOnPage(80, 120, 'fit', 24);
  assert.deepEqual(fit, {
    pageWidth: 80,
    pageHeight: 120,
    drawX: 0,
    drawY: 0,
    drawWidth: 80,
    drawHeight: 120,
  });

  const a4Landscape = computeImagePlacementOnPage(1600, 900, 'a4', 24);
  assert.ok(a4Landscape.pageWidth > a4Landscape.pageHeight);
  assert.ok(Math.abs(a4Landscape.drawWidth / a4Landscape.drawHeight - 1600 / 900) < 0.01);
  assert.ok(a4Landscape.drawX >= 24 && a4Landscape.drawY >= 24);

  const letterPortrait = computeImagePlacementOnPage(600, 1000, 'letter', 48);
  assert.ok(letterPortrait.pageHeight > letterPortrait.pageWidth);
  assert.ok(letterPortrait.drawX >= 48 && letterPortrait.drawY >= 48);
});

test('classifyPdfError maps encrypted, malformed, and abort errors accurately', () => {
  const abort = new DOMException('Aborted', 'AbortError');
  assert.equal(classifyPdfError(abort), abort);

  const encErr = classifyPdfError(new Error('Input document to PDFDocument.load is encrypted'));
  assert.equal(encErr.message, ENCRYPTED_PDF_MESSAGE);

  const badHeader = classifyPdfError(new Error('Failed to parse PDF document: No PDF header found'));
  assert.equal(badHeader.message, UNREADABLE_PDF_MESSAGE);
});

test('PDF_IMAGE_PRESETS and preflightPdfToImages enforce tier limits, page naming, and batch warnings', () => {
  assert.deepEqual(
    PDF_IMAGE_PRESETS.map((p) => [p.label, p.dpi]),
    [
      ['Fast & small', 200],
      ['Balanced', 300],
      ['High', 400],
      ['Ultra', 600],
    ]
  );
  assert.equal(DEFAULT_PDF_IMAGE_PRESET_ID, 'balanced');

  const a4 = { pageNumber: 1, widthPt: 595.28, heightPt: 841.89 };
  const a3 = { pageNumber: 1, widthPt: 841.89, heightPt: 1190.55 };
  const small = { pageNumber: 1, widthPt: 288, heightPt: 432 }; // 4 x 6 in

  // Exact A4 dimensions at Balanced (300 DPI)
  const a4Balanced = computePdfPagePixelDimensions(a4.widthPt, a4.heightPt, 300);
  assert.equal(a4Balanced.width, 2480);
  assert.equal(a4Balanced.height, 3508);

  // A4 at Ultra (34.8 MP): enabled on desktop, disabled on mobile with "Use High"
  const a4UltraDesktop = preflightPdfToImages([a4], [1], 'ultra', { tier: 'desktop' });
  assert.equal(a4UltraDesktop.selected.available, true);
  const a4UltraMobile = preflightPdfToImages([a4], [1], 'ultra', { tier: 'mobile' });
  assert.equal(a4UltraMobile.selected.available, false);
  assert.equal(a4UltraMobile.highestWorkingPresetId, 'high');
  assert.match(a4UltraMobile.selected.disabledReason ?? '', /Page 1 is too large for Ultra.*Use High\./);

  // Small 4x6 in page at Ultra (8.6 MP): enabled on both desktop and mobile
  assert.equal(preflightPdfToImages([small], [1], 'ultra', { tier: 'mobile' }).selected.available, true);

  // A3 at Ultra (69.6 MP): disabled on both desktop and mobile
  const a3UltraDesktop = preflightPdfToImages([a3], [1], 'ultra', { tier: 'desktop' });
  assert.equal(a3UltraDesktop.selected.available, false);
  assert.equal(a3UltraDesktop.highestWorkingPresetId, 'high');
  const a3BalancedMobile = preflightPdfToImages([a3], [1], 'balanced', { tier: 'mobile' });
  assert.equal(a3BalancedMobile.selected.available, false);
  assert.equal(a3BalancedMobile.highestWorkingPresetId, 'fast');
  assert.match(a3BalancedMobile.selected.disabledReason ?? '', /Use Fast & small\./);

  // Mixed-size doc with oversized page 3 names Page 3 explicitly
  const mixed = [
    { pageNumber: 1, widthPt: 595.28, heightPt: 841.89 },
    { pageNumber: 2, widthPt: 595.28, heightPt: 841.89 },
    { pageNumber: 3, widthPt: 841.89, heightPt: 1190.55 },
  ];
  const mixedUltra = preflightPdfToImages(mixed, [1, 2, 3], 'ultra', { tier: 'desktop' });
  assert.match(mixedUltra.selected.disabledReason ?? '', /Page 3 is too large for Ultra/);
  assert.match(
    formatPdfOutputDimensionsSummary(mixedUltra.presets[1]!),
    /2480 × 3508 px to 3508 × 4961 px \(3 pages\)/
  );
  assert.equal(
    formatPdfOutputDimensionsSummary(a4UltraDesktop.presets[1]!),
    '2480 × 3508 px'
  );

  // Equal-area portrait + landscape A4 pages break ties by width
  const rotatedPair = [
    { pageNumber: 1, widthPt: a4.heightPt, heightPt: a4.widthPt },
    { pageNumber: 2, widthPt: a4.widthPt, heightPt: a4.heightPt },
  ];
  const rotatedEval = preflightPdfToImages(rotatedPair, [1, 2], 'balanced', { tier: 'desktop' });
  assert.equal(
    formatPdfOutputDimensionsSummary(rotatedEval.selected),
    '2480 × 3508 px to 3508 × 2480 px (2 pages)'
  );

  // 50-page A4 at Balanced (~435 MP > 200 MP): triggers warning with split recommendation
  const fiftyA4 = Array.from({ length: 50 }, (_, idx) => ({
    pageNumber: idx + 1,
    widthPt: a4.widthPt,
    heightPt: a4.heightPt,
  }));
  const batch = preflightPdfToImages(
    fiftyA4,
    fiftyA4.map((p) => p.pageNumber),
    'balanced',
    { tier: 'desktop' }
  );
  assert.equal(batch.exceedsTotalWarning, true);
  assert.ok(batch.recommendedSplitBatchEndPage !== null && batch.recommendedSplitBatchEndPage < 50);
  assert.ok(batch.recommendedSplitBatchEndPage >= 20);
});

test('computeOrientedPdfImageDrawOptions maps unit-square corners accurately for all 8 EXIF orientations', () => {
  const dx = 10;
  const dy = 20;
  const dw = 80;
  const dh = 120;
  const transform = (
    opts: ReturnType<typeof computeOrientedPdfImageDrawOptions>,
    u: number,
    v: number
  ): [number, number] => {
    const rad = (opts.rotateDegrees * Math.PI) / 180;
    const sx = u * opts.width;
    const sy = v * opts.height;
    return [
      Math.round(opts.x + sx * Math.cos(rad) - sy * Math.sin(rad)),
      Math.round(opts.y + sx * Math.sin(rad) + sy * Math.cos(rad)),
    ];
  };

  const TL: [number, number] = [dx, dy + dh];
  const TR: [number, number] = [dx + dw, dy + dh];
  const BL: [number, number] = [dx, dy];
  const BR: [number, number] = [dx + dw, dy];

  // Expected PDF destination of raw (TL=(0,1), TR=(1,1), BL=(0,0), BR=(1,0))
  const expected: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, [[number, number], [number, number], [number, number], [number, number]]> = {
    1: [TL, TR, BL, BR],
    2: [TR, TL, BR, BL],
    3: [BR, BL, TR, TL],
    4: [BL, BR, TL, TR],
    5: [TL, BL, TR, BR],
    6: [TR, BR, TL, BL],
    7: [BR, TR, BL, TL],
    8: [BL, TL, BR, TR],
  };

  for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
    const opts = computeOrientedPdfImageDrawOptions(
      { drawX: dx, drawY: dy, drawWidth: dw, drawHeight: dh },
      orientation
    );
    const [eTL, eTR, eBL, eBR] = expected[orientation];
    assert.deepEqual(transform(opts, 0, 1), eTL, `orientation ${orientation} raw TL`);
    assert.deepEqual(transform(opts, 1, 1), eTR, `orientation ${orientation} raw TR`);
    assert.deepEqual(transform(opts, 0, 0), eBL, `orientation ${orientation} raw BL`);
    assert.deepEqual(transform(opts, 1, 0), eBR, `orientation ${orientation} raw BR`);
  }
});

test('createZipBlob builds valid ZIP archive readable by fflate unzipSync', async () => {
  const zipBlob = await createZipBlob(
    [
      { name: 'note.txt', data: new TextEncoder().encode('hello') },
      { name: 'note.txt', data: new TextEncoder().encode('world') },
    ],
    { level: 1 }
  );

  assert.equal(zipBlob.type, 'application/zip');
  const unzipped = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
  assert.deepEqual(Object.keys(unzipped).sort(), ['note (2).txt', 'note.txt']);
  assert.equal(new TextDecoder().decode(unzipped['note.txt']), 'hello');
  assert.equal(new TextDecoder().decode(unzipped['note (2).txt']), 'world');
});
