"""Broader characterization of the read-only web surface.

This is the regression net guarding the upcoming app-factory refactor: it pins the
status codes and response shapes of every offline (no-network) endpoint so that moving
routes/startup around cannot silently change behavior.
"""


def test_scheduler_info(client):
    resp = client.get("/scheduler-info")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert "config" in data and "status" in data
    # the config exposes the known keys
    assert "enabled_sources" in data["config"]


def test_homepage_widget_shape(client):
    resp = client.get("/api/homepage")
    assert resp.status_code == 200
    items = resp.get_json()
    assert isinstance(items, list) and len(items) == 3
    labels = {i["label"] for i in items}
    assert labels == {"Status", "Total Tagged", "History"}


def test_logs_list(client):
    resp = client.get("/api/logs")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert isinstance(data["logs"], list)


def test_log_detail_missing_is_404(client):
    resp = client.get("/api/logs/does-not-exist")
    assert resp.status_code == 404
    assert "error" in resp.get_json()


def test_local_files_lists(client):
    resp = client.get("/local-files")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert isinstance(data["files"], list)


def test_browse_files_with_path(client, tmp_path, monkeypatch):
    monkeypatch.setenv("TAGGER_ALLOWED_ROOTS", str(tmp_path))
    (tmp_path / "sub").mkdir()
    resp = client.get("/browse-files", query_string={"path": str(tmp_path)})
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert data["current_path"] == str(tmp_path)
    assert any(d["name"] == "sub" for d in data["subdirs"])


def test_download_unknown_session_404(client):
    resp = client.get("/download/nonexistent-session")
    assert resp.status_code == 404


def test_active_scan_idle(client):
    resp = client.get("/api/active-scan")
    assert resp.status_code == 200
    assert resp.get_json()["active"] is False


def test_search_forbiddenplanet(client, monkeypatch):
    from tagger_app.blueprints import api_v1
    monkeypatch.setattr(api_v1, "search_forbiddenplanet_multi", lambda q: [{"title": "Nightward #1", "issue": "1"}])
    resp = client.post("/api/search", json={"source": "forbiddenplanet", "query": "Nightward"})
    assert resp.status_code == 200
    results = resp.get_json()
    assert len(results) == 1
    assert results[0]["source"] == "forbiddenplanet"


def test_search_all_includes_forbiddenplanet(client, monkeypatch):
    from tagger_app.blueprints import api_v1
    called = []
    # Mock other network sources to keep the test instant
    monkeypatch.setattr(api_v1, "search_gcd_multi", lambda q: [])
    monkeypatch.setattr(api_v1, "search_lcg_multi", lambda q: [])
    monkeypatch.setattr(api_v1, "search_goodreads_multi", lambda q: [])
    monkeypatch.setattr(api_v1, "search_blackwells_multi", lambda q: [])
    monkeypatch.setattr(api_v1, "search_waterstones_multi", lambda q: [])
    monkeypatch.setattr(api_v1, "search_googlebooks_multi", lambda q, **kwargs: [])
    monkeypatch.setattr(api_v1, "search_amazon_multi", lambda q: [])
    monkeypatch.setattr(api_v1, "search_mangadex_multi", lambda q, **kwargs: [{"title": "MD Result"}])
    monkeypatch.setattr(api_v1, "search_openlibrary_multi", lambda q, **kwargs: [{"title": "OL Result"}])
    monkeypatch.setattr(api_v1, "search_bedetheque_multi", lambda q, **kwargs: [{"title": "BD Result"}])
    monkeypatch.setattr(api_v1, "search_hardcover_multi", lambda q, **kwargs: [{"title": "HC Result"}])
    monkeypatch.setattr(api_v1, "search_forbiddenplanet_multi", lambda q: called.append(q) or [{"title": "FP Result"}])
    resp = client.post("/api/search", json={
        "source": "all",
        "query": "Nightward",
        "hardcover_api_key": "mock-hardcover-token-test-001",
    })
    assert resp.status_code == 200
    results = resp.get_json()
    srcs = {r.get("source") for r in results}
    assert {"forbiddenplanet", "mangadex", "openlibrary", "bedetheque", "hardcover"}.issubset(srcs)


def test_search_new_individual_sources(client, monkeypatch):
    from tagger_app.blueprints import api_v1
    from tagger_app.scheduler.state import scheduler_config

    monkeypatch.setitem(scheduler_config, "hardcover_api_key", "")
    monkeypatch.setattr(api_v1, "search_mangadex_multi", lambda q, **kw: [{"title": "Elowen Vol. 1", "year": kw.get("year")}])
    monkeypatch.setattr(api_v1, "search_openlibrary_multi", lambda q, **kw: [{"title": "Vole"}])
    monkeypatch.setattr(api_v1, "search_bedetheque_multi", lambda q, **kw: [{"title": "Mockérix le Gaulois"}])
    monkeypatch.setattr(api_v1, "search_hardcover_multi", lambda q, **kw: [{"title": "Vela Vol. 1"}])

    r_md = client.post("/api/search", json={"source": "mangadex", "query": "Elowen", "year": "2020"})
    assert r_md.status_code == 200
    assert r_md.get_json()[0]["source"] == "mangadex"

    r_hc_missing = client.post("/api/search", json={"source": "hardcover", "query": "Vela"})
    assert r_hc_missing.status_code == 400
    assert "Hardcover" in r_hc_missing.get_json()["error"]

    r_hc = client.post("/api/search", json={"source": "hardcover", "query": "Vela", "hardcover_api_key": "mock-hc-001"})
    assert r_hc.status_code == 200
    assert r_hc.get_json()[0]["source"] == "hardcover"

    r_ol = client.post("/api/search", json={"source": "openlibrary", "query": "Vole"})
    assert r_ol.status_code == 200
    assert r_ol.get_json()[0]["source"] == "openlibrary"

    r_bd = client.post("/api/search", json={"source": "bedetheque", "query": "Mockérix"})
    assert r_bd.status_code == 200
    assert r_bd.get_json()[0]["source"] == "bedetheque"



