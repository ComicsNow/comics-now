"""TDD tests for Item 5 (tagger root allowlist, internal token, loopback host) & Item 6 (story arcs user scoping & read status)."""

import json
import sqlite3
import pytest

from tagger_app.config import is_safe_browse_dir, is_safe_cbz_path
from tagger_app.continuity.library_store import _load_library_comics, clear_library_cache
from tagger_app.continuity.matcher import get_story_arcs_with_completeness, get_story_arc_detail
from tagger_app.continuity.db import init_continuity_db


def test_config_enforces_comic_roots_allowlist(tmp_path, monkeypatch):
    allowed = tmp_path / "comics_root"
    allowed.mkdir()
    allowed_sub = allowed / "DC"
    allowed_sub.mkdir()
    allowed_cbz = allowed_sub / "nightward_1.cbz"
    allowed_cbz.write_bytes(b"PK\x03\x04")

    outside = tmp_path / "comics_root_evil"
    outside.mkdir()
    outside_cbz = outside / "secret.cbz"
    outside_cbz.write_bytes(b"PK\x03\x04")

    escape_link = allowed / "escape"
    escape_link.symlink_to(outside)

    monkeypatch.setenv("TAGGER_ALLOWED_ROOTS", json.dumps([str(allowed)]))

    assert is_safe_browse_dir(str(allowed)) is True
    assert is_safe_browse_dir(str(allowed_sub)) is True
    assert is_safe_cbz_path(str(allowed_cbz)) is True

    # Sibling prefix collision & outside dirs rejected
    assert is_safe_browse_dir(str(outside)) is False
    assert is_safe_cbz_path(str(outside_cbz)) is False
    assert is_safe_browse_dir(str(escape_link)) is False
    assert is_safe_browse_dir("/tmp") is False
    assert is_safe_browse_dir("/opt") is False

    # Empty allowlist fails closed
    monkeypatch.setenv("TAGGER_ALLOWED_ROOTS", "[]")
    assert is_safe_browse_dir(str(allowed)) is False
    assert is_safe_cbz_path(str(allowed_cbz)) is False


def test_scheduler_and_library_enhance_enforce_allowed_roots(client, tmp_path, monkeypatch):
    allowed = tmp_path / "allowed"
    allowed.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    monkeypatch.setenv("TAGGER_ALLOWED_ROOTS", json.dumps([str(allowed)]))

    for ep in ("/library-enhance", "/api/library/enhance"):
        resp = client.post(ep, json={"folder_path": str(outside)})
        assert resp.status_code == 403, f"{ep} should reject outside folder, got {resp.status_code}"

    resp_sched = client.post("/scheduler-update", json={"default_directory": str(outside)})
    assert resp_sched.status_code == 403


def test_standalone_default_host_is_loopback(app_module, monkeypatch):
    monkeypatch.delenv("APP_HOST", raising=False)
    assert app_module.get_run_config()["host"] == "127.0.0.1"


def test_enforce_internal_token_fails_closed_when_not_testing(app_module, monkeypatch):
    monkeypatch.delenv("TAGGER_INTERNAL_TOKEN", raising=False)
    prev_testing = app_module.app.config.get("TESTING", False)
    app_module.app.config["TESTING"] = False
    try:
        c = app_module.app.test_client()
        assert c.get("/api/health").status_code == 200
        assert c.get("/scheduler-info").status_code == 401
    finally:
        app_module.app.config["TESTING"] = prev_testing


def test_library_store_scopes_user_status_and_fixes_zero_indexed_read_status(tmp_path):
    cn_db = tmp_path / "comics-now.db"
    conn = sqlite3.connect(str(cn_db))
    conn.execute("CREATE TABLE comics (id TEXT PRIMARY KEY, name TEXT, series TEXT, publisher TEXT, metadata TEXT, path TEXT, totalPages INT, lastReadPage INT)")
    conn.execute("CREATE TABLE user_comic_status (userId TEXT, comicId TEXT, lastReadPage INT, totalPages INT, PRIMARY KEY (userId, comicId))")
    conn.execute(
        "INSERT INTO comics VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ("c1", "Nightward #1 (2016).cbz", "Nightward", "DC Comics", json.dumps({"Series": "Nightward", "Number": "1", "Year": 2016}), "/mock/Nightward #1.cbz", 20, 0),
    )
    # User 1 finished comic (0-indexed page 19 of 20)
    conn.execute("INSERT INTO user_comic_status VALUES ('u1', 'c1', 19, 20)")
    # User 2 is still reading (page 5 of 20)
    conn.execute("INSERT INTO user_comic_status VALUES ('u2', 'c1', 5, 20)")
    conn.commit()
    conn.close()

    clear_library_cache()
    _, series_u1, _, _ = _load_library_comics(cn_db, user_id="u1")
    _, series_u2, _, _ = _load_library_comics(cn_db, user_id="u2")
    _, series_u3, _, _ = _load_library_comics(cn_db, user_id="u3")

    # No duplicated rows in series_map!
    assert len(series_u1["nightward"]) == 1
    assert len(series_u2["nightward"]) == 1
    assert len(series_u3["nightward"]) == 1

    # 0-indexed page 19 of 20 is "read", NOT "reading"
    assert series_u1["nightward"][0]["readStatus"] == "read"
    assert series_u2["nightward"][0]["readStatus"] == "reading"
    assert series_u3["nightward"][0]["readStatus"] == "unread"


def test_story_arcs_matcher_supports_user_id_and_owned_ids(tmp_path):
    cn_db = tmp_path / "comics-now.db"
    conn = sqlite3.connect(str(cn_db))
    conn.execute("CREATE TABLE comics (id TEXT PRIMARY KEY, name TEXT, series TEXT, publisher TEXT, metadata TEXT, path TEXT, totalPages INT, lastReadPage INT)")
    conn.execute("CREATE TABLE user_comic_status (userId TEXT, comicId TEXT, lastReadPage INT, totalPages INT, PRIMARY KEY (userId, comicId))")
    conn.execute(
        "INSERT INTO comics VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ("c1", "Nightward #1 (2016).cbz", "Nightward", "DC Comics", json.dumps({"Series": "Nightward", "Number": "1", "Year": 2016}), "/mock/Nightward #1.cbz", 10, 0),
    )
    conn.execute("INSERT INTO user_comic_status VALUES ('u1', 'c1', 9, 10)")
    conn.commit()
    conn.close()

    ro_db = tmp_path / "reading-orders.db"
    rconn = sqlite3.connect(str(ro_db))
    init_continuity_db(rconn)
    rconn.execute(
        "INSERT INTO reading_orders (id, title, publisher, url, issue_count) VALUES ('arc-1', 'Nightward Arc', 'DC Comics', 'https://example.com/arc', 1)"
    )
    rconn.execute(
        "INSERT INTO reading_order_issues (reading_order_id, position, series_name, issue_number, publication_date) VALUES ('arc-1', 1, 'Nightward', '1', '2016-06-01')"
    )
    rconn.commit()
    rconn.close()

    clear_library_cache()
    arcs_u1 = get_story_arcs_with_completeness(cn_db, ro_db, edition="issues", user_id="u1", include_owned_ids=True)
    arcs_u2 = get_story_arcs_with_completeness(cn_db, ro_db, edition="issues", user_id="u2", include_owned_ids=True)
    assert arcs_u1[0]["readCount"] == 1
    assert arcs_u1[0]["_ownedItems"] == [{"comicId": "c1", "readStatus": "read"}]
    assert arcs_u2[0]["readCount"] == 0
    assert arcs_u2[0]["_ownedItems"] == [{"comicId": "c1", "readStatus": "unread"}]

    detail_u1 = get_story_arc_detail("arc-1", cn_db, ro_db, user_id="u1")
    assert detail_u1["issues"][0]["readStatus"] == "read"
