"""Offline dev tool: copy ONLY the card-art tables from the staging VM into a local DB.

Copies card_art_groups, card_art_group_members and card_art_tags (and seeds
art_themes from schema.sql) so art search can be exercised locally, e.g. by
tools/eval_art_search.py. Staging is opened READ-ONLY (sqlite URI mode=ro) by a
python3 one-off streamed over `gcloud compute ssh`; nothing is written on the VM.

The local tables are replaced wholesale. The local DB must already hold the
catalog (`cards`, `card_price_snapshots`); members pointing at cards missing
locally simply never match. Afterwards the art-description text index is rebuilt
(art_search.build_art_text_index) unless --no-text-index.

    python3 backend/tools/pull_art_tables_from_staging.py \
        --database backend/data/spotlight_scanner.sqlite
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import art_search  # noqa: E402

VM = "spotlight-backend-staging"
ZONE = "us-central1-a"
PROJECT = "spotlight-492502"
REMOTE_DB = "/home/stephenchan/spotlight/data/spotlight_scanner.sqlite"
TABLES = ("card_art_groups", "card_art_group_members", "card_art_tags")

REMOTE_SCRIPT = """
import json, sqlite3, sys
conn = sqlite3.connect("file:%(db)s?mode=ro", uri=True)
for table in %(tables)r:
    cols = [r[1] for r in conn.execute("PRAGMA table_info(%%s)" %% table)]
    sys.stdout.write(json.dumps({"table": table, "columns": cols}) + "\\n")
    for row in conn.execute("SELECT %%s FROM %%s" %% (", ".join(cols), table)):
        sys.stdout.write(json.dumps(row) + "\\n")
sys.stdout.write(json.dumps({"done": True}) + "\\n")
"""


def art_schema_statements(schema_path: Path) -> list[str]:
    """The CREATE/INSERT statements of schema.sql that touch the art tables only."""
    statements: list[str] = []
    buffer = ""
    for line in schema_path.read_text().splitlines(keepends=True):
        if not buffer and line.lstrip().startswith("--"):
            continue
        buffer += line
        if sqlite3.complete_statement(buffer):
            stmt = buffer.strip()
            buffer = ""
            if any(name in stmt for name in (*TABLES, "art_themes")):
                statements.append(stmt)
    return statements


def stream_remote(vm: str, zone: str, project: str, remote_db: str):
    script = REMOTE_SCRIPT % {"db": remote_db, "tables": TABLES}
    proc = subprocess.Popen(
        ["gcloud", "compute", "ssh", vm, f"--zone={zone}", f"--project={project}",
         "--command=python3 -", "--", "-C"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
    )
    assert proc.stdin and proc.stdout
    proc.stdin.write(script)
    proc.stdin.close()
    for line in proc.stdout:
        line = line.strip()
        if line.startswith("{") or line.startswith("["):
            yield json.loads(line)
    if proc.wait() != 0:
        raise SystemExit(f"gcloud ssh exited {proc.returncode}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database", default=str(BACKEND_ROOT / "data" / "spotlight_scanner.sqlite"))
    parser.add_argument("--vm", default=VM)
    parser.add_argument("--zone", default=ZONE)
    parser.add_argument("--project", default=PROJECT)
    parser.add_argument("--remote-db", default=REMOTE_DB)
    parser.add_argument("--no-text-index", action="store_true")
    args = parser.parse_args(argv)

    conn = sqlite3.connect(args.database)
    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cards'").fetchone() is None:
        print(f"{args.database} has no cards table; point --database at a local catalog DB", file=sys.stderr)
        return 2
    for stmt in art_schema_statements(BACKEND_ROOT / "schema.sql"):
        conn.execute(stmt)
    conn.commit()

    started = time.time()
    counts: dict[str, int] = {}
    table = None
    insert_sql = None
    batch: list[list] = []
    done = False
    conn.execute("BEGIN")
    try:
        for table_name in reversed(TABLES):
            conn.execute(f"DELETE FROM {table_name}")
        for item in stream_remote(args.vm, args.zone, args.project, args.remote_db):
            if isinstance(item, dict):
                if batch:
                    conn.executemany(insert_sql, batch)
                    batch = []
                if item.get("done"):
                    done = True
                    break
                table = item["table"]
                local_cols = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
                cols = [c for c in item["columns"]]
                missing = [c for c in cols if c not in local_cols]
                if missing:
                    raise SystemExit(f"local {table} lacks columns {missing}; update schema.sql first")
                insert_sql = f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})"
                counts[table] = 0
                continue
            batch.append(item)
            counts[table] += 1
            if len(batch) >= 5000:
                conn.executemany(insert_sql, batch)
                batch = []
        if not done:
            raise SystemExit("stream ended early; nothing written")
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    result: dict = {"copied": counts, "seconds": round(time.time() - started, 1)}
    if not args.no_text_index:
        result["text_index_rows"] = art_search.build_art_text_index(conn)
    conn.close()
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
