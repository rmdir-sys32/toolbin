// Unit tests for api/posts.js, the same-origin Google Sheet proxy.
import assert from 'node:assert/strict';
import test from 'node:test';

import handler, { fetchSheetCsv, SHEET_CSV_URL } from '../api/posts.js';

const CSV = '"platform","id","url"\n"x","123","https://x.com/a/status/123"\n';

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

test('proxy URL targets the Toolbin sheet gviz CSV', () => {
  assert.match(
    SHEET_CSV_URL,
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/107-eoJe5jIioPtIalrRFfoPqTxmcJnDJPBYwqvAyF_U\/gviz\/tq\?tqx=out:csv&sheet=Toolbin$/,
  );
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

test('handler serves CSV with short public cache', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => CSV });
  try {
    const res = mockResponse();
    await handler({}, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, CSV);
    assert.match(res.headers['Content-Type'], /text\/csv/);
    assert.match(res.headers['Cache-Control'], /s-maxage=60/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('handler returns 502 JSON when sheet is unavailable', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('network down'); };
  try {
    const res = mockResponse();
    await handler({}, res);
    assert.equal(res.statusCode, 502);
    assert.deepEqual(res.body, { error: 'sheet unavailable' });
    assert.equal(res.headers['Cache-Control'], 'no-store');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
