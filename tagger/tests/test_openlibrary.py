"""Offline unit tests for the Open Library metadata source."""
from unittest.mock import MagicMock

import pytest

from tagger_app.core.cache import tagger_cache
from tagger_app.core.limiter import domain_limiter
from tagger_app.sources import openlibrary


@pytest.fixture(autouse=True)
def _reset_state(monkeypatch):
    tagger_cache.clear()
    monkeypatch.setattr(domain_limiter, "wait_for_domain", lambda *a, **k: None)


def _mock_response(payload, status=200):
    resp = MagicMock()
    resp.status_code = status
    resp.json.return_value = payload
    return resp


def test_search_openlibrary_fields_cover_i_and_work_hydration(monkeypatch):
    calls = []

    def fake_get(url, params=None, headers=None, timeout=None):
        assert timeout is not None and timeout > 0
        calls.append((url, params))
        if url.endswith("/search.json"):
            return _mock_response({
                "docs": [
                    {
                        "key": "/works/OL12345W",
                        "title": "Maus",
                        "subtitle": "A Survivor's Tale",
                        "author_name": ["Art Spiegelman"],
                        "first_publish_year": 1986,
                        "publish_year": [1986, 1991],
                        "publish_date": ["1986"],
                        "isbn": ["0394747232", "9780394747231"],
                        "cover_i": 8225261,
                        "publisher": ["Pantheon Books"],
                        "number_of_pages_median": 159,
                        "subject": ["Biography", "Historical", "Comics"],
                    }
                ]
            })
        if url.endswith("/works/OL12345W.json"):
            return _mock_response({
                "description": {"value": "A haunting graphic memoir about surviving the Holocaust and intergenerational memory."}
            })
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr(openlibrary.requests, "get", fake_get)

    results = openlibrary.search_openlibrary_multi("Maus", limit=5, year=1986, author="Art Spiegelman")
    assert len(results) == 1
    item = results[0]
    assert item["title"] == "Maus: A Survivor's Tale"
    assert item["writer"] == "Art Spiegelman"
    assert item["isbn"] == "9780394747231"
    assert item["pages"] == "159"
    assert item["cover_image_url"] == "https://covers.openlibrary.org/b/id/8225261-L.jpg"
    assert "Holocaust" in item["description"]
    assert "Biography" in item["genres"]
    assert "Comics" not in item["genres"]

    search_params = calls[0][1]
    assert search_params["fields"] == openlibrary.OPENLIBRARY_FIELDS
    assert search_params["q"] == "Maus"
    assert search_params["author"] == "Art Spiegelman"


def test_search_openlibrary_isbn_query_and_isbn_cover_fallback(monkeypatch):
    calls = []

    def fake_get(url, params=None, headers=None, timeout=None):
        assert timeout is not None and timeout > 0
        calls.append((url, params))
        if url.endswith("/search.json"):
            return _mock_response({
                "docs": [
                    {
                        "key": "/works/OL99999W",
                        "title": "Persepolis",
                        "author_name": ["Marjane Satrapi"],
                        "first_publish_year": 2003,
                        "isbn": ["9780375714573"],
                        "publisher": ["Pantheon"],
                    }
                ]
            })
        return _mock_response({"description": "Coming of age story set during the Islamic Revolution in Iran."})

    monkeypatch.setattr(openlibrary.requests, "get", fake_get)

    results = openlibrary.search_openlibrary_multi("", isbn="978-0-375-71457-3")
    assert len(results) == 1
    assert calls[0][1]["isbn"] == "9780375714573"
    assert results[0]["cover_image_url"] == "https://covers.openlibrary.org/b/isbn/9780375714573-L.jpg?default=false"


def test_openlibrary_work_description_uses_cache(monkeypatch):
    fetch_count = {"n": 0}

    def fake_get(url, headers=None, timeout=None):
        fetch_count["n"] += 1
        return _mock_response({"description": "A thrilling graphic novel adventure across distant galaxies."})

    monkeypatch.setattr(openlibrary.requests, "get", fake_get)

    d1 = openlibrary._fetch_work_description("/works/OL777W")
    d2 = openlibrary._fetch_work_description("/works/OL777W")
    assert d1 == d2
    assert "thrilling graphic novel" in d1
    assert fetch_count["n"] == 1
