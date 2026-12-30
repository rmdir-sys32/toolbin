// Unit tests for api/posts.js: Neon "Micro Projects" toolbin.posts is
// the source of truth, Google Sheet CSV is backup only.
import assert from 'node:assert/strict';
import test from 'node:test';

import handler, {
  fetchNeonCsv, fetchSheetCsv, neonSqlUrl, rowsToCsv, SHEET_CSV_URL,
} from '../api/posts.js';

const CSV = '"platform","id","url"\n"x","123","https://x.com/a/status/123"\n';
const FAKE_URI = 'postgresql://user:pass@ep-example-pooler.c-1.us-east-2.aws.neon.tech/neondb?sslmode=require';

function mockResponse() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('backup proxy URL targets the Toolbin sheet gviz CSV', () => {
  assert.match(
    SHEET_CSV_URL,
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/107-eoJe5jIioPtIalrRFfoPqTxmcJnDJPBYwqvAyF_U\/gviz\/tq\?tqx=out:csv&sheet=Toolbin$/,
  );
});

test('neonSqlUrl strips -pooler and targets /sql', () => {
  assert.equal(
    neonSqlUrl(FAKE_URI),
    'https://ep-example.c-1.us-east-2.aws.neon.tech/sql',
  );
});

test('rowsToCsv quotes cells, pipe-joins arrays, blanks nulls', () => {
  const csv = rowsToCsv([{
    platform: 'x', id: '1', url: 'https://x.com/a/status/1',
    author_handle: '@a', author_name: 'A "Q"', posted_at: null,
    text: 'hi, there', summary: 's', category: 'c',
    tags: ['one', 'two'], action: 'Read', media: [], links: [],
    added_at: '2026-12-30T00:00:00Z', preview_url: '',
  }]);
  assert.ok(csv.startsWith('"platform","id","url"'));
  assert.ok(csv.includes('"A ""Q"""'));
  assert.ok(csv.includes('"hi, there"'));
  assert.ok(csv.includes('"one|two"'));
});

test('fetchNeonCsv queries toolbin.posts and returns CSV', async () => {
  let seen;
  const fake = async (url, opts) => {
    seen = { url, opts };
    return {
      ok: true, status: 200,
      json: async () => ({ rows: [{ platform: 'x', id: '1', url: 'u', tags: [], media: [], links: [] }] }),
    };
  };
  const csv = await fetchNeonCsv(FAKE_URI, fake);
  assert.match(csv, /"platform","id"/);
  assert.match(seen.url, /\/sql$/);
  assert.match(JSON.parse(seen.opts.body).query, /FROM toolbin\.posts/);
  assert.equal(seen.opts.headers['Neon-Connection-String'], FAKE_URI);
  await assert.rejects(() => fetchNeonCsv('', fake), /not set/);
  const empty = async () => ({ ok: true, status: 200, json: async () => ({ rows: [] }) });
  await assert.rejects(() => fetchNeonCsv(FAKE_URI, empty), /no rows/);
});

test('fetchSheetCsv returns CSV and rejects HTML/error upstreams', async () => {
  const ok = async () => ({ ok: true, status: 200, text: async () => CSV });
  assert.equal(await fetchSheetCsv(ok), CSV);
  const html = async () => ({
    ok: true, status: 200, text: async () => '<html>sign in</html>',
  });
  await assert.rejects(() => fetchSheetCsv(html), /did not return/);
  const denied = async () => ({ ok: false, status: 403, text: async () => '' });
  await assert.rejects(() => fetchSheetCsv(denied), /HTTP 403/);
});

test('handler serves Neon CSV with source header and short cache', async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = process.env.MICRO_PROJECTS_DATABASE_URL;
  process.env.MICRO_PROJECTS_DATABASE_URL = FAKE_URI;
  globalThis.fetch = async () => ({
    ok: true, status: 200,
    json: async () => ({ rows: [{ platform: 'x', id: '1', url: 'u', tags: [], media: [], links: [] }] }),
  });
  try {
    const res = mockResponse();
    await handler({}, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['X-Toolbin-Source'], 'neon');
    assert.match(res.headers['Content-Type'], /text\/csv/);
    assert.match(res.headers['Cache-Control'], /s-maxage=60/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalEnv === undefined) delete process.env.MICRO_PROJECTS_DATABASE_URL;
    else process.env.MICRO_PROJECTS_DATABASE_URL = originalEnv;
  }
});

test('handler falls back to sheet backup when Neon fails', async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = process.env.MICRO_PROJECTS_DATABASE_URL;
  delete process.env.MICRO_PROJECTS_DATABASE_URL;
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => CSV });
  try {
    const res = mockResponse();
    await handler({}, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, CSV);
    assert.equal(res.headers['X-Toolbin-Source'], 'sheet-backup');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalEnv !== undefined) process.env.MICRO_PROJECTS_DATABASE_URL = originalEnv;
  }
});

test('handler returns 502 JSON when Neon and sheet both fail', async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = process.env.MICRO_PROJECTS_DATABASE_URL;
  delete process.env.MICRO_PROJECTS_DATABASE_URL;
  globalThis.fetch = async () => { throw new Error('network down'); };
  try {
    const res = mockResponse();
    await handler({}, res);
    assert.equal(res.statusCode, 502);
    assert.deepEqual(res.body, { error: 'posts unavailable' });
    assert.equal(res.headers['Cache-Control'], 'no-store');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalEnv !== undefined) process.env.MICRO_PROJECTS_DATABASE_URL = originalEnv;
  }
});
