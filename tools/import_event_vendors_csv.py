#!/usr/bin/env python3
"""Load a Spotlight show's vendors from a CSV through the events admin API.

No app release, OTA or backend deploy: edits land in the server's database
(backend/spotlight_event_vendors_admin.py) and the app reads them live.

CSV columns (header names are case-insensitive; only `name` is required):
    name        vendor name (80 chars max)
    category    tags, separated by "," or ";" (e.g. "Pokemon; Sports"), 12 max
                (alias: tags, categories)
    instagram   handle, with or without @
    tables      table ids on the floor map (e.g. "A1, A2"), only once a map exists
    location    free text shown before a map exists (e.g. "Hall B"), 40 chars max
    id          optional stable id (lowercase-dashes); defaults to the name, slugged

The show's TICKETING EXPORT (columns business_name, status, purchase, inventory,
instagram, email, ...) is also accepted as-is: the rows go through the floor-map
builder's own rules (tools/build_event_floor_map.py: PAID/MIXED only, business
name else person, repeat applications merged, tags from the inventory text) and
every vendor keeps the id the show already gave them (booth-claim keys and logo
names). Phone numbers, emails and personal notes never leave this machine; the
private email-hash sidecar is written next to the maps for
tools/sync_vendor_email_hashes.py (one-tap "This is you" booth matching).

What it does:
    * Show has NO floor map yet: the CSV becomes the show's vendor list (a
      vendors-only map document). Re-running replaces the list with the CSV.
    * Show HAS a floor map: each row is added or updated (tables are checked
      against the map). --prune takes vendors that are not in the CSV off the map.

Dry run by default; --apply writes. Production also needs SPOTLIGHT_PROD_CONFIRM=yes
typed for this run. The admin token is read from SPOTLIGHT_OPS_TOKEN (never printed).

    SPOTLIGHT_OPS_TOKEN=... python3 tools/import_event_vendors_csv.py \\
        --env staging --event-id seattle-2026-12 --csv ~/Downloads/seattle-vendors.csv
    # then add --apply
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parents[1]
MAPS_DIR = REPO / "backend" / "data" / "spotlight_event_maps"
EXPORT_COLUMNS = {"business_name", "status", "purchase", "inventory"}

BASE_URLS = {
    "staging": "https://staging-api.ekalight.com",
    "production": "https://api.ekalight.com",
}

# Mirrors backend/spotlight_event_vendors_admin.validate_vendor so bad rows fail here,
# before anything is written.
MAX_NAME = 80
MAX_TAGS = 12
MAX_TAG = 30
MAX_INSTAGRAM = 60
MAX_LOCATION = 40
ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

HEADER_ALIASES = {
    "name": "name",
    "vendor": "name",
    "vendor name": "name",
    "category": "tags",
    "categories": "tags",
    "tags": "tags",
    "tag": "tags",
    "instagram": "instagram",
    "ig": "instagram",
    "tables": "tables",
    "table": "tables",
    "table ids": "tables",
    "location": "location",
    "id": "id",
}


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def _split(value: str, separators: str) -> list[str]:
    return [part.strip() for part in re.split(f"[{re.escape(separators)}]", value or "") if part.strip()]


def parse_csv(text: str) -> tuple[list[dict[str, Any]], list[str]]:
    """(vendors, errors). Each vendor: id, name, tags, instagram, location, tables, line."""
    reader = csv.DictReader(text.splitlines())
    if not reader.fieldnames:
        return [], ["the CSV has no header row"]
    columns = {field: HEADER_ALIASES.get(field.strip().lower()) for field in reader.fieldnames}
    if "name" not in columns.values():
        return [], ["the CSV needs a `name` column"]
    vendors: list[dict[str, Any]] = []
    errors: list[str] = []
    seen: dict[str, int] = {}
    for index, raw in enumerate(reader, start=2):
        row = {columns[k]: (v or "").strip() for k, v in raw.items() if k is not None and columns.get(k)}
        if not any(row.values()):
            continue
        problems = []
        name = row.get("name", "")
        if not name:
            problems.append("name is empty")
        elif len(name) > MAX_NAME:
            problems.append(f"name is over {MAX_NAME} characters")
        vendor_id = row.get("id") or slugify(name)
        if not ID_RE.match(vendor_id or ""):
            problems.append(f"id {vendor_id!r} must be lowercase letters, digits and dashes")
        tags = _split(row.get("tags", ""), ",;")
        if len(tags) > MAX_TAGS:
            problems.append(f"{len(tags)} categories (max {MAX_TAGS})")
        long_tags = [tag for tag in tags if len(tag) > MAX_TAG]
        if long_tags:
            problems.append(f"category over {MAX_TAG} characters: {long_tags[0]!r}")
        instagram = row.get("instagram", "").lstrip("@").strip()
        if instagram.startswith("http"):
            instagram = instagram.rstrip("/").rsplit("/", 1)[-1]
        if len(instagram) > MAX_INSTAGRAM:
            problems.append("instagram handle is too long")
        location = row.get("location", "")
        if len(location) > MAX_LOCATION:
            problems.append(f"location is over {MAX_LOCATION} characters")
        tables = _split(row.get("tables", ""), ",;")
        if vendor_id in seen:
            problems.append(f"same vendor id as line {seen[vendor_id]} ({vendor_id!r}); add an `id` column to tell them apart")
        if problems:
            errors.append(f"line {index} ({name or 'no name'}): " + "; ".join(problems))
            continue
        seen[vendor_id] = index
        vendors.append({
            "id": vendor_id,
            "name": name,
            "tags": list(dict.fromkeys(tags)),
            "instagram": instagram or None,
            "location": location,
            "tables": list(dict.fromkeys(tables)),
            "line": index,
        })
    return vendors, errors


def plan(vendors: list[dict[str, Any]], current: dict[str, Any], *, prune: bool) -> dict[str, Any]:
    """What --apply would do, against the server's current view of the show."""
    table_ids = {t.get("id") for t in current.get("tables") or [] if isinstance(t, dict)}
    existing = {v.get("id"): v for v in current.get("vendors") or [] if isinstance(v, dict)}
    errors = []
    if table_ids:
        for vendor in vendors:
            unknown = [t for t in vendor["tables"] if t not in table_ids]
            if unknown:
                errors.append(f"line {vendor['line']} ({vendor['name']}): unknown tables {', '.join(unknown)}")
    elif any(vendor["tables"] for vendor in vendors):
        lines = [str(v["line"]) for v in vendors if v["tables"]][:5]
        errors.append(
            "the show has no floor map yet, so `tables` can't be assigned (lines "
            + ", ".join(lines)
            + "); leave `tables` empty for now or upload the map first"
        )
    csv_ids = {v["id"] for v in vendors}
    return {
        "mode": "map" if table_ids else "list",
        "add": [v for v in vendors if v["id"] not in existing],
        "update": [v for v in vendors if v["id"] in existing],
        "remove": sorted(i for i in existing if i not in csv_ids) if (prune or not table_ids) else [],
        "errors": errors,
    }


def vendor_payload(vendor: dict[str, Any], *, with_tables: bool) -> dict[str, Any]:
    payload = {
        "id": vendor["id"],
        "name": vendor["name"],
        "tags": vendor["tags"],
        "instagram": vendor["instagram"],
        "location": vendor["location"],
        "tableIds": vendor["tables"] if with_tables else [],
    }
    return payload


class AdminClient:
    def __init__(self, base_url: str, token: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token

    def request(self, method: str, path: str, body: Any = None) -> Any:
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(
            self.base_url + path,
            data=data,
            method=method,
            headers={"X-Ops-Token": self.token, "Content-Type": "application/json", "User-Agent": "spotlight-vendor-import"},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                text = response.read().decode() or "{}"
        except urllib.error.HTTPError as error:
            detail = error.read().decode(errors="replace")[:300]
            raise SystemExit(f"{method} {path} failed: HTTP {error.code} {detail}") from None
        return json.loads(text)


def is_ticketing_export(text: str) -> bool:
    header = next(csv.reader(text.splitlines()), [])
    return EXPORT_COLUMNS <= {column.strip().lower() for column in header}


def build_from_export(
    csv_path: Path, event_id: str, current: dict[str, Any]
) -> tuple[dict[str, Any], dict[str, list[str]], dict[str, list[str]]]:
    """(vendors-only document, builder report, {vendor id: email hashes}) via the
    floor-map builder, with ids carried from the server's list, then the shipped maps."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import build_event_floor_map as builder  # noqa: PLC0415

    rows = builder.load_csv(csv_path)
    known = [v for v in current.get("vendors") or [] if isinstance(v, dict) and v.get("id") and v.get("name")]
    if MAPS_DIR.is_dir():
        known += builder.load_known_vendors(MAPS_DIR, event_id)
    document, report = builder.build_vendors_only_map(rows, event_id=event_id, known_vendors=known)
    return document, report, builder.vendor_email_hashes(document["vendors"], rows)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--env", choices=sorted(BASE_URLS), required=True)
    parser.add_argument("--event-id", required=True)
    parser.add_argument("--csv", required=True, type=Path)
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    parser.add_argument("--prune", action="store_true", help="map mode: take vendors not in the CSV off the map")
    args = parser.parse_args(argv)

    text = args.csv.expanduser().read_text(encoding="utf-8-sig")
    if is_ticketing_export(text):
        return run_export(args)
    vendors, errors = parse_csv(text)
    if errors:
        print("Fix these rows first (nothing was sent):")
        for error in errors:
            print("  -", error)
        return 1
    if not vendors:
        print("No vendor rows in the CSV.")
        return 1

    token = os.environ.get("SPOTLIGHT_OPS_TOKEN", "").strip()
    if not token:
        print("Set SPOTLIGHT_OPS_TOKEN to the events admin (ops) token for this environment.")
        return 1
    if args.env == "production" and args.apply and os.environ.get("SPOTLIGHT_PROD_CONFIRM") != "yes":
        print("Production writes need SPOTLIGHT_PROD_CONFIRM=yes typed for this run.")
        return 1

    client = AdminClient(BASE_URLS[args.env], token)
    event = urllib.parse.quote(args.event_id, safe="")
    current = client.request("GET", f"/api/v1/admin/events/{event}/vendors")
    result = plan(vendors, current, prune=args.prune)
    if result["errors"]:
        print("Can't apply (nothing was sent):")
        for error in result["errors"]:
            print("  -", error)
        return 1

    print(f"{args.env} · {args.event_id} · {result['mode']} mode ({'floor map' if result['mode'] == 'map' else 'no floor map yet: the CSV becomes the vendor list'})")
    print(f"  add {len(result['add'])}, update {len(result['update'])}, remove {len(result['remove'])}")
    for vendor in result["add"][:10]:
        print(f"  + {vendor['name']}  [{', '.join(vendor['tags']) or 'no category'}]")
    for vendor_id in result["remove"][:10]:
        print(f"  - {vendor_id}")
    if not args.apply:
        print("Dry run. Re-run with --apply to write.")
        return 0

    if result["mode"] == "list":
        document = {"tables": [], "vendors": [vendor_payload(v, with_tables=False) for v in vendors]}
        response = client.request("POST", f"/api/v1/admin/events/{event}/map", document)
        print(f"Done: the vendor list now has {response.get('vendors')} vendors.")
        return 0
    for vendor in vendors:
        client.request("POST", f"/api/v1/admin/events/{event}/vendors", vendor_payload(vendor, with_tables=True))
    for vendor_id in result["remove"]:
        client.request("POST", f"/api/v1/admin/events/{event}/vendors/{urllib.parse.quote(vendor_id, safe='')}/remove", {})
    print(f"Done: {len(vendors)} vendors written, {len(result['remove'])} removed.")
    return 0


def _client_and_current(args: argparse.Namespace) -> tuple[AdminClient | None, dict[str, Any] | None, str]:
    token = os.environ.get("SPOTLIGHT_OPS_TOKEN", "").strip()
    if not token:
        print("Set SPOTLIGHT_OPS_TOKEN to the events admin (ops) token for this environment.")
        return None, None, ""
    if args.env == "production" and args.apply and os.environ.get("SPOTLIGHT_PROD_CONFIRM") != "yes":
        print("Production writes need SPOTLIGHT_PROD_CONFIRM=yes typed for this run.")
        return None, None, ""
    client = AdminClient(BASE_URLS[args.env], token)
    event = urllib.parse.quote(args.event_id, safe="")
    return client, client.request("GET", f"/api/v1/admin/events/{event}/vendors"), event


def run_export(args: argparse.Namespace) -> int:
    client, current, event = _client_and_current(args)
    if client is None or current is None:
        return 1
    if current.get("tables"):
        print("This show already has a floor map with tables. The ticketing export only builds the")
        print("vendors-only list; place vendors with a `tables` CSV or rebuild the map with the builder.")
        return 1
    document, report, hashes = build_from_export(args.csv.expanduser(), args.event_id, current)
    old = {v.get("id") for v in current.get("vendors") or [] if isinstance(v, dict)}
    new = {v["id"] for v in document["vendors"]}
    print(f"{args.env} · {args.event_id} · ticketing export -> vendors-only list")
    print(f"  {len(new)} vendors: keep {len(new & old)}, add {len(new - old)}, drop {len(old - new)}")
    for vendor_id in sorted(new - old)[:15]:
        print(f"  + {vendor_id}")
    for vendor_id in sorted(old - new):
        print(f"  - {vendor_id}")
    skipped = report.get("skippedStatus") or []
    if skipped:
        print(f"  skipped (not PAID/MIXED): {len(skipped)}")
    untagged = [v["name"] for v in document["vendors"] if not v["tags"]]
    if untagged:
        print(f"  no category found for {len(untagged)}: {', '.join(untagged[:8])}")
    if not args.apply:
        print("Dry run. Re-run with --apply to write.")
        return 0
    response = client.request("POST", f"/api/v1/admin/events/{event}/map", document)
    print(f"Done: the vendor list now has {response.get('vendors')} vendors.")
    if hashes:
        sidecar = MAPS_DIR / f"{args.event_id}.vendor-emails.json"
        sidecar.write_text(json.dumps({"eventId": args.event_id, "vendors": hashes}, indent=1) + "\n", encoding="utf-8")
        print(f"{len(hashes)} vendors' email hashes -> {sidecar.name} (private, gitignored). Load them with:")
        print(f"  python3 tools/sync_vendor_email_hashes.py --event-id {args.event_id} --env {args.env}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
