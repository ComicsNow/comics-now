"""Offline unit tests for the MangaDex metadata source (REST API v5)."""
from unittest.mock import MagicMock

import pytest

from tagger_app.core.cache import tagger_cache
from tagger_app.core.limiter import domain_limiter
from tagger_app.sources import mangadex


@pytest.fixture(autouse=True)
def _reset_state(monkeypatch):
    tagger_cache.clear()
    monkeypatch.setattr(domain_limiter, "wait_for_domain", lambda *a, **k: None)


def _mock_response(payload, status=200):
    resp = MagicMock()
    resp.status_code = status
    resp.json.return_value = payload
    return resp


def test_pick_titles_prefers_english_and_keeps_romaji_ja():
    attrs = {
        "title": {"ja-ro": "Sousou no Frieren"},
        "altTitles": [
            {"en": "Frieren: Beyond Journey's End"},
            {"ja": "葬送のフリーレン"},
            {"en": "Frieren: Beyond Journey's End"},
        ],
    }
    primary, alts = mangadex._pick_titles(attrs)
    assert primary == "Frieren: Beyond Journey's End"
    assert "Sousou no Frieren" in alts
    assert "葬送のフリーレン" in alts
    assert primary not in alts


def test_search_mangadex_multi_volume_covers_and_year_param(monkeypatch):
    calls = []

    def fake_get(url, params=None, headers=None, timeout=None):
        assert timeout is not None and timeout > 0
        calls.append((url, params))
        if url.endswith("/manga"):
            return _mock_response({
                "data": [
                    {
                        "id": "manga-uuid-001",
                        "attributes": {
                            "title": {"en": "Frieren: Beyond Journey's End"},
                            "altTitles": [{"ja-ro": "Sousou no Frieren"}],
                            "year": 2020,
                            "publicationDemographic": "shounen",
                            "description": {"en": "An elf mage journeys across the land after defeating the Demon King."},
                            "tags": [
                                {"attributes": {"name": {"en": "Adventure"}}},
                                {"attributes": {"name": {"en": "Fantasy"}}},
                            ],
                        },
                        "relationships": [
                            {"type": "author", "attributes": {"name": "Kanehito Yamada"}},
                            {"type": "artist", "attributes": {"name": "Tsukasa Abe"}},
                            {"type": "cover_art", "attributes": {"fileName": "series_default.jpg"}},
                        ],
                    }
                ]
            })
        if url.endswith("/cover"):
            return _mock_response({
                "data": [
                    {
                        "attributes": {"fileName": "vol3_ja.jpg", "locale": "ja", "volume": "3"},
                        "relationships": [{"type": "manga", "id": "manga-uuid-001"}],
                    },
                    {
                        "attributes": {"fileName": "vol3_en.jpg", "locale": "en", "volume": "3"},
                        "relationships": [{"type": "manga", "id": "manga-uuid-001"}],
                    },
                ]
            })
        raise AssertionError(f"Unexpected URL: {url}")

    monkeypatch.setattr(mangadex.requests, "get", fake_get)

    results = mangadex.search_mangadex_multi("Frieren", limit=5, year=2020, volume="3")
    assert len(results) == 1
    item = results[0]
    assert item["series"] == "Frieren: Beyond Journey's End"
    assert item["writer"] == "Kanehito Yamada"
    assert item["penciller"] == "Tsukasa Abe"
    assert item["year"] == "2020"
    assert item["volume"] == "3"
    assert "Shounen" in item["genres"]
    assert "Fantasy" in item["genres"]
    # English volume cover must win over Japanese cover and default series cover
    assert item["cover_image_url"] == "https://uploads.mangadex.org/covers/manga-uuid-001/vol3_en.jpg.512.jpg"

    manga_params = dict(calls[0][1])
    assert manga_params["year"] == "2020"
    cover_params = calls[1][1]
    assert ("manga[]", "manga-uuid-001") in cover_params
    assert ("volumes[]", "3") in cover_params


def test_resolve_mangadex_scores_romaji_filename_via_alt_titles(monkeypatch):
    monkeypatch.setattr(
        mangadex,
        "search_mangadex_multi",
        lambda q, limit=5, year=None, volume=None: [
            {
                "series": "Frieren: Beyond Journey's End",
                "title": "Frieren: Beyond Journey's End Vol. 1",
                "alt_titles": ["Sousou no Frieren"],
                "volume": "1",
                "number": "1",
                "writer": "Kanehito Yamada",
                "penciller": "Tsukasa Abe",
                "year": "2020",
                "source": "MangaDex",
                "source_url": "https://mangadex.org/title/manga-uuid-001",
                "cover_image_url": "https://uploads.mangadex.org/covers/manga-uuid-001/v1.jpg.512.jpg",
            }
        ],
    )

    cands = mangadex.resolve_mangadex("Sousou no Frieren v01 (2020).cbz")
    assert len(cands) == 1
    norm, score, src = cands[0]
    assert score >= 0.90
    assert norm["series"] == "Frieren: Beyond Journey's End"
    assert src == "https://mangadex.org/title/manga-uuid-001"


def test_extract_manga_metadata_rejects_unsafe_cover_url():
    item = {
        "id": "manga-uuid-unsafe",
        "attributes": {"title": {"en": "Test Manga"}},
        "relationships": [],
    }
    meta = mangadex._extract_manga_metadata(
        item,
        volume_covers={"manga-uuid-unsafe": "http://127.0.0.1:8080/evil.jpg"},
    )
    assert meta["cover_image_url"] is None
