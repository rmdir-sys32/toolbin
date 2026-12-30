// Same-origin data endpoint for Toolbin posts.
//
// Source of truth: Neon project "Micro Projects" (one schema per
// micro-project), table toolbin.posts. This function queries it
// server-side over Neon's HTTP SQL endpoint and returns CSV in the exact
// shape the frontend already parses, with a short CDN cache — inserting
// a row makes it appear within the cache window, no redeploy needed.
//
// Connection string comes from the MICRO_PROJECTS_DATABASE_URL env var
// (Vercel project settings only; never committed). If Neon is
// unreachable, we fall back to the old Google Sheet CSV (kept as backup)
// and say so in the X-Toolbin-Source header; if both fail, 502 and the
// frontend uses its bundled snapshot.

const SHEET_ID = '107-eoJe5jIioPtIalrRFfoPqTxmcJnDJPBYwqvAyF_U';
const SHEET_TAB = 'Toolbin';

export const SHEET_CSV_URL =
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq` +
  `?tqx=out:csv&sheet=${encodeURIComponent(SHEET_TAB)}`;

export const COLUMNS = [
  'platform', 'id', 'url', 'author_handle', 'author_name', 'posted_at',
  'text', 'summary', 'category', 'tags', 'action', 'media', 'links',
  'added_at', 'preview_url',
];

const QUERY =
  `SELECT ${COLUMNS.join(', ')} FROM toolbin.posts ORDER BY added_at DESC`;

export function neonSqlUrl(connectionString) {
  const host = new URL(connectionString).hostname.replace('-pooler', '');
  return `https://${host}/sql`;
}

function csvCell(value) {
  const text = Array.isArray(value)
    ? value.join('|')
    : value === null || value === undefined ? '' : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

export function rowsToCsv(rows) {
  const lines = [COLUMNS.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(COLUMNS.map((col) => csvCell(row[col])).join(','));
  }
  return lines.join('\n') + '\n';
}

export async function fetchNeonCsv(
  connectionString = process.env.MICRO_PROJECTS_DATABASE_URL,
  fetchImpl = fetch,
) {
  if (!connectionString) throw new Error('MICRO_PROJECTS_DATABASE_URL not set');
  const response = await fetchImpl(neonSqlUrl(connectionString), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Neon-Connection-String': connectionString,
    },
    body: JSON.stringify({ query: QUERY, params: [] }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Neon HTTP ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data.rows) || !data.rows.length) {
    throw new Error('Neon returned no rows');
  }
  return rowsToCsv(data.rows);
}

export async function fetchSheetCsv(fetchImpl = fetch) {
  const response = await fetchImpl(SHEET_CSV_URL, {
    headers: { accept: 'text/csv' },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Sheet HTTP ${response.status}`);
  const text = await response.text();
  // A sharing/redirect problem returns an HTML page, not CSV.
  if (/^\s*</.test(text) || !text.startsWith('"platform"')) {
    throw new Error('Sheet did not return Toolbin CSV');
  }
  return text;
}

export default async function handler(request, response) {
  let csv;
  let source;
  try {
    csv = await fetchNeonCsv();
    source = 'neon';
  } catch (neonError) {
    console.error('api/posts Neon query failed, trying sheet backup:', neonError);
    try {
      csv = await fetchSheetCsv();
      source = 'sheet-backup';
    } catch (sheetError) {
      console.error('api/posts sheet backup failed:', sheetError);
      response.setHeader('Cache-Control', 'no-store');
      return response.status(502).json({ error: 'posts unavailable' });
    }
  }
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('X-Toolbin-Source', source);
  response.setHeader(
    'Cache-Control',
    'public, s-maxage=60, stale-while-revalidate=300',
  );
  return response.status(200).send(csv);
}
