// Serves a stored preview thumbnail from Neon "Micro Projects"
// toolbin.previews (resized JPEG, thumbnails only — never full media).
// Immutable cache: a post's preview never changes; the service worker
// also cache-firsts it, so repeat views don't refetch.
// If no stored preview exists but the post has a preview_url source,
// redirect there so the card still shows something.
import { neonSqlUrl } from './posts.js';

export default async function handler(request, response) {
  const url = new URL(request.url, 'https://tool-bin.vercel.app');
  const platform = url.searchParams.get('platform') || '';
  const id = url.searchParams.get('id') || '';
  const connectionString = process.env.MICRO_PROJECTS_DATABASE_URL;
  if (!platform || !id || !connectionString) {
    response.setHeader('Cache-Control', 'no-store');
    return response.status(404).json({ error: 'no preview' });
  }
  try {
    const res = await fetch(neonSqlUrl(connectionString), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Neon-Connection-String': connectionString,
      },
      body: JSON.stringify({
        query: `SELECT pv.content_type, encode(pv.data,'base64') AS b64,
                       p.preview_url
                FROM toolbin.posts p
                LEFT JOIN toolbin.previews pv
                  ON pv.platform = p.platform AND pv.id = p.id
                WHERE p.platform = $1 AND p.id = $2`,
        params: [platform, id],
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Neon HTTP ${res.status}`);
    const { rows } = await res.json();
    const row = rows && rows[0];
    if (row && row.b64) {
      const bytes = Buffer.from(row.b64, 'base64');
      response.setHeader('Content-Type', row.content_type || 'image/jpeg');
      response.setHeader('Content-Length', String(bytes.length));
      response.setHeader(
        'Cache-Control',
        'public, max-age=31536000, immutable',
      );
      return response.status(200).send(bytes);
    }
    if (row && /^https:\/\//.test(row.preview_url || '')) {
      response.setHeader('Cache-Control', 'public, s-maxage=3600');
      response.setHeader('Location', row.preview_url);
      return response.status(302).send('');
    }
    response.setHeader('Cache-Control', 'no-store');
    return response.status(404).json({ error: 'no preview' });
  } catch (error) {
    console.error('api/preview failed:', error);
    response.setHeader('Cache-Control', 'no-store');
    return response.status(502).json({ error: 'preview unavailable' });
  }
}
