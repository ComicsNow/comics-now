import inspect
import json
import unittest
from unittest.mock import patch

import pytest

from comics_mcp import modal_scraper, server


class TestMcpTools(unittest.TestCase):
    @patch.object(server, "_request")
    def test_get_gemini_status(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": {
                "enabled": True,
                "hasApiKey": True,
                "termsAccepted": True,
                "model": "gemini-3.5-flash-lite",
                "dailyCap": 500,
                "dailyUsed": 7,
            },
        }
        res_str = server.get_gemini_status()
        res = json.loads(res_str)
        mock_req.assert_called_once_with("GET", "/api/v1/gemini/config")
        self.assertTrue(res["ok"])
        self.assertEqual(res["data"]["model"], "gemini-3.5-flash-lite")

    @patch.object(server, "_request")
    def test_list_gemini_models(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": {
                "models": [
                    {"id": "gemini-3.5-flash-lite", "displayName": "Gemini 3.5 Flash-Lite"}
                ],
                "source": "default",
            },
        }
        res_str = server.list_gemini_models(api_key="test-key")
        res = json.loads(res_str)
        mock_req.assert_called_once_with(
            "GET", "/api/v1/gemini/models", headers={"X-Gemini-Api-Key": "test-key"}
        )
        self.assertEqual(len(res["data"]["models"]), 1)

    @patch.object(server, "_request")
    def test_external_metadata_search(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": [{"title": "Nightward #1", "source": "metron"}],
        }
        res_str = server.external_metadata_search("Nightward", source="all")
        res = json.loads(res_str)
        mock_req.assert_called_once_with(
            "GET", "/api/v1/search/external", params={"query": "Nightward", "source": "all"}
        )
        self.assertTrue(res["ok"])
        self.assertEqual(res["data"][0]["title"], "Nightward #1")

    @patch.object(server, "_request")
    def test_external_metadata_search_new_sources_and_filters(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": [{"title": "Frieren Vol. 1", "source": "mangadex"}],
        }
        res_str = server.external_metadata_search(
            "Frieren", source="mangadex", year=2020, issue_number="1"
        )
        res = json.loads(res_str)
        mock_req.assert_called_once_with(
            "GET",
            "/api/v1/search/external",
            params={"query": "Frieren", "source": "mangadex", "year": "2020", "issueNumber": "1"},
        )
        self.assertTrue(res["ok"])
        self.assertEqual(res["data"][0]["source"], "mangadex")

    @patch.object(server, "_request")
    def test_get_metadata_sources(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": {"sources": ["comicvine", "metron", "gcd"]},
        }
        res_str = server.get_metadata_sources()
        res = json.loads(res_str)
        mock_req.assert_called_once_with("GET", "/api/v1/tag-comics-now/sources")
        self.assertIn("comicvine", res["data"]["sources"])

    @patch.object(server, "_request")
    def test_get_tag_comics_now_pending_details(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": {"comicId": "123", "candidates": []},
        }
        res_str = server.get_tag_comics_now_pending_details()
        res = json.loads(res_str)
        mock_req.assert_called_once_with("GET", "/api/v1/tag-comics-now/pending-details")
        self.assertEqual(res["data"]["comicId"], "123")

    @patch.object(server, "_request")
    def test_get_organization_rules(self, mock_req):
        def side_effect(method, path, **kwargs):
            if path == "/api/v1/tag-comics-now/naming-rules":
                return {"status": 200, "ok": True, "data": {"rules": {"tokens": ["{series}"]}}}
            if path == "/api/v1/tag-comics-now/folder-rules":
                return {"status": 200, "ok": True, "data": {"rules": {"hierarchy": ["{publisher}"]}}}
            return {"status": 404, "ok": False}

        mock_req.side_effect = side_effect
        res_str = server.get_organization_rules()
        res = json.loads(res_str)
        self.assertEqual(res["namingRules"]["tokens"], ["{series}"])
        self.assertEqual(res["folderRules"]["hierarchy"], ["{publisher}"])

    @patch.object(server, "_request")
    def test_preview_comic_organization(self, mock_req):
        def side_effect(method, path, **kwargs):
            if path == "/api/v1/tag-comics-now/naming-preview":
                return {"status": 200, "ok": True, "data": {"filename": "Nightward #001 (2016).cbz"}}
            if path == "/api/v1/tag-comics-now/folder-preview":
                return {"status": 200, "ok": True, "data": {"folderPath": "DC Comics/Nightward"}}
            return {"status": 404, "ok": False}

        mock_req.side_effect = side_effect
        res_str = server.preview_comic_organization({"series": "Nightward", "issue": "1"})
        res = json.loads(res_str)
        self.assertEqual(res["filename"], "Nightward #001 (2016).cbz")
        self.assertEqual(res["folderPath"], "DC Comics/Nightward")

    @patch.object(server, "_request")
    def test_preview_comic_organization_direct(self, mock_req):
        def side_effect(method, path, body=None, **kwargs):
            self.assertIn("Series", body["metadata"])
            self.assertIn("Number", body["metadata"])
            if path == "/api/v1/tag-comics-now/naming-preview":
                return {"ok": True, "filename": "Skywarden #001 (2018).cbz"}
            if path == "/api/v1/tag-comics-now/folder-preview":
                return {"ok": True, "folderPath": "DC Comics/Skywarden"}
            return {"ok": False}

        mock_req.side_effect = side_effect
        res_str = server.preview_comic_organization({"series": "Skywarden", "issue": "1"})
        res = json.loads(res_str)
        self.assertEqual(res["filename"], "Skywarden #001 (2018).cbz")
        self.assertEqual(res["folderPath"], "DC Comics/Skywarden")


    @patch.object(server, "_request")
    def test_get_guided_status(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": {"isRunning": False, "queueLength": 0},
        }
        res_str = server.get_guided_status()
        res = json.loads(res_str)
        mock_req.assert_called_once_with("GET", "/api/v1/guided/status")
        self.assertFalse(res["data"]["isRunning"])

    @patch.object(server, "_request")
    def test_get_guided_logs(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": [{"timestamp": 12345, "message": "Detection complete"}],
        }
        res_str = server.get_guided_logs()
        res = json.loads(res_str)
        mock_req.assert_called_once_with("GET", "/api/v1/guided/logs")
        self.assertEqual(len(res["data"]), 1)

    @patch.object(server, "_request")
    def test_trigger_guided_detection(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": {"started": True, "scope": "comic", "target": "c_123"},
        }
        res_str = server.trigger_guided_detection(scope="comic", target="c_123", force=True)
        res = json.loads(res_str)
        mock_req.assert_called_once_with(
            "POST",
            "/api/v1/guided/run-scope",
            body={"scope": "comic", "target": "c_123", "force": True},
        )
        self.assertTrue(res["data"]["started"])

    @patch.object(server, "_request")
    def test_list_libraries(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": [{"id": "main", "name": "Main Library", "path": "/comics"}],
        }
        res_str = server.list_libraries()
        res = json.loads(res_str)
        mock_req.assert_called_once_with("GET", "/api/v1/admin/libraries")
        self.assertEqual(res["data"][0]["id"], "main")

    @patch.object(server, "_request")
    def test_get_user_stats(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": {"totalComics": 100, "readComics": 42},
        }
        res_str = server.get_user_stats("usr_abc")
        res = json.loads(res_str)
        mock_req.assert_called_once_with("GET", "/api/v1/users/usr_abc/stats")
        self.assertEqual(res["data"]["readComics"], 42)

    @patch.object(server, "_request")
    def test_get_operation_errors(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": [],
        }
        res_str = server.get_operation_errors()
        res = json.loads(res_str)
        mock_req.assert_called_once_with("GET", "/api/v1/operation-errors")
        self.assertEqual(res["data"], [])

    @patch.object(server, "_request")
    def test_extract_metadata_from_url(self, mock_req):
        mock_req.return_value = {
            "status": 200,
            "ok": True,
            "data": {
                "success": True,
                "metadata": {
                    "Series": "Nightward",
                    "Number": "1",
                    "Publisher": "DC Comics",
                    "Writer": "Tom King",
                },
                "dailyUsed": 8,
            },
        }
        res_str = server.extract_metadata_from_url("https://leagueofcomicgeeks.com/comic/123/nightward-1", filename="Nightward 001.cbz")
        res = json.loads(res_str)
        mock_req.assert_called_once_with(
            "POST",
            "/api/v1/metadata/extract-from-url",
            body={"url": "https://leagueofcomicgeeks.com/comic/123/nightward-1", "filename": "Nightward 001.cbz"},
        )
        self.assertEqual(res["data"]["metadata"]["Series"], "Nightward")
        self.assertEqual(res["data"]["dailyUsed"], 8)

    @patch.object(server, "_request")
    def test_tag_comic_from_url(self, mock_req):
        mock_req.side_effect = [
            # 1. GET /api/v1/comics/c_123/tags
            {
                "status": 200,
                "ok": True,
                "data": {
                    "comicId": "c_123",
                    "name": "Nightward 001.cbz",
                    "dbMetadata": {"Series": "Nightward"},
                },
            },
            # 2. POST /api/v1/metadata/extract-from-url
            {
                "status": 200,
                "ok": True,
                "data": {
                    "success": True,
                    "metadata": {
                        "Series": "Nightward",
                        "Number": "1",
                        "Publisher": "DC Comics",
                        "Writer": "Tom King",
                    },
                    "dailyUsed": 9,
                },
            },
            # 3. POST /api/v1/comics/c_123/tags
            {
                "status": 200,
                "ok": True,
                "data": {"storage": "sidecar", "fields": {"Series": "Nightward", "Number": "1"}},
            },
        ]
        res_str = server.tag_comic_from_url("c_123", "https://leagueofcomicgeeks.com/comic/123/nightward-1", storage="sidecar")
        res = json.loads(res_str)
        self.assertTrue(res["ok"])
        self.assertEqual(res["data"]["comicId"], "c_123")
        self.assertEqual(res["data"]["fields"]["Series"], "Nightward")
        self.assertEqual(res["data"]["dailyUsed"], 9)
        self.assertEqual(mock_req.call_count, 3)

    @patch("uvicorn.run")
    @patch.dict("os.environ", {"MCP_TRANSPORT": "sse", "MCP_PORT": "3018"})
    def test_http_app_has_no_hardcoded_oauth_discovery(self, mock_uvicorn_run):
        import asyncio

        server.main()
        self.assertTrue(mock_uvicorn_run.called)
        asgi_app = mock_uvicorn_run.call_args[0][0]

        messages = []

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(msg):
            messages.append(msg)

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": "/.well-known/oauth-protected-resource",
            "raw_path": b"/.well-known/oauth-protected-resource",
            "query_string": b"",
            "headers": [],
        }

        asyncio.run(asgi_app(scope, receive, send))
        body = b"".join(m.get("body", b"") for m in messages if m.get("type") == "http.response.body")
        self.assertNotIn(b"authorization_servers", body)
        self.assertNotIn(b"authorization_endpoint", body)

    @patch("uvicorn.run")
    @patch.dict("os.environ", {"MCP_TRANSPORT": "sse", "MCP_PORT": "3018", "MCP_DISABLE_DNS_REBINDING": "1"})
    def test_sse_transport_initializes_sse_app_and_serves_endpoint(self, mock_uvicorn_run):
        from starlette.testclient import TestClient

        server.main()
        self.assertTrue(mock_uvicorn_run.called)
        asgi_app = mock_uvicorn_run.call_args[0][0]
        client = TestClient(asgi_app)
        with client.stream("GET", "/sse") as response:
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers.get("content-type"), "text/event-stream; charset=utf-8")
            raw = next(response.iter_raw()).decode("utf-8")
            self.assertIn("event: endpoint", raw)
            self.assertIn("/messages/?session_id=", raw)



if __name__ == "__main__":
    unittest.main()


def test_modal_scraper_http_get_blocks_ssrf(monkeypatch):
    called = []
    monkeypatch.setattr(
        modal_scraper.urllib.request,
        "urlopen",
        lambda *args, **kwargs: called.append(args),
    )

    for bad_url in [
        "file:///etc/passwd",
        "http://127.0.0.1:5000/",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]/",
        "http://10.0.0.1/",
        "http://metadata.google.internal/",
    ]:
        with pytest.raises(ValueError):
            modal_scraper._http_get(bad_url)

    assert len(called) == 0


def test_is_destructive_blocks_all_destructive_keywords():
    for path in [
        "/api/v1/convert/delete-cbr",
        "/api/v1/convert/delete-pdf",
        "/api/v1/scan-logs/clear",
        "/api/v1/reading-lists/bulk-remove-comics",
        "/api/v1/admin/cache/reset",
        "/api/v1/admin/db/prune",
        "/api/v1/admin/jobs/purge",
        "/api/v1/admin/table/drop",
        "/api/v1/admin/session/destroy",
        "/api/v1/admin/library/wipe",
        "/api/v1/admin/logs/truncate",
        "/api/v1/metadata/overwrite",
    ]:
        assert server._is_destructive("POST", path) is True, f"Expected destructive: {path}"
        assert server._is_destructive("PUT", path) is True, f"Expected destructive PUT: {path}"

    assert server._is_destructive("GET", "/api/v1/comics") is False
    assert server._is_destructive("POST", "/api/v1/auth/login") is False


def test_mcp_cors_configuration_is_restricted(monkeypatch):
    src = inspect.getsource(server)
    assert 'allow_origins=["*"]' not in src

    cors_kwargs = server._get_cors_kwargs()
    assert cors_kwargs["allow_credentials"] is False
    assert "*" not in cors_kwargs["allow_origins"]
    assert "http://localhost:3000" in cors_kwargs["allow_origins"]

    monkeypatch.setenv("MCP_ALLOWED_ORIGINS", "https://comics.example.com, https://admin.example.com")
    custom_kwargs = server._get_cors_kwargs()
    assert custom_kwargs["allow_origins"] == ["https://comics.example.com", "https://admin.example.com"]
    assert custom_kwargs["allow_credentials"] is False
