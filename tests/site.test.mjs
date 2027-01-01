// Local verification for the PUBLIC Toolbin site (no login since 2026-12-24,
// by the owner's explicit choice). Run: npm test

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');

const CATEGORIES = [
  'AI Agents & Harnesses',
  'Coding Tools & Dev Productivity',
  'Startups, Building & Indie Hacking',
  'Jobs, Careers & Internships',
  'Tech News & Launches',
  'Tutorials & Learning Resources',
  'Design, UI & Product',
  'Community, Events & Hackathons',
  'Money, Business & Marketing',
  'Memes, Culture & Other',
];

test('data snapshot: 80 records (63 X + 17 Instagram), fixed 10 categories', () => {
  const records = JSON.parse(readFileSync(join(SITE, 'data', 'bookmarks.json'), 'utf8'));
  assert.equal(records.length, 80);
  assert.equal(records.filter((r) => r.platform === 'x').length, 63);
  assert.equal(records.filter((r) => r.platform === 'instagram').length, 17);
  const keys = new Set(records.map((r) => `${r.platform}:${r.id}`));
  assert.equal(keys.size, 80, 'platform+id must be unique');
  for (const record of records) {
    assert.ok(CATEGORIES.includes(record.category), record.category);
    assert.ok(record.summary, 'every record has a summary');
    if (record.platform === 'instagram') {
      const match = String(record.url).match(
        /^https:\/\/(www\.)?instagram\.com\/(reel|p)\/([A-Za-z0-9_-]+)\/?$/,
      );
      assert.ok(match, record.url);
      assert.equal(record.id, match[3], 'id matches Instagram shortcode');
    } else {
      assert.equal(record.platform, 'x');
      assert.match(String(record.url), /^https:\/\/(www\.)?(x|twitter)\.com\//);
    }
  }
});

test('category/platform filters are dropdowns, chips are gone', () => {
  const index = readFileSync(join(SITE, 'index.html'), 'utf8');
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  const styles = readFileSync(join(SITE, 'styles.css'), 'utf8');
  assert.match(index, /<select id="categoryFilter"/);
  assert.match(index, /<select id="platformFilter"/);
  assert.match(index, /All platforms/);
  assert.match(app, /All categories \(\$\{state\.records\.length\}\)/);
  assert.match(app, /Instagram \(\$\{platformCounts\.instagram\}\)/);
  for (const source of [index, app, styles]) {
    assert.ok(!/chip/i.test(source), 'chip markup/CSS/JS must be removed');
  }
  // No embeds at all: previews/saved text link out to the original post.
  assert.ok(!app.includes('/embed'), 'no platform embed URLs');
  assert.match(app, /Open on \$\{platformLabel\(record\)\}/);
  const middleware = readFileSync(join(SITE, 'middleware.js'), 'utf8');
  assert.match(middleware, /frame-src 'none'/);
});

test('site is public: no login gate, no auth files, no logout UI', () => {
  for (const gone of [
    'login.html', 'login.js', 'auth.js', 'session.js',
    'api/login.js', 'api/logout.js', 'api/auto-login.js',
  ]) {
    assert.ok(!existsSync(join(SITE, gone)), `${gone} must be removed`);
  }
  const index = readFileSync(join(SITE, 'index.html'), 'utf8');
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  assert.ok(!/logout/i.test(index + app), 'no logout UI');
  assert.ok(!app.includes('/login'), 'app must not send visitors to a login page');
  const middleware = readFileSync(join(SITE, 'middleware.js'), 'utf8');
  assert.ok(!/SITE_PASSWORD|SITE_USERNAME|checkAuth|hasValidSession|WWW-Authenticate/.test(middleware),
    'middleware must not check credentials');
  assert.ok(!/401|503/.test(middleware), 'middleware must not deny public requests');
  const vercel = readFileSync(join(SITE, 'vercel.json'), 'utf8');
  assert.ok(!vercel.includes('login'), 'no login rewrites');
});

test('middleware applies headers to all routes and redirects legacy auth paths', () => {
  const source = readFileSync(join(SITE, 'middleware.js'), 'utf8');
  assert.ok(!/matcher\s*:/.test(source), 'middleware must not scope itself with a matcher');
  assert.ok(!source.includes('noindex'), 'site is indexable by owner choice');
  assert.match(source, /Content-Security-Policy/);
  for (const path of ['/login', '/auto-login', '/api/login', '/api/logout']) {
    assert.ok(source.includes(`'${path}'`), `legacy path ${path} redirects home`);
  }
  assert.match(source, /Location: '\/'/);
});

test('no bookmark data baked into page assets (data loads from data/bookmarks.json)', () => {
  const records = JSON.parse(readFileSync(join(SITE, 'data', 'bookmarks.json'), 'utf8'));
  const publicFiles = [
    'index.html', 'app.js', 'styles.css', 'middleware.js',
    'api/media.js', 'api/posts.js', 'robots.txt', 'vercel.json', 'package.json',
  ];
  const bundle = publicFiles
    .map((name) => readFileSync(join(SITE, name), 'utf8'))
    .join('\n');
  for (const record of records) {
    for (const needle of [String(record.id), record.url, record.author_handle]) {
      if (needle) {
        assert.ok(!bundle.includes(needle), `baked ${needle} into page assets`);
      }
    }
    const summarySlice = String(record.summary || '').slice(0, 40);
    if (summarySlice.length >= 20) {
      assert.ok(!bundle.includes(summarySlice), `baked summary: ${summarySlice}`);
    }
  }
});

test('live data: /api/posts same-origin proxy first, bundled JSON fallback', () => {
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  // Browser must never fetch Google directly (signed-in redirect breakage).
  assert.ok(!app.includes('docs.google.com'), 'no browser-direct sheet fetch');
  assert.ok(!app.includes('gviz'), 'no browser-direct gviz fetch');
  assert.match(app, /fetchWithTimeout\('\/api\/posts'/);
  assert.match(app, /function parseCsv/);
  assert.match(app, /csvRowsToRecords\(parseCsv\(text\)\)/);
  // Fallback snapshot fetch exists and comes after the proxy attempt.
  assert.ok(app.indexOf("'/api/posts'") < app.indexOf("'/data/bookmarks.json'"));
  // Load errors and render errors are reported distinctly.
  assert.match(app, /Render failed after loading posts/);
  assert.match(app, /els\.loadMore\.hidden = true;\s*\nrenderFilters\(\);/);
  const middleware = readFileSync(join(SITE, 'middleware.js'), 'utf8');
  assert.match(middleware, /connect-src 'self'"/, 'same-origin only connect');
  assert.ok(!middleware.includes('googleusercontent'));
  const styles = readFileSync(join(SITE, 'styles.css'), 'utf8');
  assert.match(styles, /\[hidden\]\{display:none !important\}/,
    'hidden must win over #loadMore display:block');
  const posts = readFileSync(join(SITE, 'api', 'posts.js'), 'utf8');
  assert.match(posts, /107-eoJe5jIioPtIalrRFfoPqTxmcJnDJPBYwqvAyF_U/);
  assert.match(posts, /s-maxage=60/);
});

test('robots.txt allows indexing, points to sitemap, contains no data', () => {
  const robots = readFileSync(join(SITE, 'robots.txt'), 'utf8');
  assert.match(robots, /Allow:\s*\//);
  assert.match(robots, /Sitemap: https:\/\/tool-bin\.vercel\.app\/sitemap\.xml/);
  const sitemap = readFileSync(join(SITE, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /<loc>https:\/\/tool-bin\.vercel\.app\/<\/loc>/);
  const index = readFileSync(join(SITE, 'index.html'), 'utf8');
  assert.ok(!index.includes('noindex'));
  assert.match(index, /rel="canonical" href="https:\/\/tool-bin\.vercel\.app\/"/);
  assert.match(index, /property="og:title"/);
  assert.match(index, /property="og:image" content="https:\/\/tool-bin\.vercel\.app\/og\.png"/);
  assert.match(index, /property="og:image:width" content="1200"/);
  assert.match(index, /property="og:image:height" content="630"/);
  assert.match(index, /name="twitter:card" content="summary_large_image"/);
  assert.match(index, /name="twitter:image" content="https:\/\/tool-bin\.vercel\.app\/og\.png"/);
  assert.match(index, /rel="icon" href="\/favicon\.svg"/);
  assert.match(index, /rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
  assert.match(index, /class="wordmark" aria-label="Toolbin"/);
  assert.match(index, /class="bin-block">bin</);
  const og = readFileSync(join(SITE, 'og.png'));
  assert.equal(og.readUInt32BE(16), 1200); // PNG IHDR width
  assert.equal(og.readUInt32BE(20), 630); // PNG IHDR height
  assert.ok(og.length < 300 * 1024, `og.png too big: ${og.length}`);
  assert.match(index, /application\/ld\+json/);
  assert.match(index, /name="description"/);
  assert.match(index, /_vercel\/insights\/script\.js/);
  const vercel = readFileSync(join(SITE, 'vercel.json'), 'utf8');
  assert.ok(!vercel.includes('noindex'));
  const records = JSON.parse(readFileSync(join(SITE, 'data', 'bookmarks.json'), 'utf8'));
  for (const record of records) {
    assert.ok(!robots.includes(String(record.id)));
  }
});

test('site tree has no stray data files outside data/', () => {
  const walk = (dir, prefix = '') => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      if (statSync(path).isDirectory()) {
        if (name !== 'node_modules') walk(path, rel);
      } else if (name.endsWith('.json') && rel !== 'data/bookmarks.json' && rel !== 'data/previews.json') {
        assert.ok(
          ['package.json', 'vercel.json'].includes(rel),
          `unexpected JSON file that could carry data: ${rel}`,
        );
      }
    }
  };
  walk(SITE);
});

test('static cached previews: database preview_url first, click opens original, no embeds', () => {
  const previews = JSON.parse(readFileSync(join(SITE, 'data', 'previews.json'), 'utf8'));
  const records = JSON.parse(readFileSync(join(SITE, 'data', 'bookmarks.json'), 'utf8'));
  const xIds = new Set(records.filter((r) => r.platform === 'x').map((r) => String(r.id)));
  const entries = Object.entries(previews);
  assert.ok(entries.length >= 30, `expected cached previews, got ${entries.length}`);
  for (const [id, preview] of entries) {
    assert.ok(xIds.has(id), `preview for unknown X id ${id}`);
    assert.match(preview.thumbnail, /^https:\/\/pbs\.twimg\.com\//);
    assert.ok(['photo', 'video', 'gif'].includes(preview.type), preview.type);
  }
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  assert.match(app, /data\/previews\.json/);
  assert.match(app, /record\.preview_url/);
  assert.match(app, /preview_url: raw\.preview_url/);
  assert.match(app, /el\('a', 'preview'\)/);
  assert.match(app, /previewLink\.href = postUrl/);
  assert.match(app, /previewLink\.target = '_blank'/);
  assert.match(app, /Open on \$\{platformLabel\(record\)\}/);
  assert.ok(!app.includes('IntersectionObserver'), 'nothing auto-loads');
  assert.ok(!app.includes('createTweet'), 'no X embed on click');
  assert.ok(!app.includes('iframe'), 'no embed iframe created');
  assert.ok(!app.includes('Load media'), 'no click-to-load embed path');
  const styles = readFileSync(join(SITE, 'styles.css'), 'utf8');
  assert.match(styles, /\.preview\{[^}]*aspect-ratio:16\/10/);
  const middleware = readFileSync(join(SITE, 'middleware.js'), 'utf8');
  assert.match(middleware, /img-src[^"]*https:/);
});

test('no export buttons or export code (removed by owner choice)', () => {
  const index = readFileSync(join(SITE, 'index.html'), 'utf8');
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  assert.ok(!index.includes('exportCsv') && !index.includes('exportJson'));
  assert.ok(!/Export (CSV|JSON)/.test(index));
  assert.ok(!app.includes('exportCsv') && !app.includes('exportJson'));
});

test('no footer explanation box (removed by owner choice)', () => {
  const index = readFileSync(join(SITE, 'index.html'), 'utf8');
  assert.ok(!index.includes('<footer'));
  assert.ok(!index.includes('live in this one dashboard'));
});

test('column-multiple page size + service worker preview cache', () => {
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  const middleware = readFileSync(join(SITE, 'middleware.js'), 'utf8');
  assert.match(app, /function pageSize\(\) \{\s+return columnCount\(\) >= 3 \? 12 : 10;/);
  assert.match(app, /limit: null,/);
  assert.match(app, /state\.limit \+= pageSize\(\);/);
  assert.match(app, /Math\.ceil\(shown \/ size\) \* size/);
  assert.match(app, /queuePreview/);
  assert.match(app, /previewsLoading < 3/);
  assert.match(app, /preview-placeholder/);
  assert.match(app, /serviceWorker\.register\('\/sw\.js'\)/);
  const sw = readFileSync(join(SITE, 'sw.js'), 'utf8');
  assert.match(sw, /toolbin-previews-v2/);
  assert.match(sw, /\/api\/preview/);
  assert.match(sw, /destination !== 'image'/);
  assert.match(sw, /cache\.match/);
  assert.match(middleware, /worker-src 'self'/);
});

test('stored previews + daisyUI-style open buttons + status counts', () => {
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  const styles = readFileSync(join(SITE, 'styles.css'), 'utf8');
  // Stored Neon preview served same-origin, not hotlinked CDN.
  assert.match(app, /\/api\/preview\?platform=/);
  // Queue must not drop jobs for cards not yet in the DOM (the
  // "Loading preview…" forever bug).
  assert.ok(!app.includes('job.img.isConnected'));
  // Web platform preserved, counted, filterable.
  assert.match(app, /\['instagram','web'\]\.includes\(raw\.platform\)/);
  assert.match(app, /Web \(\$\{platformCounts\.web\}\)/);
  // Status updates after Show More.
  assert.match(app, /function updateStatus/);
  assert.match(app, /updateStatus\(\);\n\}\);/);
  // daisyUI btn tokens implemented locally, no CDN.
  assert.match(app, /btn btn-sm btn-neutral/);
  assert.match(app, /Open link/);
  assert.match(styles, /\.btn-neutral\{/);
  assert.match(styles, /\.btn:focus-visible/);
  assert.ok(!app.includes('cdn.jsdelivr') && !styles.includes('@import'));
  const preview = readFileSync(join(SITE, 'api', 'preview.js'), 'utf8');
  assert.match(preview, /toolbin\.previews/);
  assert.match(preview, /immutable/);
  assert.match(preview, /MICRO_PROJECTS_DATABASE_URL/);
});

test('JS masonry: explicit columns, optimized balancing, no CSS columns', () => {
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  const styles = readFileSync(join(SITE, 'styles.css'), 'utf8');
  // CSS multi-column (the gap bug) is gone; flex row of column containers.
  assert.ok(!/\.grid\{[^}]*columns:/.test(styles), 'no CSS multi-column grid');
  assert.match(styles, /\.grid\{\s*\n\s*display:flex/);
  assert.match(styles, /\.masonry-col\{/);
  assert.ok(!styles.includes('break-inside'), 'no column-break card rule');
  // Column count from container width, card min width 320.
  assert.match(app, /const CARD_MIN_WIDTH = 320;/);
  assert.match(app, /function columnCount\(\)/);
  assert.match(app, /els\.grid\.clientWidth/);
  // Placement is optimized, not in-order greedy: LPT seed, move/swap
  // local search, exact branch-and-bound for small sets, move
  // penalty so Show More shifts new cards before existing ones.
  assert.match(app, /function placeCards\(cards, newCards = \[\]\)/);
  assert.match(app, /function optimizeAssign\(sizes, cols, current, penalize\)/);
  assert.match(app, /function exactAssign\(/);
  assert.match(app, /function improveAssign\(/);
  assert.match(app, /const MOVE_PENALTY = 12;/);
  assert.match(app, /sizes\.length <= 26/);
  assert.match(app, /buckets\[assign\[i\]\]\.push\(card\)/);
  // Full render rebalances; Show More re-optimizes old + new.
  assert.match(app, /renderedCards = visible\.slice\(0, state\.limit\)/);
  assert.match(app, /layoutAll\(\);/);
  assert.match(app, /renderedCards\.push\(\.\.\.cards\);\s*\n\s*appendCards\(cards\);/);
  // Resize across a column-count breakpoint rebalances (debounced).
  assert.match(app, /window\.addEventListener\('resize'/);
  assert.match(app, /columnEls\.length === columnCount\(\)\) return;/);
  // Saved text hidden up front when a preview is expected (final card
  // height at measure time); failure shows it again + rebalances.
  assert.match(app, /fallback\.hidden = true;\s*\n\s*queuePreview/);
  assert.match(app, /job\.savedText\.hidden = false;/);
  assert.match(app, /scheduleRebalance\(\);/);
  // Tilt follows global order, not nth-child within a column.
  assert.match(app, /function tagCard\(card, index\)/);
  assert.match(styles, /\.card\.tilt-a\{/);
  assert.match(styles, /\.card\.tilt-b\{/);
});

test('saved text hidden once preview loads, kept in data + search', () => {
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  // Card passes its saved-text element into the preview queue...
  assert.match(app, /queuePreview\(img, previewLink, record, fallback\)/);
  // ...and a successful preview load hides it (About/summary stays).
  assert.match(app, /job\.savedText\.hidden = true/);
  assert.match(app, /record\.summary\) card\.append\(el\('div', 'summary'/);
  // Failure path brings saved text back as fallback.
  assert.match(app, /Broken preview: drop the image box, bring saved text back/);
  // Text remains in the record and searchable; only UI hides it.
  assert.match(app, /record\.text, record\.summary/);
  assert.match(app, /fallback\.append\(document\.createTextNode\(record\.text/);
});

test('random pick respects current filters, no immediate repeat', () => {
  const index = readFileSync(join(SITE, 'index.html'), 'utf8');
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  assert.match(index, /id="randomBtn"[^>]*class="random-btn"/);
  assert.match(index, /Surprise me/);
  assert.match(index, /<dialog id="spotlight"/);
  assert.match(index, /id="spotlightAgain"[^>]*>Pick another/);
  // Draws from lastVisible = search+category+platform+action filtered set.
  assert.match(app, /function pickRandom\(\)/);
  assert.match(app, /let pool = lastVisible;/);
  assert.match(app, /pool\.filter\(\(r\) => keyOf\(r\) !== lastPickKey\)/);
  assert.match(app, /els\.randomBtn\.disabled = visible\.length === 0;/);
  assert.match(app, /els\.spotlight\.showModal\(\)/);
});

test('SEO basics: robots meta, analytics script, descriptive alt', () => {
  const index = readFileSync(join(SITE, 'index.html'), 'utf8');
  const app = readFileSync(join(SITE, 'app.js'), 'utf8');
  assert.match(index, /<meta name="robots" content="index, follow">/);
  assert.match(index, /<html lang="en">/);
  assert.match(index, /src="\/_vercel\/insights\/script\.js"/);
  assert.match(app, /img\.alt = `Preview of saved post by/);
});
