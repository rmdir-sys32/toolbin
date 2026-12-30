'use strict';

// Toolbin (public deployment): X bookmarks and Instagram saved posts
// in one dashboard.
// Live data source: the public Toolbin Google Sheet, proxied same-origin
// via /api/posts (browser-direct sheet fetches break for signed-in Google
// users), so new rows appear on refresh with no redeploy. The bundled
// data/bookmarks.json snapshot is only a fallback if the proxy fails.
// This bundle contains NO saved-post data.
// Cards show a static cached preview thumbnail (record.preview_url from
// the sheet, else bundled data/previews.json) plus saved text. Clicking a
// preview opens the original post on X/Instagram in a new tab; this site
// never loads embeds or media in real time. Media files are never
// downloaded or stored here; thumbnails stream from the platform CDN.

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
const ACTIONS = ['Read', 'Try', 'Apply', 'Share', 'Archive'];
const EDITS_KEY = 'xbm-edits-v1';

const state = {
  records: [],
  edits: loadEdits(),
  query: '',
  category: '',
  platform: '',
  action: '',
  sort: 'newest',
  limit: 10,
  previews: {},
};
const PAGE_SIZE = 10;

const els = {
  status: document.getElementById('status'),
  search: document.getElementById('search'),
  categoryFilter: document.getElementById('categoryFilter'),
  platformFilter: document.getElementById('platformFilter'),
  actionFilter: document.getElementById('actionFilter'),
  sort: document.getElementById('sort'),
  grid: document.getElementById('grid'),
  empty: document.getElementById('empty'),
  loadMore: document.getElementById('loadMore'),
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
  });
}

function loadEdits() {
  try {
    const raw = localStorage.getItem(EDITS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveEdits() {
  try {
    localStorage.setItem(EDITS_KEY, JSON.stringify(state.edits));
  } catch {
    // Storage full/blocked: edits still apply for this session.
  }
}

function platformOf(record) {
  if (record.platform === 'instagram') return 'instagram';
  if (record.platform === 'web') return 'web';
  return 'x';
}

function platformLabel(record) {
  const p = platformOf(record);
  return p === 'instagram' ? 'Instagram' : p === 'web' ? 'Web' : 'X';
}

// Edit-storage key. X records keep their historical bare-id key so edits
// made before Instagram was added still apply; Instagram keys are
// prefixed so the two platforms can never collide.
function keyOf(record) {
  const base = String(record.id || record.url || '');
  return platformOf(record) === 'instagram' ? `instagram:${base}` : base;
}

// Record with this browser's category/action edits applied.
function effective(record) {
  const edit = state.edits[keyOf(record)] || {};
  return {
    ...record,
    category: CATEGORIES.includes(edit.category) ? edit.category : record.category,
    action: ACTIONS.includes(edit.action) ? edit.action : record.action,
    category_locked: Boolean(edit.category),
  };
}

const PLATFORM_HOSTS = {
  x: ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
};

function safePostUrl(record) {
  try {
    const url = new URL(record.url);
    if (url.protocol !== 'https:') return null;
    const hosts = PLATFORM_HOSTS[platformOf(record)];
    if (hosts && !hosts.includes(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

// ---------- Rendering ----------

function matches(record, eff) {
  if (state.category && eff.category !== state.category) return false;
  if (state.platform && platformOf(record) !== state.platform) return false;
  if (state.action && eff.action !== state.action) return false;
  if (!state.query) return true;
  const haystack = [
    record.text, record.summary, record.author_name, record.author_handle,
    eff.category, eff.action, platformOf(record), platformLabel(record),
    record.type || '',
    ...(Array.isArray(record.tags) ? record.tags : []),
  ].join(' ').toLowerCase();
  return state.query.toLowerCase().split(/\s+/).every((word) => haystack.includes(word));
}

function sorted(records) {
  const list = [...records];
  const time = (r) => {
    const t = Date.parse(r.posted_at || '');
    return Number.isNaN(t) ? 0 : t;
  };
  if (state.sort === 'oldest') list.sort((a, b) => time(a) - time(b));
  else if (state.sort === 'author') {
    list.sort((a, b) => String(a.author_name || '').localeCompare(String(b.author_name || '')));
  } else if (state.sort === 'category') {
    list.sort((a, b) => effective(a).category.localeCompare(effective(b).category) || time(b) - time(a));
  } else list.sort((a, b) => time(b) - time(a));
  return list;
}

// Category + platform dropdowns, rebuilt with live counts (edits applied
// for categories). Selection is preserved across re-renders.
function renderFilters() {
  const categoryCounts = new Map(CATEGORIES.map((c) => [c, 0]));
  const platformCounts = { x: 0, instagram: 0 };
  for (const record of state.records) {
    const category = effective(record).category;
    if (categoryCounts.has(category)) {
      categoryCounts.set(category, categoryCounts.get(category) + 1);
    }
    platformCounts[platformOf(record)] += 1;
  }
  const fill = (select, options, value) => {
    select.replaceChildren();
    for (const [optionValue, label] of options) {
      const opt = el('option', '', label);
      opt.value = optionValue;
      select.append(opt);
    }
    select.value = value;
  };
  fill(
    els.categoryFilter,
    [
      ['', `All categories (${state.records.length})`],
      ...CATEGORIES.map((c) => [c, `${c} (${categoryCounts.get(c)})`]),
    ],
    state.category,
  );
  fill(
    els.platformFilter,
    [
      ['', `All platforms (${state.records.length})`],
      ['x', `X (${platformCounts.x})`],
      ['instagram', `Instagram (${platformCounts.instagram})`],
    ],
    state.platform,
  );
}

function labelledSelect(labelText, options, value, onChange) {
  const label = el('label', '', labelText);
  const select = document.createElement('select');
  for (const option of options) {
    const opt = el('option', '', option);
    opt.value = option;
    select.append(opt);
  }
  select.value = options.includes(value) ? value : options[0];
  select.addEventListener('change', () => onChange(select.value));
  label.append(select);
  return label;
}

// Preview images load gently: max 3 at a time, only for rendered cards
// (first 10, then each Show More batch). The service worker caches each
// fetched preview in Cache Storage, so repeats don't refetch.
const previewQueue = [];
let previewsLoading = 0;
function queuePreview(img, link, record) {
  previewQueue.push({ img, link, record, retries: 0 });
  pumpPreviewQueue();
}
function pumpPreviewQueue() {
  while (previewsLoading < 3 && previewQueue.length) {
    const job = previewQueue.shift();
    if (!job.img.isConnected) continue;
    previewsLoading += 1;
    const done = () => { previewsLoading -= 1; pumpPreviewQueue(); };
    job.img.addEventListener('load', () => {
      job.link.classList.add('preview-loaded');
      done();
    }, { once: true });
    job.img.addEventListener('error', () => {
      if (job.retries < 1) {
        job.retries += 1;
        const sep = job.img.dataset.src.includes('?') ? '&' : '?';
        job.img.src = `${job.img.dataset.src}${sep}tb-retry=1`;
        return; // still loading; load/error handlers stay for retry
      }
      // Broken preview: drop the image box, leave saved text + open link.
      const open = el('a', 'open', `Open on ${platformLabel(job.record)} \u2197`);
      open.href = job.link.href;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      job.link.replaceWith(open);
      done();
    });
    job.img.src = job.img.dataset.src;
  }
}

function renderCard(record) {
  const eff = effective(record);
  const catIndex = Math.max(0, CATEGORIES.indexOf(eff.category));
  const card = el('article', `card cat-${catIndex}`);

  const who = el('div', 'who');
  const authorBox = el('div');
  authorBox.append(el('span', 'author', record.author_name || 'Unknown'));
  if (record.author_handle) {
    const handle = String(record.author_handle);
    authorBox.append(document.createTextNode(' '));
    authorBox.append(el('span', 'handle', handle.startsWith('@') ? handle : `@${handle}`));
  }
  const whoRight = el('div', 'who-right');
  whoRight.append(el('span', 'date', formatDate(record.posted_at)));
  who.append(authorBox, whoRight);
  card.append(who);

  const badges = el('div', 'badges');
  badges.append(
    el('span', `badge platform-badge platform-${platformOf(record)}`, platformLabel(record)),
    el('span', 'badge category-badge', eff.category),
    el('span', 'badge action-badge', eff.action),
  );
  card.append(badges);

  if (record.summary) card.append(el('div', 'summary', record.summary));

  const embed = el('div', 'embed');
  const fallback = el('div', 'fallback');
  fallback.append(el('span', 'note', 'Saved text:'));
  fallback.append(document.createTextNode(record.text || ''));
  // Static cached preview: sheet preview_url first, bundled previews.json
  // fallback. Clicking opens the original post in a new tab; no embed or
  // media is ever loaded on this site.
  const bundled = platformOf(record) === 'x'
    ? state.previews[String(record.id)] : null;
  const isHttps = (u) => /^https:\/\//.test(u || '');
  const previewUrl = isHttps(record.preview_url)
    ? record.preview_url
    : (bundled && isHttps(bundled.thumbnail) ? bundled.thumbnail : '');
  const postUrl = safePostUrl(record);
  if (previewUrl && postUrl) {
    const previewLink = el('a', 'preview');
    previewLink.href = postUrl;
    previewLink.target = '_blank';
    previewLink.rel = 'noopener noreferrer';
    previewLink.title = `Open on ${platformLabel(record)}`;
    const img = document.createElement('img');
    img.loading = 'eager';
    img.decoding = 'async';
    img.dataset.src = previewUrl;
    img.alt = 'Post preview';
    const placeholder = el('span', 'preview-placeholder', 'Loading preview…');
    const overlay = el('span', 'preview-overlay',
      `Open on ${platformLabel(record)} ↗`);
    previewLink.append(placeholder, img, overlay);
    embed.append(previewLink);
    queuePreview(img, previewLink, record);
  }
  embed.append(fallback);
  card.append(embed);

  if (Array.isArray(record.tags) && record.tags.length) {
    const tags = el('div', 'tags');
    for (const tag of record.tags) tags.append(el('span', 'tag', `#${tag}`));
    card.append(tags);
  }

  const controls = el('div', 'controls');
  controls.append(
    labelledSelect('Category', CATEGORIES, eff.category, (value) => {
      const key = keyOf(record);
      state.edits[key] = { ...(state.edits[key] || {}), category: value };
      saveEdits();
      render();
    }),
    labelledSelect('Action', ACTIONS, eff.action, (value) => {
      const key = keyOf(record);
      state.edits[key] = { ...(state.edits[key] || {}), action: value };
      saveEdits();
      render();
    }),
  );
  card.append(controls);

  const url = safePostUrl(record);
  if (url && !previewUrl) {
    const link = el('a', 'open', `Open on ${platformLabel(record)} ↗`);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    card.append(link);
  }
  return card;
}

let lastVisible = [];
function render() {
  renderFilters();
  lastVisible = sorted(state.records.filter((r) => matches(r, effective(r))));
  const visible = lastVisible;
  els.grid.replaceChildren(...visible.slice(0, state.limit).map(renderCard));
  els.empty.hidden = visible.length !== 0;
  els.loadMore.hidden = visible.length <= state.limit;
  els.loadMore.textContent =
    `Show more (${visible.length - Math.min(state.limit, visible.length)} left)`;
  const xCount = state.records.filter((r) => platformOf(r) === 'x').length;
  const igCount = state.records.filter((r) => platformOf(r) === 'instagram').length;
  const webCount = state.records.length - xCount - igCount;
  els.status.textContent =
    `${state.records.length} saved · ${xCount} X · ${igCount} Instagram` +
    (webCount ? ` · ${webCount} Web` : '') +
    ` · showing ${Math.min(state.limit, visible.length)} of ${visible.length}` +
    (state.category ? ` in ${state.category}` : '');
}

// ---------- Boot ----------

els.search.addEventListener('input', () => {
  state.query = els.search.value.trim();
  state.limit = PAGE_SIZE;
  render();
});
els.categoryFilter.addEventListener('change', () => {
  state.category = els.categoryFilter.value;
  state.limit = PAGE_SIZE;
  render();
});
els.platformFilter.addEventListener('change', () => {
  state.platform = els.platformFilter.value;
  state.limit = PAGE_SIZE;
  render();
});
els.actionFilter.addEventListener('change', () => {
  state.action = els.actionFilter.value;
  state.limit = PAGE_SIZE;
  render();
});
els.sort.addEventListener('change', () => {
  state.sort = els.sort.value;
  state.limit = PAGE_SIZE;
  render();
});
els.loadMore.addEventListener('click', () => {
  const start = state.limit;
  state.limit += PAGE_SIZE;
  // Append only the new cards; existing embeds keep playing/loaded.
  els.grid.append(...lastVisible.slice(start, state.limit).map(renderCard));
  els.loadMore.hidden = lastVisible.length <= state.limit;
  els.loadMore.textContent =
    `Show more (${lastVisible.length - Math.min(state.limit, lastVisible.length)} left)`;
});

// ---------- Data loading: /api/posts proxy, bundled fallback ----------

// Minimal RFC 4180 CSV parser: quoted fields, embedded commas/newlines,
// doubled quotes. Enough for the sheet, no library needed.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function splitList(value) {
  return String(value || '').split('|').map((s) => s.trim()).filter(Boolean);
}

function sheetRowsToRecords(rows) {
  const headers = rows[0].map((h) => h.trim());
  const seen = new Set();
  const records = [];
  for (const cells of rows.slice(1)) {
    const raw = {};
    headers.forEach((h, i) => { raw[h] = cells[i] ?? ''; });
    if (!raw.id || !raw.url) continue;
    const key = `${raw.platform}:${raw.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    records.push({
      platform: raw.platform === 'instagram' ? 'instagram' : 'x',
      id: raw.id,
      url: raw.url,
      author_handle: raw.author_handle,
      author_name: raw.author_name,
      posted_at: raw.posted_at,
      text: raw.text,
      summary: raw.summary,
      category: CATEGORIES.includes(raw.category) ? raw.category : 'Memes, Culture & Other',
      tags: splitList(raw.tags),
      action: ACTIONS.includes(raw.action) ? raw.action : 'Read',
      media: splitList(raw.media),
      links: splitList(raw.links),
      preview_url: raw.preview_url || '',
      extracted_at: raw.added_at,
      added_at: raw.added_at,
      batch: 'google-sheet',
    });
  }
  return records;
}

// fetch with a timeout that also works where AbortSignal.timeout is
// missing (older Safari threw on it, which could kill the load path).
async function fetchWithTimeout(url, options = {}, ms = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function loadRecords() {
  // 1) Same-origin proxy of the Google Sheet (api/posts.js). No browser
  // Google session, CORS, or CSP allowance for Google hosts involved.
  try {
    const response = await fetchWithTimeout('/api/posts', {
      credentials: 'same-origin',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (/^\s*</.test(text)) throw new Error('Proxy returned HTML, not CSV');
    const records = sheetRowsToRecords(parseCsv(text));
    if (!records.length) throw new Error('Proxy returned no rows');
    return records;
  } catch (proxyError) {
    // 2) Bundled snapshot must save the page if the proxy/sheet fails.
    console.warn('Sheet proxy load failed, using bundled snapshot:', proxyError);
    let lastError = proxyError;
    for (const path of ['/data/bookmarks.json', 'data/bookmarks.json']) {
      try {
        const response = await fetchWithTimeout(path, {
          credentials: 'same-origin', cache: 'no-store',
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const records = Array.isArray(data) ? data : data.bookmarks;
        if (!Array.isArray(records) || !records.length) {
          throw new Error('Unexpected data format');
        }
        return records;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }
}

async function loadPreviews() {
  try {
    const response = await fetch('/data/previews.json', {
      credentials: 'same-origin', cache: 'no-store',
    });
    if (!response.ok) return {};
    const data = await response.json();
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {}; // Previews are an optimization; cards work without them.
  }
}

// Populate the dropdowns immediately so they are never empty, and keep
// Show more hidden until records actually load.
els.loadMore.hidden = true;
renderFilters();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

(async () => {
  let records;
  let previews;
  try {
    [records, previews] = await Promise.all([loadRecords(), loadPreviews()]);
  } catch (error) {
    // Load failure only: neither proxy nor bundled snapshot worked.
    console.error('Could not load saved posts:', error);
    els.loadMore.hidden = true;
    els.status.textContent =
      'Could not load saved posts. Reload the page to try again.';
    return;
  }
  state.records = records;
  state.previews = previews;
  try {
    render();
  } catch (error) {
    // Data loaded fine; a display bug must not masquerade as a load error.
    console.error('Render failed after loading posts:', error);
    els.loadMore.hidden = true;
    els.status.textContent =
      `${records.length} saved posts loaded, but displaying them failed. ` +
      'Reload the page to try again.';
  }
})();
