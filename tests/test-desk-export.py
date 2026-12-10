"""Regression tests for the provider's recovery archive, including committed WAL data."""
import runpy
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path

inspect = runpy.run_path(str(Path(__file__).resolve().parents[1] / "ops/check-desk-export.py"))["inspect"]


class ExportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.archive = self.root / "export.zip"
        self.db = sqlite3.connect(self.root / "db")
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("CREATE TABLE _cf_KV(key TEXT, value BLOB)")
        self.db.execute("INSERT INTO _cf_KV VALUES (?, ?)", ("desk:v2:market-scanner", b"sample"))
        self.db.commit()

    def write_archive(self, extras):
        with zipfile.ZipFile(self.archive, "w") as bundle:
            bundle.write(self.root / "db", "main.sqlite")
            bundle.write(self.root / "db-wal", "main.sqlite-wal")
            for name, value in extras:
                bundle.writestr(name, value)

    def test_scanner_with_and_without_bookmark(self):
        for extras in ([], [("BOOKMARK.txt", "a" * 60)]):
            with self.subTest(extras=bool(extras)):
                self.write_archive(extras)
                self.assertEqual(inspect(self.archive, scanner=True), b"sample")
                self.assertTrue(inspect(self.archive)["walIncluded"])

    def test_invalid_export(self):
        for name, value in (("INCOMPLETE.txt", "short export"), ("../x", "x"),
                            ("unknown.txt", "x"), ("BOOKMARK.txt", "x" * 513)):
            with self.subTest(member=name):
                self.write_archive([(name, value)])
                with self.assertRaises(ValueError):
                    inspect(self.archive)


if __name__ == "__main__":
    unittest.main()
