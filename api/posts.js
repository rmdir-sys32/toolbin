// Same-origin proxy for the Toolbin Google Sheet.
//
// Why: fetching docs.google.com/gviz directly from the browser is fragile
// for signed-in Google users (redirects to a /u/0/ "file does not exist"
// page) and needs CSP/CORS allowances for Google hosts. This function
// fetches the sheet CSV server-side — no browser Google session involved —
// and returns it same-origin. The sheet stays the source of truth: append
// a row there and it appears here within the short cache window, no
// redeploy needed. The sheet is anyone-with-link viewer by owner choice;
// this route serves the same public rows the page always showed.

const SHEET_ID = '107-eoJe5jIioPtIalrRFfoPqTxmcJnDJPBYwqvAyF_U';
const SHEET_TAB = 'Toolbin';

export const SHEET_CSV_URL =
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq` +
  `?tqx=out:csv&sheet=${encodeURIComponent(SHEET_TAB)}`;

export async function fetchSheetCsv(fetchImpl = fetch) {
  const response = await fetchImpl(SHEET_CSV_URL, {
    headers: { accept: 'text/csv' },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Sheet HTTP ${response.status}`);
  const text = await response.text();
  // A sharing/redirect problem returns an HTML page, not CSV. Reject it
  // loudly so the client falls back to the bundled snapshot.
  if (/^\s*</.test(text) || !text.startsWith('"platform"')) {
    throw new Error('Sheet did not return Toolbin CSV');
  }
  return text;
}

export default async function handler(request, response) {
  try {
    const csv = await fetchSheetCsv();
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Cache-Control',
      'public, s-maxage=60, stale-while-revalidate=300',
    );
    return response.status(200).send(csv);
  } catch (error) {
    console.error('api/posts sheet fetch failed:', error);
    response.setHeader('Cache-Control', 'no-store');
    return response.status(502).json({ error: 'sheet unavailable' });
  }
}
