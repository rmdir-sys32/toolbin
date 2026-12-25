#!/usr/bin/env python3
"""Merge the X and Instagram datasets into this site's protected data file.

Usage:
    python3 scripts/sync-data.py [--source PATH] [--instagram-source PATH]
                                 [--dest PATH]

Defaults: X source = ../../bookmarks.json (master dataset next to this
folder's parent), Instagram source =
../../../instagram-saved-explorer/hidden_files/posts.json, dest =
../data/bookmarks.json relative to this script.

The two source datasets stay separate; this script snapshots both into one
combined file, tagging every record with `platform` ("x" / "instagram").
Validates that every record has an id/url, a summary, one of the fixed 10
categories, and a URL matching its platform before writing. Dedupes by
platform+id. Stdlib only, no network.
"""

import argparse
import collections
import json
import os
import re
import sys

CATEGORIES = [
    "AI Agents & Harnesses",
    "Coding Tools & Dev Productivity",
    "Startups, Building & Indie Hacking",
    "Jobs, Careers & Internships",
    "Tech News & Launches",
    "Tutorials & Learning Resources",
    "Design, UI & Product",
    "Community, Events & Hackathons",
    "Money, Business & Marketing",
    "Memes, Culture & Other",
]

URL_PATTERNS = {
    "x": re.compile(r"^https://(?:www\.)?(?:x|twitter)\.com/[^/]+/status/\d+/?$"),
    "instagram": re.compile(
        r"^https://(?:www\.)?instagram\.com/(?:reel|p)/([A-Za-z0-9_-]+)/?$"
    ),
}


def load_records(path, wrapper_keys):
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    if isinstance(data, list):
        return data
    for key in wrapper_keys:
        if isinstance(data.get(key), list):
            return data[key]
    return None


def normalize(record, platform):
    out = dict(record)
    out["platform"] = platform
    handle = str(out.get("author_handle") or "")
    if handle and not handle.startswith("@"):
        out["author_handle"] = "@" + handle
    if not out.get("extracted_at") and out.get("added_at"):
        out["extracted_at"] = out["added_at"]
    # Tracking parameters from the share sheet are not needed in the site.
    out.pop("shared_url", None)
    return out


def main() -> int:
    here = os.path.dirname(os.path.abspath(__file__))
    site = os.path.dirname(here)
    goals = os.path.dirname(os.path.dirname(os.path.dirname(site)))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source",
        default=os.path.join(os.path.dirname(site), "bookmarks.json"),
        help="master X bookmarks.json to snapshot",
    )
    parser.add_argument(
        "--instagram-source",
        default=os.path.join(
            goals, "instagram-saved-explorer", "hidden_files", "posts.json"
        ),
        help="Instagram posts.json to merge in (empty string to skip)",
    )
    parser.add_argument(
        "--dest",
        default=os.path.join(site, "data", "bookmarks.json"),
        help="protected data file inside the site",
    )
    args = parser.parse_args()

    sources = [("x", args.source, ("bookmarks",))]
    if args.instagram_source:
        sources.append(("instagram", args.instagram_source, ("posts", "bookmarks")))

    records = []
    problems = []
    seen = set()
    for platform, path, wrapper_keys in sources:
        if not os.path.exists(path):
            problems.append(f"{platform}: source not found: {path}")
            continue
        loaded = load_records(path, wrapper_keys)
        if not isinstance(loaded, list) or not loaded:
            problems.append(f"{platform}: no records found in {path}")
            continue
        for i, raw in enumerate(loaded):
            record = normalize(raw, platform)
            key = str(record.get("id") or record.get("url") or "")
            label = f"{platform} record {i} ({key or 'no id'})"
            if not key:
                problems.append(f"{label}: missing id and url")
            elif (platform, key) in seen:
                problems.append(f"{label}: duplicate platform+id")
            seen.add((platform, key))
            if record.get("category") not in CATEGORIES:
                problems.append(
                    f"{label}: category {record.get('category')!r} "
                    "is not one of the fixed 10"
                )
            if not record.get("summary"):
                problems.append(f"{label}: missing summary")
            url = str(record.get("url") or "")
            match = URL_PATTERNS[platform].match(url)
            if not match:
                problems.append(f"{label}: url {url!r} does not match {platform}")
            elif platform == "instagram" and record.get("id") != match.group(1):
                problems.append(
                    f"{label}: id does not match the shortcode in its url"
                )
            records.append(record)

    if problems:
        for problem in problems:
            print("ERROR:", problem, file=sys.stderr)
        return 1

    os.makedirs(os.path.dirname(args.dest), exist_ok=True)
    tmp = args.dest + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(records, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, args.dest)

    platform_counts = collections.Counter(r["platform"] for r in records)
    category_counts = collections.Counter(r["category"] for r in records)
    print(
        f"Wrote {len(records)} records to {args.dest} "
        f"({platform_counts.get('x', 0)} X + "
        f"{platform_counts.get('instagram', 0)} Instagram)"
    )
    for category in CATEGORIES:
        print(f"  {category_counts.get(category, 0):>3}  {category}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
