# Toolbin

A searchable, categorized explorer for saved X bookmarks and Instagram
posts — every tool, reel and bookmark worth keeping, tossed in one bin.

**Live:** https://tool-bin.vercel.app

## How it works

- **Data:** Neon project **"Micro Projects"** (one schema per
  micro-project), table `toolbin.posts`, is the live source since
  2026-12-30. The browser fetches `/api/posts`, a same-origin Vercel
  function that queries Neon server-side (HTTP SQL endpoint, connection
  string in the `MICRO_PROJECTS_DATABASE_URL` Vercel env var, never
  committed) and returns CSV with a 60s CDN cache, so inserting a row
  makes a new card appear on refresh — no redeploy. The old Google Sheet
  ("Toolbin") is backup only: `/api/posts` falls back to it if Neon is
  unreachable (`X-Toolbin-Source` header says which served), and the
  bundled `data/bookmarks.json` is the last-resort fallback. Columns:
  `platform,id,url,author_handle,author_name,posted_at,text,summary,category,tags,action,media,links,added_at,preview_url`
  (tags/media/links are `text[]` in Neon, pipe-joined in CSV; category
  one of a fixed set of 10; primary key `(platform,id)`, unique `url`).
- **Static previews:** cards show a cached preview thumbnail plus the
  saved text. Thumbnails themselves are stored (owner-approved
  2026-12-30, thumbnails only, never full media) in Neon
  `toolbin.previews` — resized to max width 640, JPEG q70 (~30 KB avg,
  70 previews ≈ 2.1 MB total) — and served same-origin by
  `/api/preview?platform=&id=` with immutable cache headers. The source
  thumbnail URL stays in `toolbin.posts.preview_url` for re-fetch, with
  `data/previews.json` as bundled fallback. Open buttons use daisyUI 5
  button design tokens (`btn btn-sm btn-neutral`) implemented in local
  CSS — no Tailwind/CDN, CSP stays tight.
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

Insert one row into `toolbin.posts`, then store its preview thumbnail.
For X posts, get the thumbnail URL at add-time:

```bash
python3 scripts/cache-previews.py --for-url "https://x.com/<handle>/status/<id>"
# prints the thumbnail URL (metadata only, via fxtwitter / og:image)

# insert the post (JSON on stdin; tags/media/links as arrays)
echo '{"platform":"x","id":"<id>","url":"https://x.com/<handle>/status/<id>",
  "author_handle":"@<handle>","author_name":"<name>","text":"...","summary":"...",
  "category":"<one of 10>","tags":["..."],"action":"Read","media":[],"links":[],
  "preview_url":"<thumbnail url from above>"}' \
  | python3 scripts/add-post.py --uri-file /tmp/micro-uri.txt

# fetch + resize + store the thumbnail itself in toolbin.previews
python3 scripts/store-previews.py --uri-file /tmp/micro-uri.txt --platform x --id <id>
```

Get `/tmp/micro-uri.txt` (chmod 600, never print/commit it) via the Neon
connector helper `neon_api.py connuri --project fancy-leaf-41277665
--branch-id br-dry-union-bon024kc --role neondb_owner --pooled`.
Posts with no resolvable thumbnail leave `preview_url` blank and show
saved text + an open button. `store-previews.py` with no `--id` backfills
every missing preview.

## Files

| File | Purpose |
|---|---|
| `index.html`, `app.js`, `styles.css` | The explorer shell and logic. |
| `middleware.js` | Vercel Routing Middleware: security headers + CSP (no embeds: `frame-src 'none'`). Legacy auth paths redirect to `/`. |
| `api/posts.js` | Queries Neon `toolbin.posts`, returns CSV (60s cache); Google Sheet backup fallback. |
| `api/preview.js` | Serves stored preview JPEGs from Neon `toolbin.previews` (immutable cache). |
| `api/og.js` | Serves `og.png` + `apple-touch-icon.png` from embedded base64 (see warning below). |
| `api/media.js` | Legacy same-origin X media-metadata helper (no longer called by the frontend). |
| `data/bookmarks.json` | Fallback snapshot (80 records). |
| `data/previews.json` | Fallback cached preview thumbnail links per X post id. |
| `robots.txt`, `sitemap.xml` | Indexing allowed; single-URL sitemap. |
| `vercel.json` | Defense-in-depth response headers. |
| `scripts/cache-previews.py` | Preview thumbnail URL lookup (`--for-url`). |
| `scripts/add-post.py` | Insert/upsert one post into Neon `toolbin.posts`. |
| `scripts/store-previews.py` | Fetch, resize (640px JPEG q70) and store thumbnails in `toolbin.previews`. |
| `scripts/sync-data.py` | Rebuild the fallback snapshot from source datasets. |
| `tests/` | Local verification suite (`npm test`), not deployed. |

## Develop / deploy

Static site, framework preset **Other**, no build command. One env var:
`MICRO_PROJECTS_DATABASE_URL` (Neon pooled connection string, set in
Vercel project settings only).

```bash
npm test
node --check middleware.js && node --check app.js
# deploy production to the existing Vercel project x-bookmarks-explorer
```

Verify live: `/` 200 with canonical/OG/JSON-LD and no `noindex`,
`/robots.txt` allows crawling, `/sitemap.xml` 200, `/api/posts` returns
100 records with `X-Toolbin-Source: neon`, previews load from `/api/preview`.

## ⚠️ Binary assets and deploys (read before deploying)

Vercel is Git-linked to `rmdir-sys32/toolbin`: **every GitHub push
auto-deploys production from the repo**, wiping anything only uploaded
manually. The repo is pushed via snapshot push, which is UTF-8 only, so
binary files (`og.png`, `apple-touch-icon.png`) **cannot live in the
repo** — on 2026-12-30 a Git auto-deploy overwrote a manual deploy and
`/og.png` 404'd.

Fix in place: both PNGs are embedded as base64 in `api/og.js` (a text
file, in the repo), and `vercel.json` rewrites `/og.png` → `/api/og`,
`/apple-touch-icon.png` → `/api/og?icon=1`. Any future binary asset
must get the same treatment (embed in a text route or generate at
request time) — never rely on a manual deploy carrying it. If the OG
art changes: rerun `scripts/make-og.py`, re-embed the new PNGs into
`api/og.js`, push, and curl-verify `/og.png` after the Git deploy.
