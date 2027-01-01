#!/usr/bin/env python3
"""Synthetic exact-image return and SQLite backup; never accepts a live data path."""
import argparse
import base64
import contextlib
import hashlib
import http.server
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = {"auth-contract": "oidc-subject-v2", "readiness-contract": "sqlite-ro-v1",
             "store-contract": "linkup-sqlite-v1", "data-action": "image-only"}
SYNTHETIC_SECRET = "synthetic-only-" * 3


def command(*args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=180)
    if result.returncode:
        raise RuntimeError("synthetic command failed: " + args[0])
    return result.stdout.strip()


def inventory(root):
    allowed = {"linkup.db", "linkup.db-wal", "linkup.db-shm"}
    if any(p.is_symlink() or not p.is_file() or p.name not in allowed for p in root.iterdir()):
        raise ValueError("unexpected associated file: manual backup/format review")


def integrity(db):
    assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []


# Earlier layouts are allowed only for the exact verified predecessor
# and copies taken before migration. All later checks use the full DDL.
PRE_OUTBOX_SOURCE = "3045f7d1fbe8429974c1e035e91aaca94d8d3fba"  # v0.14.1
PRE_OUTBOX_SCHEMA = "a25d656ea55925adda6988f32341f9cfd61690343f6e5b14d9662333d90c8f04"
OUTBOX_SCHEMA = "e6b21b4febfcb6d5cba5912083daa1948fcb98770c48fd689905529aeeb29195"
PRE_ANALYTICS_SOURCE = "af6a325e4ff5564f3292c3f7a42b4c4c0c1d9de6"
PRE_ANALYTICS_SCHEMA = "cfbfee318645409b581d7adb752e9856a4284f0d47230adf4f9f30e2f784a9d0"
ANALYTICS_ADDITIONS = {
    ("table", "link_measurement"), ("table", "link_daily_clicks"), ("table", "link_splits"),
    ("index", "idx_link_splits_active"), ("index", "idx_link_daily_retention"),
}
PRE_EDITOR_SOURCE = "4b254483fc79965d470c9914c0a040baf160d5aa"
PRE_EDITOR_SCHEMA = "79b8184efedba13c775f9eb12a6c258a285833ffb2ed5f949ff230026b7fdde2"
PRE_LIBRARY_SOURCE = "df56933bbca3a3db16a04165eee29fe054478404"
PRE_LIBRARY_SCHEMA = "6fd943935145447fda4b4c8309cc861377055dbdb0289dd124f1fdcf080aa228"


def schema(db, *, initial_source=None):
    def normalized(conn):
        return sorted((kind, name, " ".join(sql.split())) for kind, name, sql in
                      conn.execute("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL"))
    expected = sqlite3.connect(":memory:")
    older = initial_source in (PRE_ANALYTICS_SOURCE, PRE_EDITOR_SOURCE, PRE_LIBRARY_SOURCE)
    pre_outbox = initial_source == PRE_OUTBOX_SOURCE or older
    sources = ["schema.go"] if pre_outbox else ["schema.go", "webhooks.go"]
    for source in sources:
        for sql in re.findall(r"`(CREATE.*?)`", (ROOT / "internal/database" / source).read_text(), re.S):
            expected.execute(sql)
    actual_schema, expected_schema = normalized(db), normalized(expected)
    expected.close()
    pinned = PRE_OUTBOX_SCHEMA if pre_outbox else OUTBOX_SCHEMA
    if older:
        expected_schema = [row for row in expected_schema if row[:2] not in ANALYTICS_ADDITIONS]
        pinned = PRE_ANALYTICS_SCHEMA
        if initial_source != PRE_ANALYTICS_SOURCE:
            expected_schema = [row for row in expected_schema if row[:2] != ("table", "link_variant_history")]
            pinned = PRE_EDITOR_SCHEMA
        if initial_source == PRE_LIBRARY_SOURCE:
            expected_schema = [row for row in expected_schema if row[:2] != ("table", "link_favorites")]
            pinned = PRE_LIBRARY_SCHEMA
    # Include indexes and triggers. Only the exact initial image and its
    # own backup can omit the outbox. Returning an image keeps the current DB.
    encoded = json.dumps(expected_schema, separators=(",", ":")).encode()
    if hashlib.sha256(encoded).hexdigest() != pinned:
        raise ValueError("unreviewed schema difference from previous release")
    if actual_schema != expected_schema:
        raise ValueError("foreign, partial or changed schema: manual migration review")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(base, path, method="GET", data=None, headers=None):
    payload = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(base + path, data=payload, method=method,
                                 headers={"Content-Type": "application/json", "Host": "link.example.invalid", **(headers or {})})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        response = opener.open(req, timeout=5)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        return response.code, response.read(), response.headers


@contextlib.contextmanager
def serve(image, data, oidc=None):
    assert data.parent.name.startswith("linkup-image-") and data.name == "data"
    assert image.startswith("sha256:") or image.startswith("ghcr.io/ulzuhan/linkup@sha256:")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    name = "linkup-image-" + uuid.uuid4().hex
    args = ["docker", "run", "--detach", "--name", name, "--network", "host", "--init",
            "--stop-timeout", "10", "--read-only", "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges:true", "--health-interval", "1s",
            "--pids-limit", "128", "--memory", "128m", "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=32m",
            "--mount", "type=bind,source=" + str(data) + ",target=/data",
            "-e", "LINKUP_HOST=127.0.0.1", "-e", "LINKUP_PORT=" + str(port),
            "-e", "LINKUP_DB_PATH=/data/linkup.db", "-e", "LINKUP_PUBLIC_HOST=link.example.invalid",
            "-e", "LINKUP_DEFAULT_DOMAIN=link.example.invalid", "-e", "LINKUP_SESSION_SECRET=" + SYNTHETIC_SECRET]
    # Only the previous wget-based image needs its fixed port adjusted.
    probe = json.loads(command("docker", "image", "inspect", "--format", "{{json .Config.Healthcheck.Test}}", image))
    if image.startswith("ghcr.io/") and probe[:2] == ["CMD", "wget"]:
        args += ["--health-cmd", f"wget -q --spider http://127.0.0.1:{port}/healthz"]
    else:
        assert probe == ["CMD", "/usr/local/bin/linkup", "--healthcheck"]
    if oidc:
        args += ["-e", "LINKUP_OIDC_ISSUER=" + oidc["issuer"], "-e", "LINKUP_OIDC_INTERNAL_BASE=" + oidc["internal"],
                 "-e", "LINKUP_OIDC_CLIENT_ID=synthetic", "-e", "LINKUP_OIDC_CLIENT_SECRET=synthetic",
                 "-e", "LINKUP_OIDC_REDIRECT_URI=https://link.example.invalid/auth/callback"]
    else:
        # Loopback-only dev identity belongs solely to this disposable fixture.
        args += ["-e", "LINKUP_DEV_MODE=true"]
    cid = command(*args, image)
    assert re.fullmatch(r"[a-f0-9]{64}", cid)
    base = "http://127.0.0.1:" + str(port)
    try:
        deadline = time.monotonic() + 30
        while True:
            try:
                status, body, _ = request(base, "/healthz")
                expected = {"status": "healthy", "service": "linkup", "sqlite": "ready"}
                assert status == 200 and json.loads(body) == expected
                assert command("docker", "inspect", "--format", "{{.State.Health.Status}}", cid) == "healthy"
                break
            except (OSError, AssertionError):
                if time.monotonic() >= deadline:
                    raise RuntimeError("synthetic runtime health timeout")
                time.sleep(0.2)
        # Verify the running server under its image default, without --user or
        # installing a shell and id inside the production image.
        processes = command("docker", "top", cid, "-eo", "pid,uid,gid,comm").splitlines()[1:]
        ids = [row.split()[1:3] for row in processes if row.split()[-1] == "linkup"]
        assert ids == [["10001", "10001"]], "unexpected LinkUp process identity"
        yield base
    finally:
        command("docker", "stop", "--time", "10", cid)
        command("docker", "rm", cid)


def create(base, slug, url="https://example.org/first", **fields):
    status, body, _ = request(base, "/api/links", "POST", dict(url=url, custom_slug=slug, **fields))
    assert status == 201
    value = json.loads(body)["link"]
    assert value["slug"] == slug and value["created_by"] == "dev-user-id"
    assert 1_000_000_000 < value["created_at"] < 10_000_000_000
    return value["id"]


def update(base, identity, **fields):
    assert request(base, "/api/links/" + identity, "PATCH", fields)[0] == 200


def credentials(now):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    key = hashlib.sha256(SYNTHETIC_SECRET.encode()).digest()
    def encrypt(raw):
        nonce = os.urandom(12)
        return base64.urlsafe_b64encode(nonce + AESGCM(key).encrypt(nonce, raw, None)).decode()
    cookie = encrypt(json.dumps({"user_id": "dev-user-id", "username": "dev-user", "email": "synthetic@example.invalid",
                                 "session_id": "revoked", "is_admin": False, "created_at": now}).encode())
    api_key = "lk_live_" + os.urandom(24).hex()
    return {"cookie": cookie, "access_token": encrypt(b"synthetic-access"), "api_key": api_key,
            "key_hash": hashlib.sha256(api_key.encode()).hexdigest(), "key_id":"oidc-subject-v2:synthetic-fixture"}


def check_initial_report(report, initial_day):
    # A measured predecessor already counted the printed visit. Earlier
    # versions have no attributable day. Never fabricate one on upgrade.
    today = report["today"]
    assert report["todayClicks"] == int(initial_day == today)
    daily = report["daily"]
    assert len(daily) in (14, 60, 180)
    for index, value in enumerate(daily):
        day = today - (len(daily) - index) * 86400
        expected = int(initial_day == day) if day >= report["firstDay"] else None
        assert value == expected


def oidc_smoke(image, data, auth, expected, key_expected=None, exercise=False, initial_day=None):
    issuer = "https://id.example.invalid/auth/v1"
    class Provider(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_GET(self):
            internal = "http://127.0.0.1:" + str(self.server.server_port)
            if self.path == "/auth/v1/userinfo":
                self.send_response(200 if self.headers.get("Authorization") == "Bearer synthetic-access" else 401)
                self.send_header("Content-Type", "application/json");self.end_headers()
                self.wfile.write(json.dumps({"sub": "dev-user-id", "preferred_username": "dev-user",
                                            "email": "synthetic@example.invalid", "groups": []}).encode())
                return
            doc = {"issuer": issuer, "authorization_endpoint": internal + "/auth/v1/authorize",
                   "token_endpoint": internal + "/auth/v1/token", "jwks_uri": internal + "/auth/v1/jwks",
                   "userinfo_endpoint": internal + "/auth/v1/userinfo",
                   "response_types_supported": ["code"], "subject_types_supported": ["public"],
                   "id_token_signing_alg_values_supported": ["RS256"]}
            self.send_response(200);self.send_header("Content-Type", "application/json");self.end_headers()
            self.wfile.write(json.dumps(doc if self.path.endswith("openid-configuration") else {"keys": []}).encode())
    provider = http.server.HTTPServer(("127.0.0.1", 0), Provider)
    thread = threading.Thread(target=provider.serve_forever, daemon=True);thread.start()
    try:
        with serve(image, data, {"issuer": issuer, "internal": "http://127.0.0.1:" + str(provider.server_port)}) as base:
            assert request(base, "/api/links")[0] == 401
            status, _, headers = request(base, "/auth/login")
            target = urllib.parse.urlsplit(headers["Location"]);query = urllib.parse.parse_qs(target.query)
            assert status == 303 and target.netloc == "id.example.invalid" and target.path == "/auth/v1/authorize"
            assert query["code_challenge_method"] == ["S256"] and query["response_type"] == ["code"]
            assert len(query["state"]) == len(query["code_challenge"]) == 1 and query["state"][0] and query["code_challenge"][0]
            assert query["redirect_uri"] == ["https://link.example.invalid/auth/callback"]
            assert request(base, "/api/links", headers={"Cookie": "linkup_session=" + auth["cookie"]})[0] == expected
            assert request(base, "/api/links", headers={"Authorization": "Bearer " + auth["api_key"]})[0] == (expected if key_expected is None else key_expected)
            if "route_key" in auth:
                assert request(base, "/api/links", headers={"Authorization": "Bearer " + auth["route_key"]})[0] == (expected if key_expected is None else key_expected)
            if "original_api_key" in auth:
                assert request(base, "/api/links", headers={"Authorization": "Bearer " + auth["original_api_key"]})[0] == (expected if key_expected is None else key_expected)
            if exercise:
                cookie = {"Cookie": "linkup_session=" + auth["cookie"]}
                # Exercise the authenticated library on the actual candidate image.
                assert request(base, "/api/library")[0] == 401
                assert request(base, "/api/library/analytics")[0] == 401
                status, body, _ = request(base, "/api/library/analytics", headers=cookie)
                assert status == 200
                check_initial_report(json.loads(body), initial_day)
                status, body, _ = request(base, "/api/library", headers=cookie)
                assert status == 200
                library = json.loads(body)
                printed, = [row for row in library["items"] if row["slug"] == "printed"]
                assert printed["click_count"] == 1 and not printed["favorite"]
                mark = {"action": "favorite", "ids": [printed["id"]], "revision": library["revision"]}
                status, body, _ = request(base, "/api/library/batch", "POST", mark, cookie)
                assert status == 200 and json.loads(body)["changed"] == 1
                status, body, _ = request(base, "/api/library?scope=fav", headers=cookie)
                assert status == 200 and json.loads(body)["clicks"] == 1
                assert [row["id"] for row in json.loads(body)["items"]] == [printed["id"]]
                status, body, _ = request(base, "/api/keys", "POST", {"name":"actual route"}, cookie)
                assert status == 201
                created = json.loads(body);assert created["api_key"]["user_id"] == "dev-user-id"
                key = {"Authorization":"Bearer " + created["secret"]}
                status, body, _ = request(base, "/api/links", "POST", {"url":"https://example.org/key","custom_slug":"real-key-link"}, key)
                assert status == 201 and json.loads(body)["link"]["created_by"] == "dev-user-id"
                assert request(base, "/api/keys/" + created["api_key"]["id"], "DELETE", headers=cookie)[0] == 200
                assert request(base, "/api/links", headers=key)[0] == 401
                status, body, _ = request(base, "/api/keys", "POST", {"name":"return compatibility"}, cookie)
                assert status == 201
                auth["route_key"] = json.loads(body)["secret"]
                auth["route_key_id"] = json.loads(body)["api_key"]["id"]
                assert request(base, "/api/links", headers={"Authorization":"Bearer " + auth["route_key"]})[0] == 200
                # Removing/restoring the pathname does not change user rows.
                live = data / "linkup.db";missing = data / "probe-missing.db"
                live.rename(missing)
                try:
                    assert request(base,"/healthz")[0] == 503 and request(base,"/health")[0] == 200
                    assert not live.exists()
                finally: missing.rename(live)
                assert request(base,"/healthz")[0] == 200
    finally:
        provider.shutdown();provider.server_close();thread.join(timeout=2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--baseline", required=True, help="previous release, already resolved and signature-verified")
    parser.add_argument("--baseline-version", required=True)
    parser.add_argument("--baseline-source", required=True)
    parser.add_argument("--arch", choices=("amd64", "arm64"), required=True)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    assert re.fullmatch(r"ghcr\.io/ulzuhan/linkup@sha256:[a-f0-9]{64}", args.baseline)
    assert re.fullmatch(r"0\.\d+\.\d+", args.baseline_version) and re.fullmatch(r"[a-f0-9]{40}", args.baseline_source)
    baseline = {"image": args.baseline, "version": args.baseline_version, "source": args.baseline_source}
    command("docker", "pull", args.baseline)
    images = {name: json.loads(command("docker", "image", "inspect", ref))[0]
              for name, ref in (("baseline", args.baseline), ("candidate", args.candidate))}
    prev = images["baseline"]; c = images["candidate"]
    assert prev["Config"]["Labels"]["org.opencontainers.image.revision"] == args.baseline_source
    assert prev["Config"]["Labels"].get("org.opencontainers.image.version", args.baseline_version) == args.baseline_version
    assert c["Config"]["Labels"]["io.kaicorp.linkup.rollback-image"] == args.baseline
    assert c["Config"]["Labels"]["org.opencontainers.image.version"] == (ROOT / "VERSION").read_text().strip()
    for image in images.values():
        assert image["Architecture"] == args.arch and image["Os"] == "linux" and image["Config"]["User"] == "linkup:linkup"
        for name, value in CONTRACTS.items():
            assert image["Config"]["Labels"]["io.kaicorp.linkup." + name] == value
    assert c["Id"] == args.candidate and c["Id"] != prev["Id"]
    rehearse_storage(args)
    print(f"PASS: exact candidate -> signed {args.baseline_version} image return over current SQLite on {args.arch}, one app writer at a time")
    print("PASS: API writes, slugs/owners/seconds, pause/delete, budgets, logout replay IDs and key/session deletions preserved")
    print("PASS: WAL-consistent backup and separate restore integrity/schema; OIDC discovery/login/PKCE smoke")
    print("PROVEN LIMIT: stale restore loses new writes and revives deleted session/key; manual data restore only")
    if args.report:
        args.report.write_text(json.dumps({"status":"passed", "arch":args.arch, "baseline":{**baseline,"runtime_id":prev["Id"],"published":True},
            "candidate":{"runtime_id":c["Id"],"source":c["Config"]["Labels"]["org.opencontainers.image.revision"],"published":False},
            "data_action":"image-only-current-sqlite",
            "checks":["WAL backup integrity/schema", "previous/candidate typed cookie and real key routes", "candidate-created key usable after return",
                "authenticated library favorite survives image return", "current writes and original link identity preserved", "pause/delete/budget/counters preserved", "key/session/JTI revocations preserved",
                "personal analytics, daily counts, A/B revisions and same-database re-entry",
                "SQLite readiness and discovery/login/PKCE", "separate stale restore proves data loss and credential resurrection"]}, indent=2)+"\n")


def rehearse_storage(args):
    with tempfile.TemporaryDirectory(prefix="linkup-image-") as tmp:
        root = Path(tmp);root.chmod(0o755);data = root / "data";data.mkdir(mode=0o777);data.chmod(0o777)
        with serve(args.baseline, data) as base:
            ids = {name: create(base, name) for name in ("printed", "paused", "deleted", "budget")}
            assert request(base, "/printed")[0] == 302
            deadline = time.monotonic() + 5
            db = sqlite3.connect(data / "linkup.db")
            while db.execute("SELECT click_count FROM links WHERE id=?", (ids["printed"],)).fetchone()[0] < 1:
                assert time.monotonic() < deadline;time.sleep(0.05)
            now = int(time.time())
            auth = credentials(now)
            db.execute("INSERT INTO oidc_sessions VALUES(?,?,?,?,?,?)", ("revoked", "dev-user-id", "sid", "dev-user", auth["access_token"], now + 3600))
            # Typed synthetic subject credential, already supported by the previous release.
            db.execute("INSERT INTO api_keys VALUES(?,?,?,?,?,?,?)", (auth["key_id"], "dev-user-id", "key", "prefix", auth["key_hash"], None, now))
            db.execute("INSERT INTO webhooks VALUES(?,?,?,?,?,?,?)", ("webhook", "sub", "https://example.org/hook", "synthetic", "link.created", 0, now))
            db.commit();integrity(db);schema(db, initial_source=args.baseline_source);inventory(data)
            measured = args.baseline_source not in (PRE_ANALYTICS_SOURCE, PRE_EDITOR_SOURCE, PRE_LIBRARY_SOURCE)
            initial_day = None
            if measured:
                [(initial_day, count)] = db.execute(
                    "SELECT day,click_count FROM link_daily_clicks WHERE link_id=?", (ids["printed"],))
                assert count == 1 and initial_day % 86400 == 0
            original_identity = db.execute("SELECT id,slug,created_by,created_at FROM links ORDER BY id").fetchall()
            source = sqlite3.connect("file:" + str(data / "linkup.db") + "?mode=ro", uri=True)
            backup = sqlite3.connect(root / "backup.db");source.backup(backup);integrity(backup);schema(backup, initial_source=args.baseline_source)
            # Includes committed WAL while the source writer remains running.
            assert backup.execute("SELECT click_count FROM links WHERE id=?", (ids["printed"],)).fetchone() == (1,)
            backup.close();source.close();db.close()
        oidc_smoke(args.baseline, data, auth, 200)
        oidc_smoke(args.candidate, data, auth, 200, exercise=True, initial_day=initial_day)
        # Primary credentials now come from POST /api/keys, not seeded hashes.
        auth["original_api_key"] = auth["api_key"]
        auth["api_key"] = auth["route_key"]
        oidc_smoke(args.candidate, data, auth, 200)
        # Keys created through the candidate's real route must remain usable after the return.
        oidc_smoke(args.baseline, data, auth, 200)
        with serve(args.candidate, data) as base:
            # Verify complete UTC days as well as the current partial day.
            code, report, _ = request(base, "/api/library/analytics?days=90")
            report = json.loads(report)
            assert code == 200 and len(report["daily"]) == 180
            check_initial_report(report, initial_day)
            assert next(x for x in report["links"] if x["id"] == ids["printed"])["lifetime"] == 1
            archived_id = create(base, "split-proof", "https://example.org/root")
            update(base, archived_id, ab_variants=[dict(name="old", weight=100, target_url="https://example.org/old")])
            status, _, headers = request(base, "/split-proof")
            assert status == 302 and headers["Location"] == "https://example.org/old"
            update(base, archived_id, ab_variants=[])
            assert request(base, "/printed")[0] == 302
            update(base, ids["printed"], target_url="https://example.org/after")
            update(base, ids["paused"], is_active=False)
            update(base, ids["budget"], max_clicks=1)
            assert request(base, "/budget")[0] == 302
            deadline = time.monotonic() + 5
            db = sqlite3.connect(data / "linkup.db")
            while db.execute("SELECT click_count FROM links WHERE id=?", (ids["budget"],)).fetchone()[0] < 1:
                assert time.monotonic() < deadline;time.sleep(0.05)
            db.close()
            assert request(base, "/budget")[0] == 410
            assert request(base, "/api/links/" + ids["deleted"], "DELETE")[0] == 200
            ids["new"] = create(base, "new-after-backup", "https://example.org/new")
            assert request(base, "/paused")[0] == 410 and request(base, "/deleted")[0] == 404
            db = sqlite3.connect(data / "linkup.db");db.execute("DELETE FROM oidc_sessions WHERE id='revoked'")
            db.execute("DELETE FROM api_keys WHERE id IN (?,?)", (auth["key_id"], auth["route_key_id"]));db.execute("INSERT INTO oidc_logout_jtis VALUES(?,?)", ("logout", now + 3600));db.commit()
            assert db.execute("SELECT revision,variant,click_count FROM link_daily_clicks WHERE link_id=?", (archived_id,)).fetchall() == [(1, "old", 1)]
            assert db.execute("SELECT SUM(click_count) FROM link_daily_clicks WHERE link_id=?", (ids["printed"],)).fetchone() == (1 + int(measured),)
            assert db.execute("SELECT COUNT(*) FROM link_measurement WHERE link_id=?", (ids["deleted"],)).fetchone() == (0,)
            integrity(db);schema(db);db.close()
        with serve(args.baseline, data) as base:
            assert request(base, "/printed")[2]["Location"] == "https://example.org/after"
            assert request(base, "/new-after-backup")[0] == 302
            assert request(base, "/paused")[0] == 410 and request(base, "/deleted")[0] == 404
            assert request(base, "/budget")[0] == 410
            db = sqlite3.connect(data / "linkup.db");integrity(db);schema(db);inventory(data)
            assert db.execute("SELECT count(*) FROM oidc_sessions WHERE id='revoked'").fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM api_keys WHERE id IN (?,?)", (auth["key_id"], auth["route_key_id"])).fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM oidc_logout_jtis WHERE jti='logout'").fetchone() == (1,)
            assert db.execute("SELECT secret FROM webhooks WHERE id='webhook'").fetchone() == ("synthetic",)
            assert db.execute("SELECT created_by FROM links WHERE id=?", (ids["printed"],)).fetchone() == ("dev-user-id",)
            assert db.execute("SELECT max_clicks,click_count FROM links WHERE id=?", (ids["budget"],)).fetchone() == (1, 1)
            assert db.execute("SELECT name,click_count FROM link_variant_history WHERE link_id=?", (archived_id,)).fetchall() == [("old", 1)]
            assert db.execute("SELECT link_id,user_id FROM link_favorites").fetchall() == [(ids["printed"], "dev-user-id")]
            assert db.execute("SELECT click_count FROM links WHERE id=?", (ids["printed"],)).fetchone() == (3,)
            assert db.execute("SELECT id,slug,created_by,created_at FROM links WHERE id IN (?,?,?,?) ORDER BY id", tuple(ids[name] for name in ("printed", "paused", "deleted", "budget"))).fetchall() == [row for row in original_identity if row[0] != ids["deleted"]]
            db.close()
        # 0.12 and later count daily visits during the return as well.
        # Pre-analytics binaries advance only the lifetime count.
        with serve(args.candidate, data) as base:
            code, report, _ = request(base, "/api/library/analytics?link=" + ids["printed"])
            report = json.loads(report)
            assert code == 200 and report["links"][0]["lifetime"] == 3
            db = sqlite3.connect(data / "linkup.db")
            assert db.execute("SELECT accounted FROM link_measurement WHERE link_id=?", (ids["printed"],)).fetchone() == (3,)
            assert db.execute("SELECT SUM(click_count) FROM link_daily_clicks WHERE link_id=?", (ids["printed"],)).fetchone() == (1 + 2 * int(measured),)
            integrity(db);schema(db);db.close()
        oidc_smoke(args.candidate, data, auth, 401)
        oidc_smoke(args.baseline, data, auth, 401)
        # Negative control: restore into a NEW target, never the current writer's path.
        old = sqlite3.connect("file:" + str(root / "backup.db") + "?mode=ro", uri=True)
        restored = sqlite3.connect(root / "separate-restored.db");old.backup(restored);integrity(restored);schema(restored, initial_source=args.baseline_source)
        assert restored.execute("SELECT count(*) FROM links WHERE id=?", (ids["new"],)).fetchone() == (0,)
        assert restored.execute("SELECT target_url FROM links WHERE id=?", (ids["printed"],)).fetchone() == ("https://example.org/first",)
        assert restored.execute("SELECT count(*) FROM oidc_sessions WHERE id='revoked'").fetchone() == (1,)
        assert restored.execute("SELECT count(*) FROM api_keys WHERE id=?", (auth["key_id"],)).fetchone() == (1,)
        restored.close();old.close()
        with tempfile.TemporaryDirectory(prefix="linkup-image-") as restore_tmp:
            target_root = Path(restore_tmp);target_root.chmod(0o755)
            target = target_root / "data";target.mkdir(mode=0o777);target.chmod(0o777)
            old = sqlite3.connect("file:" + str(root / "backup.db") + "?mode=ro", uri=True)
            restored = sqlite3.connect(target / "linkup.db");old.backup(restored);restored.close();old.close()
            (target / "linkup.db").chmod(0o666)
            oidc_smoke(args.baseline, target, {**{k:v for k,v in auth.items() if k not in ("route_key", "route_key_id")}, "api_key":auth["original_api_key"]}, 200)


if __name__ == "__main__":
    main()
