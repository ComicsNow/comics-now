"""Tests for Item 4 (MCP call_api path normalization & destructive guard) and Item 12 (query_db close)."""

import json
import sqlite3
from unittest.mock import MagicMock, patch

from comics_mcp.tools import core


def test_is_destructive_blocks_query_and_trailing_slash_bypasses():
    assert core._is_destructive("POST", "/api/v1/settings?x=1") is True
    assert core._is_destructive("POST", "/api/v1/settings/") is True
    assert core._is_destructive("POST", "/api/v1/admin/libraries/?foo=bar") is True
    assert core._is_destructive("POST", "/api/v1/move-comics/") is True
    assert core._is_destructive("POST", "/api/v1/rename-cbz?a=1") is True
    assert core._is_destructive("POST", "/api/v1/tag-comics-now/run/") is True


def test_is_destructive_blocks_traversal_and_url_encoded_exemption_bypass():
    assert core._is_destructive("DELETE", "/api/v1/reading-lists/../../api/v1/admin/libraries") is True
    assert core._is_destructive("DELETE", "/api/v1/reading-lists/%2e%2e/%2e%2e/api/v1/admin/libraries") is True
    assert core._is_destructive("POST", "/api/v1/%73ettings") is True
    assert core._is_destructive("DELETE", "/api/v1/reading-lists/list-123") is False


def test_call_api_rejects_traversal_and_non_api_paths():
    with patch.object(core, "_request") as mock_req:
        for bad_path in [
            "/api/v1/reading-lists/../../api/v1/admin/libraries",
            "/api/v1/comics/../admin/users",
            "/aria-rpc",
            "http://127.0.0.1:6800/jsonrpc",
            "//127.0.0.1:5000/api/health",
        ]:
            raw = core.call_api("GET", bad_path)
            data = json.loads(raw)
            assert data.get("blocked") is True or "error" in data, f"Expected block for {bad_path}: {data}"
        mock_req.assert_not_called()


def test_query_db_closes_connection_on_sqlite_error(monkeypatch):
    mock_conn = MagicMock()
    mock_conn.execute.side_effect = sqlite3.OperationalError("no such table: bogus")
    monkeypatch.setattr(core.sqlite3, "connect", lambda *args, **kwargs: mock_conn)

    raw = core.query_db("SELECT * FROM bogus")
    data = json.loads(raw)
    assert "error" in data
    mock_conn.close.assert_called_once()
