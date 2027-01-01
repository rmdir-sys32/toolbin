'use strict';

// Toolbin (public deployment): X bookmarks and Instagram saved posts
// in one dashboard.
// Live data source: Neon "Micro Projects" table toolbin.posts, queried
// server-side by /api/posts (Google Sheet kept as backup only), so new
// rows appear on refresh with no redeploy. The bundled
// data/bookmarks.json snapshot is only a fallback if the proxy fails.
// This bundle contains NO saved-post data.
// Cards show a static cached preview thumbnail (record.preview_url from
// the database, else bundled data/previews.json) plus saved text. Clicking a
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
  limit: null, // set from pageSize() on first render
  previews: {},
};
// Page size must be a multiple of the column count. Real cards are
// uniformly tall, so 10 cards in 3 columns (4/3/3) leaves the
// 4-card column a whole card taller at the bottom no matter how
// assignment is optimized. 12 on desktop (4 per column), 10 on
// tablet (5 per column) and mobile (single column).
function pageSize() {
  return columnCount() >= 3 ? 12 : 10;
}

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
  randomBtn: document.getElementById('randomBtn'),
  spotlight: document.getElementById('spotlight'),
  spotlightCard: document.getElementById('spotlightCard'),
  spotlightNote: document.getElementById('spotlightNote'),
  spotlightAgain: document.getElementById('spotlightAgain'),
  spotlightClose: document.getElementById('spotlightClose'),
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
  const platformCounts = { x: 0, instagram: 0, web: 0 };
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
      ['web', `Web (${platformCounts.web})`],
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
// (first page, then each Show More batch). The service worker caches each
// fetched preview in Cache Storage, so repeats don't refetch.
const previewQueue = [];
let previewsLoading = 0;
function queuePreview(img, link, record, savedText) {
  previewQueue.push({ img, link, record, savedText, retries: 0 });
  pumpPreviewQueue();
}
function pumpPreviewQueue() {
  while (previewsLoading < 3 && previewQueue.length) {
    const job = previewQueue.shift();
    previewsLoading += 1;
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(job.timer);
      previewsLoading -= 1;
      pumpPreviewQueue();
    };
    job.timer = setTimeout(() => {
      job.img.dispatchEvent(new Event('error'));
    }, 15000);
    job.img.addEventListener('load', () => {
      job.link.classList.add('preview-loaded');
      // Preview loaded: About (summary) already says what the post is,
      // so hide saved text on this card. Text stays in the database and
      // in search; it only leaves the UI. Missing/failed preview keeps
      // saved text visible as the fallback.
      if (job.savedText) job.savedText.hidden = true;
      done();
    }, { once: true });
    job.img.addEventListener('error', () => {
      if (job.retries < 1) {
        job.retries += 1;
        const sep = job.img.dataset.src.includes('?') ? '&' : '?';
        job.img.src = `${job.img.dataset.src}${sep}tb-retry=1`;
        return; // still loading; load/error handlers stay for retry
      }
      // Broken preview: drop the image box, bring saved text back
      // (it was hidden up front for masonry height stability), leave
      // the open link, and rebalance columns for the taller card.
      if (job.savedText) job.savedText.hidden = false;
      const open = fillOpenButton(
        el('a', 'btn btn-sm btn-neutral open'), job.record);
      open.href = job.link.href;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      job.link.replaceWith(open);
      scheduleRebalance();
      done();
    });
    job.img.src = job.img.dataset.src;
  }
}

const PLATFORM_ICONS = {
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.9 2H22l-6.8 7.8L23.2 22h-6.3l-4.9-6.4L6.4 22H3.3l7.3-8.3L2.8 2h6.4l4.4 5.9L18.9 2zm-1.1 18h1.7L7.1 3.9H5.3L17.8 20z"/></svg>',
  instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2c3.2 0 3.6 0 4.9.1 3.3.1 4.8 1.7 4.9 4.9.1 1.3.1 1.6.1 4.8s0 3.6-.1 4.8c-.1 3.2-1.7 4.8-4.9 4.9-1.3.1-1.6.1-4.9.1s-3.6 0-4.8-.1c-3.3-.1-4.8-1.7-4.9-4.9C2.2 15.6 2.2 15.2 2.2 12s0-3.6.1-4.8C2.4 4 4 2.4 7.2 2.3 8.4 2.2 8.8 2.2 12 2.2zM12 0C8.7 0 8.3 0 7.1.1 2.7.3.3 2.7.1 7.1 0 8.3 0 8.7 0 12s0 3.7.1 4.9c.2 4.4 2.6 6.8 7 7 1.2.1 1.6.1 4.9.1s3.7 0 4.9-.1c4.4-.2 6.8-2.6 7-7 .1-1.2.1-1.6.1-4.9s0-3.7-.1-4.9c-.2-4.4-2.6-6.8-7-7C15.7 0 15.3 0 12 0zm0 5.9A6.1 6.1 0 1 0 18.1 12 6.1 6.1 0 0 0 12 5.9zm0 10.1A4 4 0 1 1 16 12a4 4 0 0 1-4 4zm7.9-10.4a1.4 1.4 0 1 1-2.9 0 1.4 1.4 0 0 1 2.9 0z"/></svg>',
  web: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2v7zM14 3v2h3.6l-9.8 9.8 1.4 1.4L19 6.4V10h2V3h-7z"/></svg>',
};
function openLabel(record) {
  const p = platformOf(record);
  return p === 'web' ? 'Open link' : `Open on ${platformLabel(record)}`;
}
function fillOpenButton(node, record) {
  const icon = el('span', 'btn-icon');
  icon.innerHTML = PLATFORM_ICONS[platformOf(record)];
  node.append(icon, document.createTextNode(openLabel(record)),
    el('span', 'btn-arrow', '\u2197'));
  return node;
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
  // Static cached preview: database preview_url first, bundled previews.json
  // fallback. Clicking opens the original post in a new tab; no embed or
  // media is ever loaded on this site.
  const bundled = platformOf(record) === 'x'
    ? state.previews[String(record.id)] : null;
  const isHttps = (u) => /^https:\/\//.test(u || '');
  const previewUrl = isHttps(record.preview_url)
    ? `/api/preview?platform=${encodeURIComponent(platformOf(record))}` +
      `&id=${encodeURIComponent(record.id)}`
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
    img.alt = `Preview of saved post by ${record.author_name || record.author_handle || 'unknown author'}`;
    const placeholder = el('span', 'preview-placeholder', 'Loading preview…');
    const overlay = fillOpenButton(
      el('span', 'btn btn-sm btn-neutral preview-overlay'), record);
    previewLink.append(placeholder, img, overlay);
    embed.append(previewLink);
    // A preview is expected (stored same-origin, or bundled), so hide
    // saved text up front: the card's height is then final when the
    // masonry layout measures it, instead of shrinking after the
    // preview loads and leaving a gap under its column. If the
    // preview fails, the queue shows saved text again + rebalances.
    fallback.hidden = true;
    queuePreview(img, previewLink, record, fallback);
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
    const link = fillOpenButton(
      el('a', 'btn btn-sm btn-neutral open'), record);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    card.append(link);
  }
  return card;
}

// ---------- JS masonry ----------
// CSS multi-column left big empty gaps under a column once preview
// loads changed card heights. Instead: explicit column containers in
// a flex row. Plain in-order greedy (each card into the currently
// shortest column) still left ~one tall card of bare background under
// the shorter columns, because a tall card arriving late lands on top
// of an already-full column. So placement is now an optimization:
// measure every card, then choose the column assignment that
// minimizes column-height imbalance — exact branch-and-bound for
// <=26 cards (initial 12, Show More 24, most filters), LPT +
// move/swap local search beyond that. All measuring and moving
// happens synchronously in the render task, before paint, so there
// is no visible reshuffle. Show More re-optimizes the whole set but
// pays a small penalty for moving an existing card, so new cards
// move first and existing ones only shift if the bottom gap really
// needs it. Moving DOM nodes keeps listeners and loaded previews.
const CARD_MIN_WIDTH = 320;
const COLUMN_GAP = 22;
const MOVE_PENALTY = 12; // px of imbalance worth moving an old card
let columnEls = [];
let renderedCards = []; // card nodes in display order

function columnCount() {
  const width = els.grid.clientWidth || 0;
  return Math.max(
    1, Math.floor((width + COLUMN_GAP) / (CARD_MIN_WIDTH + COLUMN_GAP)));
}

function ensureColumns(count) {
  if (columnEls.length === count && columnEls[0]
      && columnEls[0].parentNode === els.grid) return;
  columnEls = Array.from({ length: count }, () => el('div', 'masonry-col'));
  els.grid.replaceChildren(...columnEls);
}

// Effective size = card height + top margin + one column gap, so a
// column's height is sum(sizes) - COLUMN_GAP (no trailing gap).
function cardSize(card) {
  const margin = parseFloat(getComputedStyle(card).marginTop) || 0;
  return card.offsetHeight + margin + COLUMN_GAP;
}

function columnHeights(sizes, assign, cols) {
  const eff = new Array(cols).fill(0);
  const counts = new Array(cols).fill(0);
  assign.forEach((col, i) => { eff[col] += sizes[i]; counts[col] += 1; });
  return eff.map((h, c) => (counts[c] ? h - COLUMN_GAP : 0));
}

function assignmentScore(sizes, assign, cols, current, penalize) {
  const heights = columnHeights(sizes, assign, cols);
  const max = Math.max(...heights);
  const min = Math.min(...heights);
  let moved = 0;
  if (penalize) {
    assign.forEach((col, i) => {
      if (current[i] >= 0 && col !== current[i]) moved += 1;
    });
  }
  // Minimize the tallest column first, then the bottom gap, then
  // churn of already-visible cards.
  return 2 * max + (max - min) + moved * MOVE_PENALTY;
}

function greedyAssign(sizes, cols, order) {
  const eff = new Array(cols).fill(0);
  const assign = new Array(sizes.length).fill(0);
  for (const i of order) {
    let target = 0;
    for (let c = 1; c < cols; c += 1) {
      if (eff[c] < eff[target]) target = c;
    }
    assign[i] = target;
    eff[target] += sizes[i];
  }
  return assign;
}

// Local search: best single-card move or pair swap between any two
// columns, repeated until nothing improves the score.
function improveAssign(sizes, cols, assign, current, penalize) {
  let best = assignmentScore(sizes, assign, cols, current, penalize);
  for (let iter = 0; iter < 200; iter += 1) {
    let bestMove = null;
    let bestScore = best;
    for (let i = 0; i < sizes.length; i += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (c === assign[i]) continue;
        const from = assign[i];
        assign[i] = c;
        const score = assignmentScore(sizes, assign, cols, current, penalize);
        assign[i] = from;
        if (score < bestScore - 0.5) { bestScore = score; bestMove = [i, c, -1]; }
      }
    }
    for (let i = 0; i < sizes.length; i += 1) {
      for (let j = i + 1; j < sizes.length; j += 1) {
        if (assign[i] === assign[j]) continue;
        [assign[i], assign[j]] = [assign[j], assign[i]];
        const score = assignmentScore(sizes, assign, cols, current, penalize);
        [assign[i], assign[j]] = [assign[j], assign[i]];
        if (score < bestScore - 0.5) { bestScore = score; bestMove = [i, -1, j]; }
      }
    }
    if (!bestMove) break;
    const [i, c, j] = bestMove;
    if (j >= 0) [assign[i], assign[j]] = [assign[j], assign[i]];
    else assign[i] = c;
    best = bestScore;
  }
  return assign;
}

// Exact branch-and-bound (tallest card first) for small sets, seeded
// with the best heuristic score. Returns null if the node cap hits.
function exactAssign(sizes, cols, current, penalize, seed, seedScore) {
  const order = sizes.map((_, i) => i)
    .sort((a, b) => sizes[b] - sizes[a]);
  const total = sizes.reduce((a, b) => a + b, 0);
  const avg = total / cols - COLUMN_GAP;
  const eff = new Array(cols).fill(0);
  const counts = new Array(cols).fill(0);
  const assign = new Array(sizes.length).fill(0);
  let best = seed.slice();
  let bestScore = seedScore;
  let nodes = 0;
  let aborted = false;

  function dfs(k, movedPenalty) {
    if (aborted) return;
    nodes += 1;
    if (nodes > 300000) { aborted = true; return; }
    if (k === order.length) {
      const score = assignmentScore(sizes, assign, cols, current, penalize);
      if (score < bestScore) { bestScore = score; best = assign.slice(); }
      return;
    }
    const heights = eff.map((h, c) => (counts[c] ? h - COLUMN_GAP : 0));
    const maxLB = Math.max(Math.max(...heights), avg);
    const scoreLB = 2 * maxLB + Math.max(0, maxLB - avg) + movedPenalty;
    if (scoreLB >= bestScore) return;
    const i = order[k];
    const tried = new Set();
    const targets = [...Array(cols).keys()]
      .sort((a, b) => eff[a] - eff[b]);
    for (const c of targets) {
      if (!penalize && counts[c] === 0 && tried.has(0)) continue;
      if (counts[c] === 0) tried.add(0);
      assign[i] = c;
      eff[c] += sizes[i];
      counts[c] += 1;
      const penalty = penalize && current[i] >= 0 && c !== current[i]
        ? MOVE_PENALTY : 0;
      dfs(k + 1, movedPenalty + penalty);
      eff[c] -= sizes[i];
      counts[c] -= 1;
      if (aborted) return;
    }
  }
  dfs(0, 0);
  return aborted ? null : best;
}

function optimizeAssign(sizes, cols, current, penalize) {
  if (cols <= 1 || sizes.length <= cols) {
    return sizes.map((_, i) => Math.min(i, cols - 1));
  }
  const byHeight = sizes.map((_, i) => i)
    .sort((a, b) => sizes[b] - sizes[a]);
  const inOrder = sizes.map((_, i) => i);
  const seeds = [
    greedyAssign(sizes, cols, byHeight), // LPT: tallest first
    greedyAssign(sizes, cols, inOrder),
  ];
  if (penalize && current.some((c) => c >= 0)) {
    // Keep existing cards where they are, greedy-place only new ones.
    const keep = current.slice();
    const eff = new Array(cols).fill(0);
    keep.forEach((c, i) => { if (c >= 0) eff[c] += sizes[i]; });
    keep.forEach((c, i) => {
      if (c >= 0) return;
      let target = 0;
      for (let col = 1; col < cols; col += 1) {
        if (eff[col] < eff[target]) target = col;
      }
      keep[i] = target;
      eff[target] += sizes[i];
    });
    seeds.push(keep);
  }
  let best = null;
  let bestScore = Infinity;
  for (const seed of seeds) {
    const improved = improveAssign(
      sizes, cols, seed.slice(), current, penalize);
    const score = assignmentScore(sizes, improved, cols, current, penalize);
    if (score < bestScore) { bestScore = score; best = improved; }
  }
  // Exact pass only when heuristics left a visible bottom gap;
  // otherwise it would burn ~100ms proving a good layout optimal.
  const heights = columnHeights(sizes, best, cols);
  if (sizes.length <= 26
      && Math.max(...heights) - Math.min(...heights) > 120) {
    const exact = exactAssign(sizes, cols, current, penalize, best, bestScore);
    if (exact) best = exact;
  }
  return best;
}

// Place every rendered card: measure at column width, optimize the
// assignment, then distribute keeping display order within columns.
// `newCards` are the just-added batch (no move penalty); existing
// cards keep their column unless moving fixes the bottom gap.
function placeCards(cards, newCards = []) {
  const cols = columnEls.length;
  const current = cards.map((card) => columnEls.findIndex(
    (col) => col.contains(card)));
  const fresh = new Set(newCards);
  // New cards must be in the DOM at column width to measure; park
  // them in column 0 for this synchronous pass (no paint in between).
  for (const card of cards) {
    if (!card.parentNode) columnEls[0].append(card);
  }
  const sizes = cards.map(cardSize);
  const penalize = cards.some((card, i) => current[i] >= 0 && !fresh.has(card));
  const assign = optimizeAssign(sizes, cols, current, penalize);
  const buckets = Array.from({ length: cols }, () => []);
  cards.forEach((card, i) => buckets[assign[i]].push(card));
  buckets.forEach((bucket, c) => columnEls[c].replaceChildren(...bucket));
}

// Full rebalance: re-place every rendered card (filter/search/sort,
// resize breakpoint, preview-failure height change).
function layoutAll() {
  ensureColumns(columnCount());
  placeCards(renderedCards);
}

// Show More: optimize old + new together, existing cards penalized
// for moving. Column-count change falls back to the same path.
function appendCards(cards) {
  ensureColumns(columnCount());
  placeCards(renderedCards, cards);
}

let rebalanceTimer = null;
function scheduleRebalance() {
  clearTimeout(rebalanceTimer);
  rebalanceTimer = setTimeout(() => {
    if (renderedCards.length) layoutAll();
  }, 60);
}

// Scrapbook tilt by global order (was nth-child before columns split
// the DOM order).
function tagCard(card, index) {
  const nth = index + 1;
  if (nth % 3 === 2) card.classList.add('tilt-a');
  if (nth % 4 === 3) card.classList.add('tilt-b');
  return card;
}

// Font swap can change card heights after first placement.
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => scheduleRebalance());
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!renderedCards.length || columnEls.length === columnCount()) return;
    // Breakpoint crossed: round the limit up to a multiple of the
    // new page size so columns stay even, never hiding loaded cards.
    const size = pageSize();
    const shown = Math.min(state.limit, lastVisible.length);
    const adjusted = Math.ceil(shown / size) * size;
    if (adjusted !== state.limit) {
      state.limit = adjusted;
      render();
    } else {
      layoutAll();
    }
  }, 150);
});

let lastVisible = [];
function render() {
  if (!state.limit) state.limit = pageSize();
  renderFilters();
  lastVisible = sorted(state.records.filter((r) => matches(r, effective(r))));
  const visible = lastVisible;
  renderedCards = visible.slice(0, state.limit)
    .map((record, i) => tagCard(renderCard(record), i));
  layoutAll();
  els.empty.hidden = visible.length !== 0;
  els.randomBtn.disabled = visible.length === 0;
  els.loadMore.hidden = visible.length <= state.limit;
  els.loadMore.textContent =
    `Show more (${visible.length - Math.min(state.limit, visible.length)} left)`;
  updateStatus(visible);
}

function updateStatus(visible = lastVisible) {
  const xCount = state.records.filter((r) => platformOf(r) === 'x').length;
  const igCount = state.records.filter((r) => platformOf(r) === 'instagram').length;
  const webCount = state.records.filter((r) => platformOf(r) === 'web').length;
  els.status.textContent =
    `${state.records.length} saved · ${xCount} X · ${igCount} Instagram` +
    (webCount ? ` · ${webCount} Web` : '') +
    ` · showing ${Math.min(state.limit, visible.length)} of ${visible.length}` +
    (state.category ? ` in ${state.category}` : '');
}

// ---------- Random pick (respects current filters) ----------
// lastVisible already has search + category + platform + action
// filters applied (sort order is irrelevant to a random draw), so the
// pick is simply a random entry from it. Shown in a spotlight dialog
// so it works even when the card is beyond the rendered batch and the
// masonry grid stays untouched.
let lastPickKey = null;
function pickRandom() {
  if (!lastVisible.length) return;
  let pool = lastVisible;
  if (pool.length > 1 && lastPickKey) {
    const rest = pool.filter((r) => keyOf(r) !== lastPickKey);
    if (rest.length) pool = rest; // never repeat the same pick twice
  }
  const record = pool[Math.floor(Math.random() * pool.length)];
  lastPickKey = keyOf(record);
  els.spotlightNote.textContent =
    `Random pick from ${lastVisible.length} post${lastVisible.length === 1 ? '' : 's'}` +
    ' matching your current filters. Open it and try it.';
  els.spotlightCard.replaceChildren(renderCard(record));
  if (!els.spotlight.open) els.spotlight.showModal();
}

// ---------- Boot ----------

els.search.addEventListener('input', () => {
  state.query = els.search.value.trim();
  state.limit = pageSize();
  render();
});
els.categoryFilter.addEventListener('change', () => {
  state.category = els.categoryFilter.value;
  state.limit = pageSize();
  render();
});
els.platformFilter.addEventListener('change', () => {
  state.platform = els.platformFilter.value;
  state.limit = pageSize();
  render();
});
els.actionFilter.addEventListener('change', () => {
  state.action = els.actionFilter.value;
  state.limit = pageSize();
  render();
});
els.sort.addEventListener('change', () => {
  state.sort = els.sort.value;
  state.limit = pageSize();
  render();
});
els.randomBtn.addEventListener('click', pickRandom);
els.spotlightAgain.addEventListener('click', pickRandom);
els.spotlightClose.addEventListener('click', () => els.spotlight.close());
els.spotlight.addEventListener('click', (event) => {
  if (event.target === els.spotlight) els.spotlight.close();
});
els.loadMore.addEventListener('click', () => {
  const start = state.limit;
  state.limit += pageSize();
  // Append the new batch and re-optimize column balance; existing
  // cards move only if the bottom gap needs it (move penalty), and
  // moving a node never reloads its preview.
  const cards = lastVisible.slice(start, state.limit)
    .map((record, i) => tagCard(renderCard(record), start + i));
  renderedCards.push(...cards);
  appendCards(cards);
  els.loadMore.hidden = lastVisible.length <= state.limit;
  els.loadMore.textContent =
    `Show more (${lastVisible.length - Math.min(state.limit, lastVisible.length)} left)`;
  updateStatus();
});

// ---------- Data loading: /api/posts proxy, bundled fallback ----------

// Minimal RFC 4180 CSV parser: quoted fields, embedded commas/newlines,
// doubled quotes. Enough for our CSV, no library needed.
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

function csvRowsToRecords(rows) {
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
      platform: ['instagram','web'].includes(raw.platform) ? raw.platform : 'x',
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
      batch: 'neon',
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
  // 1) Same-origin endpoint backed by Neon (api/posts.js). No browser
  // database/Google session, CORS, or extra CSP allowance involved.
  try {
    const response = await fetchWithTimeout('/api/posts', {
      credentials: 'same-origin',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (/^\s*</.test(text)) throw new Error('Proxy returned HTML, not CSV');
    const records = csvRowsToRecords(parseCsv(text));
    if (!records.length) throw new Error('Proxy returned no rows');
    return records;
  } catch (proxyError) {
    // 2) Bundled snapshot must save the page if the endpoint fails.
    console.warn('Posts endpoint load failed, using bundled snapshot:', proxyError);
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
