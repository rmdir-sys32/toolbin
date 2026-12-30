#!/usr/bin/env python3
"""Cache static preview thumbnail LINKS for Toolbin records.

Metadata only, no account, no login, no credentials. Image/video files
are never downloaded or stored; only the thumbnail URL is saved and the
browser streams the image from the platform CDN.

Modes:
  (default)        Refresh data/previews.json from data/bookmarks.json
                   (X only, via the public fxtwitter API).
  --sheet          Backfill the `preview_url` column (last column) of the
                   live Toolbin Google Sheet for rows missing it. X rows
                   reuse data/previews.json first, then fxtwitter.
                   Instagram/web rows use the page og:image link
                   (metadata only); blanks stay text + open link.
  --for-url <url>  Print the preview thumbnail URL for one new X post
                   (used by the WhatsApp intake flow at add-time so the
                   sheet row is appended with preview_url already set).
                   Instagram/web URLs print their og:image link. Prints nothing
    for text-only / failures.
"""
import json
import re
import subprocess
import sys
import time
import html as html_lib
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BOOKMARKS = ROOT / "data" / "bookmarks.json"
PREVIEWS = ROOT / "data" / "previews.json"
DELAY_SECONDS = 0.35
SHEET_ID = "107-eoJe5jIioPtIalrRFfoPqTxmcJnDJPBYwqvAyF_U"
SHEET_TAB = "Toolbin"
SHEETS_CLI = "/opt/hatch/bin/hatch_gws_cli"


def fetch_preview(post_id):
    req = urllib.request.Request(
        f"https://api.fxtwitter.com/status/{post_id}",
        headers={"User-Agent": "toolbin-preview-cache/1.0"},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.load(resp)
    media = ((data.get("tweet") or {}).get("media") or {}).get("all") or []
    for item in media:
        thumb = item.get("thumbnail_url") or (
            item.get("url") if item.get("type") == "photo" else None
        )
        if thumb and thumb.startswith("https://pbs.twimg.com/"):
            return {"thumbnail": thumb, "type": item.get("type") or "photo"}
    return None


def fetch_og_image(url):
    """og:image thumbnail LINK from a public page (IG/web). No download
    of the image itself; returns '' when blocked/absent."""
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; ToolbinPreview/1.0)"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        page = resp.read(400000).decode("utf-8", "ignore")
    m = (re.search(r'property=["\']og:image["\'][^>]*content=["\']([^"\']+)', page)
         or re.search(r'content=["\']([^"\']+)["\'][^>]*property=["\']og:image', page))
    if not m:
        return ""
    return urllib.parse.urljoin(url, html_lib.unescape(m.group(1)))


def load_previews():
    if PREVIEWS.exists():
        return json.loads(PREVIEWS.read_text())
    return {}


def refresh_previews_json(force=False):
    records = json.loads(BOOKMARKS.read_text())
    x_ids = [str(r["id"]) for r in records
             if r.get("platform", "x") == "x" and str(r.get("id", "")).isdigit()]
    previews = {} if force else load_previews()
    todo = [i for i in x_ids if force or i not in previews]
    failed, no_media = [], []
    for n, post_id in enumerate(todo, 1):
        try:
            preview = fetch_preview(post_id)
        except Exception as exc:
            failed.append((post_id, str(exc)))
            preview = None
        if preview:
            previews[post_id] = preview
        elif post_id not in [f[0] for f in failed]:
            no_media.append(post_id)
        print(f"{n}/{len(todo)} {post_id} -> "
              f"{previews.get(post_id, {}).get('type', 'none')}", flush=True)
        time.sleep(DELAY_SECONDS)
    PREVIEWS.write_text(json.dumps(previews, indent=1, sort_keys=True) + "\n")
    print(f"X records: {len(x_ids)} | previews cached: {len(previews)} | "
          f"no media: {len(no_media)} | failed: {len(failed)}")
    for post_id, err in failed:
        print(f"  failed {post_id}: {err}")
    return previews


def sheets_call(method, params, body=None):
    cmd = [SHEETS_CLI, "sheets", "spreadsheets", "values", method,
           "--params", json.dumps(params)]
    if body is not None:
        cmd += ["--json", json.dumps(body)]
    out = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if out.returncode != 0:
        raise RuntimeError(f"sheets {method} failed: {out.stderr or out.stdout}")
    return json.loads(out.stdout)


def col_letter(index0):
    letter = ""
    n = index0 + 1
    while n:
        n, rem = divmod(n - 1, 26)
        letter = chr(65 + rem) + letter
    return letter


def backfill_sheet():
    data = sheets_call("get", {
        "spreadsheetId": SHEET_ID,
        "range": f"{SHEET_TAB}!A1:Z500",
    })
    rows = data.get("values") or []
    if not rows:
        raise RuntimeError("sheet returned no rows")
    headers = [h.strip() for h in rows[0]]
    if "preview_url" in headers:
        pcol = headers.index("preview_url")
    else:
        pcol = len(headers)
        headers.append("preview_url")
    platform_i = headers.index("platform")
    id_i = headers.index("id")
    media_i = headers.index("media") if "media" in headers else None

    previews = load_previews()
    counts = {"x_cached": 0, "x_text_only": 0, "x_failed": 0,
              "og_cached": 0, "og_blank": 0, "already": 0}
    url_i = headers.index("url") if "url" in headers else None
    values = [["preview_url"]]
    for row in rows[1:]:
        platform = row[platform_i] if len(row) > platform_i else ""
        post_id = str(row[id_i]) if len(row) > id_i else ""
        media = row[media_i] if media_i is not None and len(row) > media_i else ""
        existing = row[pcol] if len(row) > pcol else ""
        if existing:
            counts["already"] += 1
            values.append([existing])
            continue
        if platform in ("instagram", "web"):
            post_url = row[url_i] if url_i is not None and len(row) > url_i else ""
            thumb = ""
            if post_url.startswith("https://"):
                try:
                    thumb = fetch_og_image(post_url)
                except Exception as exc:
                    print(f"  og failed {post_url}: {exc}", flush=True)
                time.sleep(DELAY_SECONDS)
            counts["og_cached" if thumb else "og_blank"] += 1
            values.append([thumb])
            continue
        thumb = (previews.get(post_id) or {}).get("thumbnail", "")
        if not thumb and post_id.isdigit():
            try:
                preview = fetch_preview(post_id)
            except Exception as exc:
                print(f"  failed {post_id}: {exc}", flush=True)
                preview = None
                counts["x_failed"] += 1
            time.sleep(DELAY_SECONDS)
            if preview:
                previews[post_id] = preview
                thumb = preview["thumbnail"]
        if thumb:
            counts["x_cached"] += 1
        elif media.strip().lower() in ("", "none"):
            counts["x_text_only"] += 1
        elif counts["x_failed"] == 0 or True:
            # Media claimed but no thumbnail resolved (deleted/protected
            # or link-card only): count as failed only if not already.
            pass
        values.append([thumb])

    letter = col_letter(pcol)
    sheets_call("update", {
        "spreadsheetId": SHEET_ID,
        "range": f"{SHEET_TAB}!{letter}1:{letter}{len(values)}",
        "valueInputOption": "RAW",
    }, {"values": values})
    PREVIEWS.write_text(json.dumps(previews, indent=1, sort_keys=True) + "\n")
    total = len(rows) - 1
    filled = sum(1 for v in values[1:] if v[0])
    print(f"sheet rows: {total} | preview_url filled: {filled} | {counts}")
    return counts


def preview_for_url(url):
    match = re.search(r"(?:x\.com|twitter\.com)/[^/]+/status/(\d+)", url or "")
    if not match:
        try:
            return fetch_og_image(url) if (url or "").startswith("https://") else ""
        except Exception:
            return ""
    post_id = match.group(1)
    cached = (load_previews().get(post_id) or {}).get("thumbnail", "")
    if cached:
        return cached
    try:
        preview = fetch_preview(post_id)
    except Exception:
        return ""
    return preview["thumbnail"] if preview else ""


def main():
    args = sys.argv[1:]
    if "--for-url" in args:
        print(preview_for_url(args[args.index("--for-url") + 1]))
    elif "--sheet" in args:
        backfill_sheet()
    else:
        refresh_previews_json(force="--force" in args)


if __name__ == "__main__":
    main()
