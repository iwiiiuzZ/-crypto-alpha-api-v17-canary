"""Check an isolated copy of the exported SQLite database, including its WAL."""
import base64
import json
import re
import shutil
import sqlite3
import sys
import tempfile
import zipfile
from pathlib import Path


def inspect(archive, scanner=False, paper=False):
    with tempfile.TemporaryDirectory() as temp, zipfile.ZipFile(archive) as bundle:
        names = bundle.namelist()
        if "INCOMPLETE.txt" in names:
            raise ValueError("EXPORT_PROVIDER_INCOMPLETE")
        if (len(set(names)) != len(names) or "main.sqlite" not in names
                or set(names) - {"main.sqlite", "main.sqlite-wal", "BOOKMARK.txt"}):
            raise ValueError(f"EXPORT_LAYOUT_INVALID members={len(names)} sqlite={'main.sqlite' in names} "
                             f"wal={'main.sqlite-wal' in names} shm={'main.sqlite-shm' in names} "
                             f"duplicates={len(names) != len(set(names))} extras=" + str([
                                (n if re.fullmatch(r"[a-zA-Z_.-]{1,48}", n) else "[unrecognized path]", bundle.getinfo(n).file_size)
                                for n in names if n not in {"main.sqlite", "main.sqlite-wal"}][:6]))
        # The provider may include a point-in-time bookmark alongside the SQLite files.
        # It is metadata only. Never use it to reconstruct or attest the database.
        if "BOOKMARK.txt" in names:
            bookmark = bundle.getinfo("BOOKMARK.txt")
            if not 0 < bookmark.file_size <= 512:
                raise ValueError("EXPORT_BOOKMARK_SIZE_INVALID")
            bundle.read(bookmark).decode("ascii")
        for name in ("main.sqlite", "main.sqlite-wal"):
            if name not in names:
                continue
            with bundle.open(name) as source, (Path(temp) / name).open("xb") as target:
                shutil.copyfileobj(source, target)
        database = Path(temp) / "main.sqlite"
        with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
            db.execute("PRAGMA query_only=ON")
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("SQLite integrity check failed")
            if not db.execute('SELECT 1 FROM _cf_KV LIMIT 1').fetchone():
                raise ValueError("Empty owner state")
            if paper:
                sql = " FROM _cf_KV WHERE CAST(key AS TEXT) GLOB 'desk:v2:journal:*'"
                total, size = db.execute("SELECT count(*), coalesce(sum(length(value)), 0)" + sql).fetchone()
                limit = 10000 if size <= 12 * 1024 * 1024 else 100
                latest = db.execute("SELECT value" + sql + " ORDER BY key DESC LIMIT ?", (limit,))
                rows = [base64.b64encode(row[0]).decode("ascii") for row in latest]
                state = {}
                for name, key in (("watches", "desk:v1:watches"), ("alerts", "desk:v2:alerts")):
                    data = db.execute("SELECT value FROM _cf_KV WHERE CAST(key AS TEXT)=?", (key,)).fetchone()
                    state[name] = base64.b64encode(data[0]).decode("ascii") if data else None
                return {"total": total, "limit": limit, "rows": rows, **state}
            if scanner:
                row = db.execute("SELECT value FROM _cf_KV WHERE CAST(key AS TEXT)=?", ("desk:v2:market-scanner",)).fetchone()
                if row is None:
                    raise ValueError("Persisted market scan missing")
                return bytes(row[0])
        return {"integrity": "ok", "ownerKvNonempty": True, "walIncluded": "main.sqlite-wal" in names}


if __name__ == "__main__":
    if sys.argv[2:] == ["--scanner"]:
        sys.stdout.buffer.write(inspect(sys.argv[1], scanner=True))
    elif sys.argv[2:] == ["--paper-summary"]:
        print(json.dumps(inspect(sys.argv[1], paper=True)))
    else:
        print(json.dumps(inspect(sys.argv[1])))
