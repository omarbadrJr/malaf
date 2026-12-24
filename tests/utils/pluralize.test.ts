import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCount, pluralize } from '../../src/utils/pluralize.ts';

test('pluralize handles zero, singular, plural, large counts, and custom plural forms', () => {
  assert.equal(pluralize(0, 'page'), 'pages');
  assert.equal(pluralize(1, 'page'), 'page');
  assert.equal(pluralize(2, 'page'), 'pages');
  assert.equal(pluralize(1000, 'page'), 'pages');
  assert.equal(pluralize(1000000, 'page'), 'pages');

  assert.equal(pluralize(0, 'PDF', 'PDFs'), 'PDFs');
  assert.equal(pluralize(1, 'PDF', 'PDFs'), 'PDF');
  assert.equal(pluralize(2, 'PDF', 'PDFs'), 'PDFs');
  assert.equal(pluralize(0, 'entry', 'entries'), 'entries');
  assert.equal(pluralize(1, 'entry', 'entries'), 'entry');
  assert.equal(pluralize(2, 'entry', 'entries'), 'entries');
  assert.equal(pluralize(1, 'index', 'indices'), 'index');
  assert.equal(pluralize(1000, 'index', 'indices'), 'indices');
});

test('formatCount formats numbers with en-US grouping and applies singular/plural noun forms', () => {
  assert.equal(formatCount(0, 'word'), '0 words');
  assert.equal(formatCount(1, 'word'), '1 word');
  assert.equal(formatCount(2, 'word'), '2 words');
  assert.equal(formatCount(1000, 'word'), '1,000 words');
  assert.equal(formatCount(1000000, 'char'), '1,000,000 chars');

  assert.equal(formatCount(1, 'line'), '1 line');
  assert.equal(formatCount(2, 'line'), '2 lines');
  assert.equal(formatCount(1, 'page'), '1 page');
  assert.equal(formatCount(1000, 'page'), '1,000 pages');

  assert.equal(formatCount(1, 'PDF', 'PDFs'), '1 PDF');
  assert.equal(formatCount(2, 'PDF', 'PDFs'), '2 PDFs');
  assert.equal(formatCount(1, 'entry', 'entries'), '1 entry');
  assert.equal(formatCount(1000, 'entry', 'entries'), '1,000 entries');
});
