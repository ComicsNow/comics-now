"""Tests for the Goodreads source (autocomplete search plus book-page details)."""
import json

import pytest
import requests

from tagger_app.core.cache import tagger_cache
from tagger_app.core.limiter import domain_limiter
from tagger_app.sources import goodreads


def _item(book_id, **overrides):
    item = {
        "imageUrl": f"https://images.example.com/books/1i/{book_id}._SX50_.jpg",
        "bookId": str(book_id),
        "bookUrl": f"/book/show/{book_id}-mock-comic?from_search=true&rank=1",
        "title": f"Mock Comic, Volume {book_id}",
        "numPages": 160,
        "author": {"name": "Mock Writer"},
        "description": {"html": "A <b>complete</b> synopsis.", "truncated": False},
    }
    item.update(overrides)
    return item


class FakeResponse:
    def __init__(self, status_code=200, payload=None, html=""):
        self.status_code = status_code
        self._payload = payload
        self.content = html.encode()

    def json(self):
        if self._payload is None:
            raise ValueError("not json")
        return self._payload


BOOK_PAGE = '<script type="application/ld+json">' + json.dumps({
    "name": "Full Page Title",
    "author": [{"name": "Mock Writer"}],
    "isbn": "9780000000002",
    "description": "Full page synopsis.",
    "numberOfPages": 200,
}) + "</script>"


@pytest.fixture
def web(monkeypatch):
    """Route requests to canned responses and record the requested URLs."""
    calls = []
    routes = {"search": FakeResponse(payload=[]), "book": FakeResponse(202)}

    def fake_get(self, url, **kwargs):
        calls.append((url, kwargs))
        response = routes["search" if "auto_complete" in url else "book"]
        if isinstance(response, Exception):
            raise response
        return response

    tagger_cache.clear()
    monkeypatch.setattr(domain_limiter, "wait_for_domain", lambda *a, **k: None)
    monkeypatch.setattr(requests.Session, "get", fake_get)
    yield routes, calls
    tagger_cache.clear()


def test_challenged_book_pages_still_return_autocomplete_results(web):
    routes, calls = web
    routes["search"] = FakeResponse(payload=[_item(1), _item(2)])

    results = goodreads.search_goodreads_multi("Mock Comic")

    assert [r["title"] for r in results] == ["Mock Comic, Volume 1", "Mock Comic, Volume 2"]
    first = results[0]
    assert first["authors"] == ["Mock Writer"]
    assert first["pages"] == "160"
    assert first["description"] == "A complete synopsis."
    assert first["source_url"] == "https://www.goodreads.com/book/show/1-mock-comic"
    assert first["cover_image_url"] == "https://images.example.com/books/1i/1.jpg"
    # One challenge is enough: the remaining book pages are not requested.
    assert len([url for url, _ in calls if "/book/show/" in url]) == 1


def test_book_page_details_are_used_when_available(web):
    routes, _ = web
    routes["search"] = FakeResponse(payload=[_item(1)])
    routes["book"] = FakeResponse(html=BOOK_PAGE)

    results = goodreads.search_goodreads_multi("Mock Comic")

    assert results[0]["title"] == "Full Page Title"
    assert results[0]["isbn"] == "9780000000002"


def test_truncated_description_is_dropped(web):
    routes, _ = web
    routes["search"] = FakeResponse(payload=[
        _item(1, description={"html": "Cut off mid \u2026", "truncated": True}),
    ])

    assert goodreads.search_goodreads_multi("Mock Comic")[0]["description"] == ""


def test_missing_optional_fields_and_malformed_items_are_tolerated(web):
    routes, _ = web
    routes["search"] = FakeResponse(payload=[
        "junk", {"title": "No link"},
        _item(3, author=None, description=None, numPages=None, imageUrl=None),
    ])

    results = goodreads.search_goodreads_multi("Mock Comic")

    assert len(results) == 1
    assert results[0]["authors"] == []
    assert results[0]["pages"] is None
    assert results[0]["cover_image_url"] is None


def test_limit_and_query_encoding(web):
    routes, calls = web
    routes["search"] = FakeResponse(payload=[_item(n) for n in range(1, 6)])

    assert len(goodreads.search_goodreads_multi("Mock & Comic", limit=3)) == 3
    assert "q=Mock%20%26%20Comic" in calls[0][0]


@pytest.mark.parametrize("failure", [
    FakeResponse(202), FakeResponse(500), FakeResponse(200), requests.ConnectionError("down"),
])
def test_failed_search_is_not_cached(web, failure):
    routes, _ = web
    routes["search"] = failure
    assert goodreads.search_goodreads_multi("Mock Comic") == []

    routes["search"] = FakeResponse(payload=[_item(1)])
    assert len(goodreads.search_goodreads_multi("Mock Comic")) == 1


def test_resolve_scores_autocomplete_results(web):
    routes, _ = web
    routes["search"] = FakeResponse(payload=[_item(1, title="Mock Comic")])

    candidates = goodreads.resolve_goodreads("mock-comic.cbz")

    assert len(candidates) == 1
    metadata, _score, url = candidates[0]
    assert metadata["title"] == "Mock Comic"
    assert url == "https://www.goodreads.com/book/show/1-mock-comic"
