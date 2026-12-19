"""Protect both sides of the reviewed v0.9.3 -> library transition."""
import re
import runpy
import sqlite3
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODULE = runpy.run_path(str(ROOT / "scripts/image-rehearsal.py"))
schema = MODULE["schema"]
OLD = MODULE["PRE_LIBRARY_SOURCE"]


class ImageSchema(unittest.TestCase):
    def database(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        for statement in re.findall(r"`(CREATE.*?)`", (ROOT / "internal/database/schema.go").read_text(), re.S):
            db.execute(statement)
        return db

    def test_only_the_verified_predecessor_initially_lacks_favorites(self):
        db = self.database()
        schema(db)
        schema(db, initial_source="f" * 40)
        with self.assertRaises(ValueError):
            schema(db, initial_source=OLD)
        db.execute("DROP TABLE link_favorites")
        schema(db, initial_source=OLD)
        with self.assertRaises(ValueError):
            schema(db)
        with self.assertRaises(ValueError):
            schema(db, initial_source="f" * 40)

    def test_neither_side_accepts_a_different_index_or_foreign_table(self):
        for initial_source in [OLD, None]:
            for extra in ["DROP INDEX idx_links_domain_slug", "CREATE TABLE extra(id TEXT)"]:
                with self.subTest(initial_source=initial_source, extra=extra):
                    db = self.database()
                    if initial_source == OLD:
                        db.execute("DROP TABLE link_favorites")
                    db.execute(extra)
                    with self.assertRaises(ValueError):
                        schema(db, initial_source=initial_source)

    def test_changed_favorites_is_refused_at_all_stages(self):
        db = self.database()
        db.execute("DROP TABLE link_favorites")
        db.execute("CREATE TABLE link_favorites (link_id TEXT, user_id TEXT)")
        for initial_source in [None, OLD]:
            with self.assertRaises(ValueError):
                schema(db, initial_source=initial_source)
