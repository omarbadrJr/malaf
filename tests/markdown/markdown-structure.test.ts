import assert from 'node:assert/strict';
import test from 'node:test';
import {
  lexMarkdownTokens,
  parseMarkdownRawHtml,
} from '../../src/operations/markdown/markdown-engine.ts';
import { preserveMarkdownTreeBlocks } from '../../src/operations/markdown/markdown-utils.ts';

const ISSUE_TREE = [
  'StudentID_FullName.zip',
  '├── report.pdf',
  '└── code/',
  '    ├── index.php',
  '    ├── add_book.php',
  '    ├── update_book.php',
  '    ├── delete_book.php',
  '    ├── add_note.php',
  '    ├── db.php',
  '    ├── database.sql',
  '    ├── css/',
  '    │   └── style.css',
  '    └── js/',
  '        └── script.js',
].join('\n');

test('preserveMarkdownTreeBlocks wraps un-fenced box-drawing directory trees while leaving surrounding prose intact', async () => {
  const markdown = [
    '## Required submission structure',
    '',
    'Create the project so the final ZIP has this structure, with no extra enclosing folder:',
    '',
    ISSUE_TREE,
    '',
    'Use these filenames exactly.',
  ].join('\n');

  const normalized = preserveMarkdownTreeBlocks(markdown);
  assert.ok(normalized.includes(`\`\`\`\n${ISSUE_TREE}\n\`\`\``));
  assert.ok(normalized.includes('Create the project so the final ZIP has this structure'));
  assert.ok(normalized.includes('Use these filenames exactly.'));

  const html = await parseMarkdownRawHtml(markdown);
  assert.ok(html.includes(`<pre><code>${ISSUE_TREE}\n</code></pre>`));
  assert.ok(!html.includes(`<p>StudentID_FullName.zip`));

  const tokens = await lexMarkdownTokens(markdown);
  const codeToken = tokens.find((token) => token.type === 'code');
  assert.ok(codeToken);
  assert.equal((codeToken as { text: string }).text, ISSUE_TREE);
});

test('preserveMarkdownTreeBlocks keeps ASCII trees, indentation-only listings, and unusual root lines', async () => {
  const asciiTree = ['project/', '|-- src/', '`-- README.md'].join('\n');
  const asciiHtml = await parseMarkdownRawHtml(asciiTree);
  assert.ok(asciiHtml.includes(`<pre><code>${asciiTree}\n</code></pre>`));

  const indentedTree = [
    'My Project/',
    '    index.html',
    '    src/',
    '        main.ts',
  ].join('\n');
  const indentedHtml = await parseMarkdownRawHtml(indentedTree);
  assert.ok(indentedHtml.includes(`<pre><code>${indentedTree}\n</code></pre>`));

  const treeWithoutRoot = ['├── one.txt', '└── two.txt'].join('\n');
  const noRootHtml = await parseMarkdownRawHtml(treeWithoutRoot);
  assert.ok(noRootHtml.includes(`<pre><code>${treeWithoutRoot}\n</code></pre>`));
});

test('preserveMarkdownTreeBlocks does not alter existing fenced blocks or ordinary prose', () => {
  const fenced = ['```text', ISSUE_TREE, '```'].join('\n');
  assert.equal(preserveMarkdownTreeBlocks(fenced), fenced);

  const prose = [
    'A normal paragraph stays prose',
    'even when it spans multiple source lines.',
    '',
    'Another paragraph.',
  ].join('\n');
  assert.equal(preserveMarkdownTreeBlocks(prose), prose);
});

test('preserveMarkdownTreeBlocks uses a longer fence when tree content contains backticks and keeps CRLF line endings', () => {
  const treeWithBackticks = ['root/', '└── ```name.txt'].join('\n');
  const wrapped = preserveMarkdownTreeBlocks(treeWithBackticks);
  assert.ok(wrapped.startsWith('````\n'));
  assert.ok(wrapped.endsWith('\n````'));

  const crlf = `Intro\r\n\r\n${ISSUE_TREE}\r\n`;
  const normalizedCrlf = preserveMarkdownTreeBlocks(crlf);
  assert.ok(normalizedCrlf.includes(`\`\`\`\r\n${ISSUE_TREE.replace(/\n/g, '\r\n')}\r\n\`\`\``));
});

test('directory tree code blocks escape raw HTML instead of rendering untrusted markup', async () => {
  const tree = ['root/', '├── <img src=x onerror=alert(1)>', '└── safe.txt'].join('\n');
  const html = await parseMarkdownRawHtml(tree);
  assert.ok(html.includes('<pre><code>'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
});

test('preserveMarkdownTreeBlocks leaves compact and aligned GFM tables untouched', async () => {
  const compactTable = ['|Name|Value|', '|---|---|', '|foo|bar|'].join('\n');
  assert.equal(preserveMarkdownTreeBlocks(compactTable), compactTable);
  const compactHtml = await parseMarkdownRawHtml(compactTable);
  assert.ok(compactHtml.includes('<table>'));
  assert.ok(!compactHtml.includes('<pre><code>'));

  const alignedTable = ['|Name|Value|', '|:---|---:|', '|foo|bar|'].join('\n');
  assert.equal(preserveMarkdownTreeBlocks(alignedTable), alignedTable);
  const alignedHtml = await parseMarkdownRawHtml(alignedTable);
  assert.ok(alignedHtml.includes('<table>'));
  assert.ok(!alignedHtml.includes('<pre><code>'));
});

test('preserveMarkdownTreeBlocks ignores inline triple-backtick spans when detecting fences', async () => {
  const markdown = [
    '```foo``` is inline.',
    '',
    'project/',
    '├── a.ts',
    '└── b.ts',
  ].join('\n');

  const normalized = preserveMarkdownTreeBlocks(markdown);
  assert.ok(normalized.includes('```\nproject/\n├── a.ts\n└── b.ts\n```'));
  const html = await parseMarkdownRawHtml(markdown);
  assert.ok(html.includes('<p><code>foo</code> is inline.</p>'));
  assert.ok(html.includes('<pre><code>project/\n├── a.ts\n└── b.ts\n</code></pre>'));
});
