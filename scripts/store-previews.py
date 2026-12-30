#!/usr/bin/env python3
"""Fetch preview thumbnails, resize/compress, store in Neon toolbin.previews.

Thumbnails only (never full media/video). Max width 640, JPEG quality 70.
Source link stays in toolbin.posts.preview_url for re-fetch.
URI from MICRO_PROJECTS_DATABASE_URL env or --uri-file (never printed).

  python3 scripts/store-previews.py --uri-file /tmp/micro-uri.txt           # all missing
  python3 scripts/store-previews.py --uri-file /tmp/micro-uri.txt --platform x --id 123
"""
import argparse, base64, io, json, os, sys, urllib.request
from urllib.parse import urlparse
from PIL import Image

p = argparse.ArgumentParser()
p.add_argument('--uri-file'); p.add_argument('--platform'); p.add_argument('--id')
p.add_argument('--force', action='store_true')
a = p.parse_args()
URI = os.environ.get('MICRO_PROJECTS_DATABASE_URL') or open(a.uri_file).read().strip()
HOST = urlparse(URI).hostname.replace('-pooler', '')

def q(sql, params=None):
    req = urllib.request.Request(f'https://{HOST}/sql',
        data=json.dumps({'query': sql, 'params': params or []}).encode(),
        headers={'Content-Type': 'application/json', 'Neon-Connection-String': URI})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)

q("""CREATE TABLE IF NOT EXISTS toolbin.previews (
  platform text NOT NULL, id text NOT NULL,
  content_type text NOT NULL DEFAULT 'image/jpeg',
  data bytea NOT NULL, width int, height int,
  source_url text NOT NULL DEFAULT '',
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, id),
  FOREIGN KEY (platform, id) REFERENCES toolbin.posts(platform, id) ON DELETE CASCADE
)""")

where = "p.preview_url <> ''"
params = []
if a.platform and a.id:
    where += " AND p.platform=$1 AND p.id=$2"; params = [a.platform, a.id]
elif not a.force:
    where += " AND pv.id IS NULL"
rows = q(f"""SELECT p.platform, p.id, p.preview_url FROM toolbin.posts p
  LEFT JOIN toolbin.previews pv ON pv.platform=p.platform AND pv.id=p.id
  WHERE {where} ORDER BY p.platform, p.id""", params)['rows']
print(f'{len(rows)} previews to store')
ok = fail = total_bytes = 0
for r in rows:
    try:
        req = urllib.request.Request(r['preview_url'],
            headers={'User-Agent': 'Mozilla/5.0 ToolbinPreview/1.0'})
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read()
        img = Image.open(io.BytesIO(raw)).convert('RGB')
        if img.width > 640:
            img = img.resize((640, round(img.height * 640 / img.width)), Image.LANCZOS)
        buf = io.BytesIO(); img.save(buf, 'JPEG', quality=70, optimize=True)
        data = buf.getvalue()
        q("""INSERT INTO toolbin.previews (platform,id,content_type,data,width,height,source_url)
             VALUES ($1,$2,'image/jpeg',decode($3,'base64'),$4,$5,$6)
             ON CONFLICT (platform,id) DO UPDATE SET data=EXCLUDED.data,
               width=EXCLUDED.width, height=EXCLUDED.height,
               source_url=EXCLUDED.source_url, fetched_at=now()""",
          [r['platform'], r['id'], base64.b64encode(data).decode(),
           img.width, img.height, r['preview_url']])
        ok += 1; total_bytes += len(data)
    except Exception as e:
        fail += 1
        print('FAIL', r['platform'], r['id'], type(e).__name__, str(e)[:120])
print(f'stored {ok}, failed {fail}, bytes this run {total_bytes}')
print(q("""SELECT count(*)::int n, sum(octet_length(data))::bigint bytes,
  round(avg(octet_length(data)))::int avg_bytes,
  max(octet_length(data))::int max_bytes FROM toolbin.previews""")['rows'])
