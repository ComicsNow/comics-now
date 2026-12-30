"""Offline unit tests for the Hardcover GraphQL metadata source."""
from unittest.mock import MagicMock

import pytest

from tagger_app.core.cache import tagger_cache
from tagger_app.core.limiter import domain_limiter
from tagger_app.sources import hardcover


@pytest.fixture(autouse=True)
def _reset_state(monkeypatch):
    tagger_cache.clear()
    monkeypatch.setattr(domain_limiter, "wait_for_domain", lambda *a, **k: None)


def _mock_response(payload, status=200):
    resp = MagicMock()
    resp.status_code = status
    resp.json.return_value = payload
    return resp


def test_build_auth_headers_normalizes_bearer():
    h1 = hardcover._build_auth_headers("mock-hardcover-token-test-001")
    h2 = hardcover._build_auth_headers("Bearer mock-hardcover-token-test-001")
    assert h1["Authorization"] == "Bearer mock-hardcover-token-test-001"
    assert h2["Authorization"] == "Bearer mock-hardcover-token-test-001"


def test_resolve_hardcover_noops_without_api_key():
    msgs = []
    res = hardcover.resolve_hardcover("Vela Vol. 1.cbz", api_key="", on_progress=msgs.append)
    assert res == []
    assert any("Skipped" in m for m in msgs)


def test_search_hardcover_by_isbn_and_edition_extraction(monkeypatch):
    captured = {}

    def fake_post(url, json=None, headers=None, timeout=None):
        assert timeout is not None and timeout > 0
        captured["url"] = url
        captured["json"] = json
        captured["headers"] = headers
        return _mock_response({
            "data": {
                "editions": [
                    {
                        "isbn_13": "9781607066019",
                        "isbn_10": "1607066017",
                        "title": "Vela, Volume 1",
                        "pages": 160,
                        "release_date": "2012-10-10",
                        "image": {"url": "https://assets.hardcover.app/editions/vela-v1.jpg"},
                        "publisher": {"name": "Image Comics"},
                        "book": {
                            "id": 101,
                            "title": "Vela, Volume 1",
                            "description": "Two soldiers from opposite sides of a galactic war risk everything for their newborn daughter.",
                            "release_year": 2012,
                            "slug": "vela-volume-1",
                            "pages": 160,
                            "cached_tags": {"Genre": [{"tag": "Sci-Fi"}, {"tag": "Fantasy"}]},
                            "image": {"url": "https://assets.hardcover.app/books/vela-v1.jpg"},
                            "contributions": [
                                {"contribution": "Writer", "author": {"name": "Bryn K. Vance"}},
                                {"contribution": "Illustrator", "author": {"name": "Freya Stokes"}},
                            ],
                            "book_series": [
                                {"position": 1.0, "series": {"name": "Vela"}},
                            ],
                        },
                    }
                ]
            }
        })

    monkeypatch.setattr(hardcover.requests, "post", fake_post)

    res = hardcover.search_hardcover_multi(
        "Vela",
        api_key="mock-hardcover-token-test-001",
        isbn="978-1-60706-601-9",
    )
    assert len(res) == 1
    item = res[0]
    assert captured["headers"]["Authorization"] == "Bearer mock-hardcover-token-test-001"
    assert "editions(" in captured["json"]["query"]
    assert captured["json"]["variables"]["isbn"] == "9781607066019"
    assert item["series"] == "Vela"
    assert item["volume"] == "1"
    assert item["writer"] == "Bryn K. Vance"
    assert item["penciller"] == "Freya Stokes"
    assert item["publisher"] == "Image"
    assert item["pages"] == "160"
    assert item["isbn"] == "9781607066019"
    assert item["cover_image_url"] == "https://assets.hardcover.app/editions/vela-v1.jpg"
    assert item["source_url"] == "https://hardcover.app/books/vela-volume-1"


def test_search_hardcover_title_and_year_filter_selects_matching_edition(monkeypatch):
    def fake_post(url, json=None, headers=None, timeout=None):
        assert timeout is not None and timeout > 0
        return _mock_response({
            "data": {
                "books": [
                    {
                        "id": 1,
                        "title": "Clockkeepers",
                        "release_year": 1987,
                        "slug": "clockkeepers",
                        "image": {"url": "http://127.0.0.1/unsafe.jpg"},
                        "contributions": [{"contribution": "Author", "author": {"name": "Aldo Marsh"}}],
                        "book_series": [],
                        "editions": [
                            {
                                "isbn_13": "9780930289232",
                                "pages": 416,
                                "release_date": "1987-09-01",
                                "image": {"url": "https://assets.hardcover.app/editions/clockkeepers-1987.jpg"},
                                "publisher": {"name": "DC Comics"},
                            },
                            {
                                "isbn_13": "9781779501127",
                                "pages": 448,
                                "release_date": "2019-05-01",
                                "image": {"url": "https://assets.hardcover.app/editions/clockkeepers-2019.jpg"},
                                "publisher": {"name": "DC Comics"},
                            },
                        ],
                    },
                    {
                        "id": 2,
                        "title": "Clockkeepers Companion",
                        "release_year": 2015,
                        "slug": "clockkeepers-companion",
                        "contributions": [],
                        "book_series": [],
                        "editions": [],
                    },
                ]
            }
        })

    monkeypatch.setattr(hardcover.requests, "post", fake_post)

    res = hardcover.search_hardcover_multi(
        "Clockkeepers",
        api_key="mock-hardcover-token-test-001",
        year=2019,
    )
    assert len(res) == 1
    assert res[0]["pages"] == "448"
    assert res[0]["cover_image_url"] == "https://assets.hardcover.app/editions/clockkeepers-2019.jpg"


def test_select_best_edition_rejects_unsafe_cover():
    book = {
        "title": "Unsafe Cover Book",
        "image": {"url": "http://169.254.169.254/latest/meta-data/"},
        "editions": [{"image": {"url": "http://localhost/cover.jpg"}}],
        "contributions": [],
        "book_series": [],
    }
    meta = hardcover._extract_book_metadata(book)
    assert meta["cover_image_url"] is None
