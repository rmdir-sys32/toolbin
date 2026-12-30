#!/usr/bin/env python3
"""Insert one Toolbin post into Neon "Micro Projects" toolbin.posts.

Usage: pipe a JSON object (same fields as the table; tags/media/links as
arrays) on stdin. Connection string is read from MICRO_PROJECTS_DATABASE_URL
or from the file named by --uri-file (chmod 600). Never prints the URI.

Example:
  echo '{"platform":"x","id":"123","url":"https://x.com/a/status/123",
         "author_handle":"@a","author_name":"A","text":"...","summary":"...",
         "category":"Tutorials & Learning Resources","tags":["x"],
         "action":"Read","media":[],"links":[],"preview_url":""}' \
    | python3 scripts/add-post.py --uri-file /tmp/micro-uri.txt

Get the URI file via the Neon connector helper:
  python3 ~/workspace/custom-connectors/custom.neon/bin/neon_api.py connuri \
    --project fancy-leaf-41277665 --branch-id br-dry-union-bon024kc \
    --role neondb_owner --pooled --out /tmp/micro-uri.txt
"""
import argparse, json, os, sys, urllib.request
from urllib.parse import urlparse

p = argparse.ArgumentParser()
p.add_argument('--uri-file')
a = p.parse_args()
uri = os.environ.get('MICRO_PROJECTS_DATABASE_URL') or open(a.uri_file).read().strip()
rec = json.load(sys.stdin)
rec.setdefault('tags', []); rec.setdefault('media', []); rec.setdefault('links', [])
for k in ('author_handle','author_name','text','summary','category','preview_url'):
    rec.setdefault(k, '')
rec.setdefault('action', 'Read')
rec.setdefault('posted_at', None); rec.setdefault('added_at', None)
host = urlparse(uri).hostname.replace('-pooler', '')
sql = """INSERT INTO toolbin.posts
 SELECT platform,id,url,author_handle,author_name,posted_at,text,summary,
  category,tags,action,media,links,COALESCE(added_at,now()),preview_url
 FROM jsonb_to_recordset($1::jsonb) AS x(
  platform text, id text, url text, author_handle text, author_name text,
  posted_at timestamptz, text text, summary text, category text,
  tags text[], action text, media text[], links text[],
  added_at timestamptz, preview_url text)
 ON CONFLICT (platform,id) DO UPDATE SET
  url=EXCLUDED.url, author_handle=EXCLUDED.author_handle,
  author_name=EXCLUDED.author_name, posted_at=EXCLUDED.posted_at,
  text=EXCLUDED.text, summary=EXCLUDED.summary, category=EXCLUDED.category,
  tags=EXCLUDED.tags, action=EXCLUDED.action, media=EXCLUDED.media,
  links=EXCLUDED.links,
  added_at=COALESCE(EXCLUDED.added_at, toolbin.posts.added_at),
  preview_url=EXCLUDED.preview_url
 RETURNING platform, id"""
req = urllib.request.Request(f'https://{host}/sql',
    data=json.dumps({'query': sql, 'params': [json.dumps([rec])]}).encode(),
    headers={'Content-Type': 'application/json', 'Neon-Connection-String': uri})
with urllib.request.urlopen(req, timeout=30) as r:
    print(json.load(r)['rows'])
