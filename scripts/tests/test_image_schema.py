"""Check reviewed schema transitions, including the durable webhook queue."""
import re
import runpy
import sqlite3
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODULE = runpy.run_path(str(ROOT / "scripts/image-rehearsal.py"))
schema = MODULE["schema"]
OLD = MODULE["PRE_LIBRARY_SOURCE"]
PRE_EDITOR = MODULE["PRE_EDITOR_SOURCE"]
PRE_ANALYTICS = MODULE["PRE_ANALYTICS_SOURCE"]
PRE_OUTBOX = MODULE["PRE_OUTBOX_SOURCE"]


class ImageSchema(unittest.TestCase):
    def test_measured_predecessor_and_legacy_clicks_stay_distinct(self):
        check = MODULE["check_initial_report"]
        today = 30 * 86400
        report = dict(today=today, firstDay=today, todayClicks=1, daily=[None] * 14)
        check(report, today)
        with self.assertRaises(AssertionError):
            check(report, None)
        report["todayClicks"] = 0
        check(report, None)
        with self.assertRaises(AssertionError):
            check(report, today)
        report.update(today=today + 86400, daily=[None] * 13 + [1])
        check(report, today)
        report["daily"][-1] = 0
        with self.assertRaises(AssertionError):
            check(report, today)

    def database(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        for name in ("schema.go", "webhooks.go"):
            source = (ROOT / "internal/database" / name).read_text()
            for statement in re.findall(r"`(CREATE.*?)`", source, re.S):
                db.execute(statement)
        return db

    def omit_outbox(self, db):
        db.execute("DROP TRIGGER invalidate_webhook_deliveries")
        for name in ("webhook_expiry_window", "webhook_limits", "webhook_deliveries"):
            db.execute("DROP TABLE " + name)

    def test_outbox_can_only_be_absent_before_the_verified_upgrade(self):
        db = self.database()
        schema(db)
        with self.assertRaises(ValueError):
            schema(db, initial_source=PRE_OUTBOX)
        self.omit_outbox(db)
        schema(db, initial_source=PRE_OUTBOX)
        for source in (None, PRE_ANALYTICS, "f" * 40):
            with self.assertRaises(ValueError):
                schema(db, initial_source=source)
        db.execute("ALTER TABLE webhooks ADD COLUMN change_me TEXT")
        with self.assertRaises(ValueError):
            schema(db, initial_source=PRE_OUTBOX)

    def test_partial_or_changed_outbox_is_never_valid(self):
        for sql in ("DROP TRIGGER invalidate_webhook_deliveries",
                    "DROP INDEX idx_webhook_sender",
                    "ALTER TABLE webhook_deliveries RENAME COLUMN payload TO body",
                    "DROP TABLE webhook_expiry_window",
                    "DROP TABLE webhook_limits"):
            with self.subTest(sql=sql):
                db = self.database()
                db.execute(sql)
                for source in (None, PRE_OUTBOX, "f" * 40):
                    with self.assertRaises(ValueError):
                        schema(db, initial_source=source)

    def omit_analytics(self, db):
        self.omit_outbox(db)
        for name in ("link_daily_clicks", "link_splits", "link_measurement"):
            db.execute("DROP TABLE " + name)

    def test_analytics_review_is_not_a_general_schema_exception(self):
        db = self.database()
        with self.assertRaises(ValueError):
            schema(db, initial_source=PRE_ANALYTICS)
        db.execute("DROP INDEX idx_link_daily_retention")
        for initial in (None, PRE_ANALYTICS, PRE_EDITOR, OLD, "f" * 40):
            with self.assertRaises(ValueError):
                schema(db, initial_source=initial)
        self.omit_analytics(db)
        schema(db, initial_source=PRE_ANALYTICS)
        for initial in (None, PRE_EDITOR, OLD, "f" * 40):
            with self.assertRaises(ValueError):
                schema(db, initial_source=initial)
        db.execute("ALTER TABLE links ADD COLUMN other INTEGER")
        with self.assertRaises(ValueError):
            schema(db, initial_source=PRE_ANALYTICS)

    def test_only_the_verified_predecessor_initially_lacks_favorites(self):
        db = self.database()
        schema(db)
        schema(db, initial_source="f" * 40)
        with self.assertRaises(ValueError):
            schema(db, initial_source=OLD)
        with self.assertRaises(ValueError):
            schema(db, initial_source=PRE_EDITOR)
        self.omit_analytics(db)
        db.execute("DROP TABLE link_variant_history")
        schema(db, initial_source=PRE_EDITOR)
        with self.assertRaises(ValueError):
            schema(db)
        db.execute("DROP TABLE link_favorites")
        with self.assertRaises(ValueError):
            schema(db, initial_source=PRE_EDITOR)
        schema(db, initial_source=OLD)
        with self.assertRaises(ValueError):
            schema(db)
        with self.assertRaises(ValueError):
            schema(db, initial_source="f" * 40)

    def test_neither_side_accepts_a_different_index_or_foreign_table(self):
        for initial_source in [OLD, PRE_EDITOR, PRE_ANALYTICS, PRE_OUTBOX, None]:
            for extra in ["DROP INDEX idx_links_domain_slug", "CREATE TABLE extra(id TEXT)"]:
                with self.subTest(initial_source=initial_source, extra=extra):
                    db = self.database()
                    if initial_source == PRE_OUTBOX:
                        self.omit_outbox(db)
                    elif initial_source is not None:
                        self.omit_analytics(db)
                    if initial_source in (OLD, PRE_EDITOR):
                        db.execute("DROP TABLE link_variant_history")
                    if initial_source == OLD:
                        db.execute("DROP TABLE link_favorites")
                    db.execute(extra)
                    with self.assertRaises(ValueError):
                        schema(db, initial_source=initial_source)

    def test_only_the_exact_variant_history_table_is_allowed_after_upgrade(self):
        db = self.database()
        schema(db)
        db.execute("DROP TABLE link_variant_history")
        db.execute("CREATE TABLE link_variant_history (link_id TEXT, name TEXT, click_count INTEGER)")
        for source in [None, PRE_EDITOR, OLD]:
            with self.assertRaises(ValueError):
                schema(db, initial_source=source)

    def test_changed_favorites_is_refused_at_all_stages(self):
        db = self.database()
        db.execute("DROP TABLE link_favorites")
        db.execute("CREATE TABLE link_favorites (link_id TEXT, user_id TEXT)")
        for initial_source in [None, PRE_EDITOR, OLD]:
            with self.assertRaises(ValueError):
                schema(db, initial_source=initial_source)
