# Toolbin

A searchable, categorized explorer for saved X bookmarks and Instagram
posts — every tool, reel and bookmark worth keeping, tossed in one bin.

**Live:** https://tool-bin.vercel.app

## How it works

- **Data:** a public Google Sheet ("Toolbin") is the live source. The
  browser fetches `/api/posts`, a same-origin Vercel function that proxies
  the sheet CSV server-side (browser-direct sheet fetches break for
  signed-in Google users) with a 60s CDN cache, so appending a row makes
  a new card appear on refresh — no redeploy. The bundled
  `data/bookmarks.json` (80 records: 63 X + 17 Instagram) is only a
  fallback if the sheet fetch fails. Sheet columns:
  `platform,id,url,author_handle,author_name,posted_at,text,summary,category,tags,action,media,links,added_at,preview_url`
  (tags/media/links pipe-joined, category one of a fixed set of 10).
- **Static previews:** cards show a cached preview thumbnail (link only,
  streamed from X's CDN) plus the saved text. The thumbnail URL lives in
  the sheet's `preview_url` column, with `data/previews.json` as fallback.
  **Clicking a preview opens the original post on X/Instagram in a new
  tab** — the site never loads embeds or media in real time, and no media
  files are downloaded or stored.
- **UI:** scrapbook / neo-brutalist design, masonry card columns, search,
  category/platform/action dropdown filters with counts, sort, per-card
  category/action edits (kept in `localStorage`), and
  10-card paging with "Show more" (only the next 10 fetch previews, max 3 at a time). Fetched preview images are held in the browser Cache Storage by sw.js (cache-first for images only; HTML/app/api always network), so repeats do not refetch.
- **Public + indexable:** no login, by the owner's explicit choice.
  Full SEO (canonical, Open Graph/Twitter cards, JSON-LD, `robots.txt`
  allow + `sitemap.xml`) and Vercel Web Analytics
  (`/_vercel/insights/script.js`, cookieless; enable once in the Vercel
  dashboard under Project → Analytics).

## Adding a post (no redeploy)

Append one row to the Toolbin Google Sheet. For X posts, cache the
preview thumbnail at add-time so the card is static from the start:

```bash
python3 scripts/cache-previews.py --for-url "https://x.com/<handle>/status/<id>"
# prints the pbs.twimg.com thumbnail URL (metadata only, via fxtwitter)
```

Put that URL in the row's `preview_url` column (last column) in the same
append. Instagram blocks unauthenticated thumbnail fetches, so Instagram
rows with no resolvable thumbnail leave `preview_url` blank and show saved text + an "Open on
Instagram" link. Text-only/deleted X posts also stay blank.

To backfill any sheet rows missing `preview_url`:

```bash
python3 scripts/cache-previews.py --sheet   # fills the sheet column
python3 scripts/cache-previews.py           # refreshes data/previews.json
```

## Files

| File | Purpose |
|---|---|
| `index.html`, `app.js`, `styles.css` | The explorer shell and logic. |
| `middleware.js` | Vercel Routing Middleware: security headers + CSP (no embeds: `frame-src 'none'`). Legacy auth paths redirect to `/`. |
| `api/posts.js` | Same-origin proxy of the Google Sheet CSV (60s cache); the frontend's only data request. |
| `api/media.js` | Legacy same-origin X media-metadata helper (no longer called by the frontend). |
| `data/bookmarks.json` | Fallback snapshot (80 records). |
| `data/previews.json` | Fallback cached preview thumbnail links per X post id. |
| `robots.txt`, `sitemap.xml` | Indexing allowed; single-URL sitemap. |
| `vercel.json` | Defense-in-depth response headers. |
| `scripts/cache-previews.py` | Preview thumbnail caching (`--for-url`, `--sheet`, default refresh). |
| `scripts/sync-data.py` | Rebuild the fallback snapshot from source datasets. |
| `tests/` | Local verification suite (`npm test`), not deployed. |

## Develop / deploy

Static site, framework preset **Other**, no build command, no env vars.

```bash
npm test
node --check middleware.js && node --check app.js
# deploy production to the existing Vercel project x-bookmarks-explorer
```

Verify live: `/` 200 with canonical/OG/JSON-LD and no `noindex`,
`/robots.txt` allows crawling, `/sitemap.xml` 200, 80 records load.
