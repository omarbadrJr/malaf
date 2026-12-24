import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TOOLS,
  getToolSearchHaystack,
  getToolSearchTokens,
} from '../../src/components/tools.ts';

test('getToolSearchTokens normalizes case, diacritics, and whitespace', () => {
  assert.deepEqual(getToolSearchTokens(''), []);
  assert.deepEqual(getToolSearchTokens('   \t\n  '), []);
  assert.deepEqual(getToolSearchTokens('  PDF   Café  Resize '), ['pdf', 'cafe', 'resize']);
  assert.deepEqual(getToolSearchTokens('JPG\tPNG'), ['jpg', 'png']);
});

test('getToolSearchHaystack includes normalized name, description, formats, category, and keywords', () => {
  const cropTool = TOOLS.find((tool) => tool.id === 'crop-image');
  assert.ok(cropTool);
  const cropHaystack = getToolSearchHaystack(cropTool);
  for (const term of ['crop', 'image', 'webp', 'aspect ratio', 'photo']) {
    assert.ok(cropHaystack.includes(term), `expected haystack to include "${term}"`);
  }

  const splitTool = TOOLS.find((tool) => tool.id === 'split-pdf');
  assert.ok(splitTool);
  const splitHaystack = getToolSearchHaystack(splitTool);
  const multiWord = getToolSearchTokens('extract zip');
  assert.ok(multiWord.every((token) => splitHaystack.includes(token)));

  const customHaystack = getToolSearchHaystack({
    ...cropTool,
    keywords: ['Résumé'],
  });
  assert.ok(customHaystack.includes('resume'));
});
