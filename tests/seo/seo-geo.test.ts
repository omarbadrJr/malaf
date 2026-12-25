import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const ORIGIN = 'https://malaf.omarbadr.tech';

interface PageRouteSpec {
  file: string;
  route: string;
  isTool: boolean;
}

const INDEXABLE_PAGES: readonly PageRouteSpec[] = [
  { file: 'index.html', route: '/', isTool: false },
  { file: 'crop-image.html', route: '/crop-image', isTool: true },
  { file: 'resize-image.html', route: '/resize-image', isTool: true },
  { file: 'convert-image.html', route: '/convert-image', isTool: true },
  { file: 'compress-image.html', route: '/compress-image', isTool: true },
  { file: 'merge-pdf.html', route: '/merge-pdf', isTool: true },
  { file: 'split-pdf.html', route: '/split-pdf', isTool: true },
  { file: 'reorder-pdf.html', route: '/reorder-pdf', isTool: true },
  { file: 'pdf-to-images.html', route: '/pdf-to-images', isTool: true },
  { file: 'pdf-to-markdown.html', route: '/pdf-to-markdown', isTool: true },
  { file: 'images-to-pdf.html', route: '/images-to-pdf', isTool: true },
  { file: 'markdown-to-pdf.html', route: '/markdown-to-pdf', isTool: true },
  { file: 'markdown-to-html.html', route: '/markdown-to-html', isTool: true },
  { file: 'markdown-editor.html', route: '/markdown-editor', isTool: true },
  { file: 'html-to-markdown.html', route: '/html-to-markdown', isTool: true },
  { file: 'supported-formats.html', route: '/supported-formats', isTool: false },
  { file: 'help.html', route: '/help', isTool: false },
  { file: 'privacy.html', route: '/privacy', isTool: false },
];

function decodeHtmlAndNormalize(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMeta(html: string, attr: 'name' | 'property', key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagRegex = new RegExp(`<meta\\b[^>]*\\b${attr}=["']${escaped}["'][^>]*>`, 'i');
  const match = html.match(tagRegex);
  if (!match) return null;
  const contentMatch = match[0].match(/\bcontent=["']([^"']*)["']/is);
  return contentMatch?.[1]?.replace(/\s+/g, ' ').trim() ?? null;
}

function extractCanonical(html: string): string | null {
  const linkMatch = html.match(/<link\b[^>]*\brel=["']canonical["'][^>]*>/i);
  if (!linkMatch) return null;
  const hrefMatch = linkMatch[0].match(/\bhref=["']([^"']*)["']/i);
  return hrefMatch?.[1]?.trim() ?? null;
}

function extractJsonLdGraphs(html: string): Array<Record<string, unknown>> {
  const matches = html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  const parsed: Array<Record<string, unknown>> = [];
  for (const m of matches) {
    const raw = (m[1] ?? '').trim();
    assert.ok(raw.length > 0, 'Empty JSON-LD script block');
    const obj = JSON.parse(raw) as Record<string, unknown>;
    parsed.push(obj);
  }
  return parsed;
}

test('robots.txt allows standard and AI search crawlers and declares canonical sitemap', () => {
  const robots = fs.readFileSync(path.join(PUBLIC_DIR, 'robots.txt'), 'utf8');
  assert.ok(robots.includes('User-agent: *'));
  assert.ok(robots.includes('Allow: /'));
  for (const bot of [
    'OAI-SearchBot',
    'GPTBot',
    'ChatGPT-User',
    'ClaudeBot',
    'PerplexityBot',
    'Google-Extended',
    'Applebot-Extended',
  ]) {
    assert.ok(robots.includes(`User-agent: ${bot}`), `Missing crawler section for ${bot}`);
  }
  assert.ok(robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`));
});

test('sitemap.xml contains exactly all 18 canonical URLs and excludes 404.html', () => {
  const sitemap = fs.readFileSync(path.join(PUBLIC_DIR, 'sitemap.xml'), 'utf8');
  const locs = Array.from(sitemap.matchAll(/<loc>(.*?)<\/loc>/g)).map((m) => m[1]?.trim());
  const expected = INDEXABLE_PAGES.map((p) => `${ORIGIN}${p.route}`);

  assert.equal(locs.length, expected.length);
  assert.equal(new Set(locs).size, expected.length);
  assert.ok(!locs.some((u) => u?.includes('404')));
  for (const url of expected) {
    assert.ok(locs.includes(url), `Missing URL in sitemap.xml: ${url}`);
  }
});

test('llms.txt and llms-full.txt document Malaf and link every indexable tool and info page', () => {
  const llms = fs.readFileSync(path.join(PUBLIC_DIR, 'llms.txt'), 'utf8');
  const llmsFull = fs.readFileSync(path.join(PUBLIC_DIR, 'llms-full.txt'), 'utf8');

  assert.ok(llms.startsWith('# Malaf\n'));
  assert.ok(llms.includes('\n> Malaf is a free'));
  assert.ok(llms.includes(`${ORIGIN}/llms-full.txt`));

  assert.ok(llmsFull.startsWith('# Malaf'));
  for (const page of INDEXABLE_PAGES.filter((p) => p.route !== '/')) {
    assert.ok(llms.includes(`${ORIGIN}${page.route}`), `llms.txt missing ${page.route}`);
    assert.ok(llmsFull.includes(`${ORIGIN}${page.route}`), `llms-full.txt missing ${page.route}`);
  }
});

test('_headers sets X-Robots-Tag on 404.html and cache headers on crawl endpoints', () => {
  const headers = fs.readFileSync(path.join(PUBLIC_DIR, '_headers'), 'utf8');
  assert.ok(headers.includes('/404.html\n  X-Robots-Tag: noindex, follow'));
  for (const route of ['/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt']) {
    assert.ok(headers.includes(`${route}\n`), `_headers missing rule for ${route}`);
  }
});

test('404.html uses noindex, has a single h1, and is registered in vite.config.ts', () => {
  const notFoundHtml = fs.readFileSync(path.join(ROOT_DIR, '404.html'), 'utf8');
  const viteConfig = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.ts'), 'utf8');

  assert.equal(extractMeta(notFoundHtml, 'name', 'robots'), 'noindex, follow');
  const h1s = notFoundHtml.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) ?? [];
  assert.equal(h1s.length, 1);
  assert.ok(decodeHtmlAndNormalize(h1s[0] ?? '').includes('Page not found'));
  assert.ok(viteConfig.includes("notFound: '404.html'"));
});

test('all 18 indexable HTML pages have unique titles, valid canonicals, OG/Twitter tags, JSON-LD graphs, and verbatim FAQ parity', () => {
  const seenTitles = new Set<string>();
  const seenDescriptions = new Set<string>();

  for (const page of INDEXABLE_PAGES) {
    const html = fs.readFileSync(path.join(ROOT_DIR, page.file), 'utf8');
    const expectedUrl = `${ORIGIN}${page.route}`;

    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
    assert.ok(titleMatch?.[1], `${page.file}: missing <title>`);
    const title = decodeHtmlAndNormalize(titleMatch[1]);
    assert.ok(title.includes('Malaf'), `${page.file}: title missing Malaf: ${title}`);
    assert.ok(!seenTitles.has(title), `${page.file}: duplicate title: ${title}`);
    seenTitles.add(title);

    const robots = extractMeta(html, 'name', 'robots');
    assert.ok(robots?.includes('index') && robots.includes('follow'), `${page.file}: bad robots meta`);

    const desc = extractMeta(html, 'name', 'description');
    assert.ok(desc && desc.length >= 50 && desc.length <= 165, `${page.file}: description length ${desc?.length}`);
    assert.ok(!seenDescriptions.has(desc), `${page.file}: duplicate description`);
    seenDescriptions.add(desc);

    assert.equal(extractCanonical(html), expectedUrl, `${page.file}: canonical mismatch`);
    assert.equal(extractMeta(html, 'property', 'og:site_name'), 'Malaf', page.file);
    assert.equal(extractMeta(html, 'property', 'og:url'), expectedUrl, page.file);
    assert.equal(extractMeta(html, 'property', 'og:image'), `${ORIGIN}/og-image.png`, page.file);
    assert.equal(extractMeta(html, 'name', 'twitter:card'), 'summary_large_image', page.file);
    assert.equal(extractMeta(html, 'name', 'twitter:image'), `${ORIGIN}/og-image.png`, page.file);

    const graphs = extractJsonLdGraphs(html);
    assert.equal(graphs.length, 1, `${page.file}: expected 1 JSON-LD block`);
    const graphItems = graphs[0]?.['@graph'];
    assert.ok(Array.isArray(graphItems), `${page.file}: missing @graph array`);

    const types = new Set(graphItems.map((item) => (item as Record<string, unknown>)['@type']));
    if (page.route === '/') {
      assert.ok(types.has('WebSite'));
      assert.ok(types.has('WebApplication'));
      assert.ok(types.has('ItemList'));
    } else {
      assert.ok(types.has('BreadcrumbList'), `${page.file}: missing BreadcrumbList`);
      if (page.isTool) {
        assert.ok(types.has('WebApplication'), `${page.file}: missing WebApplication`);
        assert.ok(types.has('FAQPage'), `${page.file}: missing FAQPage`);
      }
    }

    const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    assert.ok(mainMatch?.[1], `${page.file}: missing <main>`);
    const visibleMainText = decodeHtmlAndNormalize(mainMatch[1]);

    for (const item of graphItems) {
      const rec = item as Record<string, unknown>;
      if (rec['@type'] !== 'FAQPage') continue;
      const entities = rec['mainEntity'] as Array<Record<string, unknown>>;
      assert.ok(Array.isArray(entities) && entities.length >= 2, `${page.file}: expected >=2 FAQ items`);
      for (const q of entities) {
        const qName = String(q['name'] ?? '').replace(/\s+/g, ' ').trim();
        const aText = String(((q['acceptedAnswer'] as Record<string, unknown>) ?? {})['text'] ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        assert.ok(
          visibleMainText.includes(qName),
          `${page.file}: FAQ question missing verbatim in <main>: ${qName}`
        );
        assert.ok(
          visibleMainText.includes(aText),
          `${page.file}: FAQ answer missing verbatim in <main>: ${aText}`
        );
      }
    }
  }
});

test('index.html pre-renders all 14 tool links statically for non-JS search and AI crawlers', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  const toolRoutes = INDEXABLE_PAGES.filter((p) => p.isTool).map((p) => p.route);

  assert.equal(toolRoutes.length, 14);
  for (const route of toolRoutes) {
    assert.ok(
      indexHtml.includes(`href="${route}"`),
      `index.html missing static href="${route}" inside directory`
    );
  }
});

test('brand icons and manifest assets are valid binaries and clean SVGs', () => {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const icoMagic = Buffer.from([0x00, 0x00, 0x01, 0x00]);

  const manifest = JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'site.webmanifest'), 'utf8')
  ) as { icons: Array<{ src: string }> };
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, 'Empty manifest icons');

  const pngFiles = [
    'favicon-32x32.png',
    'apple-touch-icon.png',
    'og-image.png',
    ...manifest.icons.map((icon) => icon.src.replace(/^\//, '')),
  ];
  for (const rel of pngFiles) {
    const buf = fs.readFileSync(path.join(PUBLIC_DIR, rel));
    assert.ok(buf.subarray(0, 8).equals(pngMagic), `${rel}: invalid PNG signature`);
  }

  const icoBuf = fs.readFileSync(path.join(PUBLIC_DIR, 'favicon.ico'));
  assert.ok(icoBuf.subarray(0, 4).equals(icoMagic), 'favicon.ico: invalid ICO signature');

  for (const rel of ['favicon.svg', 'favicon-dark.svg', 'logo-mark.svg', 'logo-mark-dark.svg']) {
    const svg = fs.readFileSync(path.join(PUBLIC_DIR, rel), 'utf8').trim();
    assert.ok(svg.startsWith('<svg'), `${rel}: does not start with <svg`);
    const titles = Array.from(svg.matchAll(/<title>([\s\S]*?)<\/title>/g)).map((m) => m[1] ?? '');
    assert.equal(titles.length, 1, `${rel}: expected exactly 1 <title>, got ${titles.length}`);
    assert.ok(!titles[0]?.includes('.svg'), `${rel}: <title> leaks filename: ${titles[0]}`);
  }
});
