"""Offline unit tests for Bédéthèque / BDGest parser and source adapter."""
from unittest.mock import MagicMock
from bs4 import BeautifulSoup
import pytest

from tagger_app.core.cache import tagger_cache
from tagger_app.core.limiter import domain_limiter
from tagger_app.core.metadata import score_candidate, merge_best_metadata_fields
from tagger_app.sources import bedetheque, bedetheque_parser


SAMPLE_ALBUM_HTML = """
<html>
<head>
  <meta property="og:title" content="Mockérix - Tome 1 - Mockérix le Voyageur" />
  <meta property="og:image" content="/media/Couvertures/mockerix01_og.jpg" />
</head>
<body>
  <div class="bandeau-info">
    <h1><a href="/serie-59-BD-Mockerix.html">Mockérix</a></h1>
    <span class="numa">1</span>
    <span class="titre">1. Mockérix le Voyageur</span>
  </div>
  <a class="zoom-format-icon" href="/media/Couvertures/mockerix01_hd.jpg">Cover</a>
  <ul class="infos">
    <li><label>Scénario :</label><a>Gaspard, Rémi</a></li>
    <li><label>Dessin :</label><a>Uberti, Alain</a></li>
    <li><label>Couleurs :</label><a>&lt;Quadrichromie&gt;</a></li>
    <li><label>Lettrage :</label><a>Dupont, Jean</a></li>
    <li><label>Couverture :</label><a>Uberti, Alain</a></li>
    <li><label>Dépot légal :</label>10/1961</li>
    <li><label>Editeur :</label><a>Dargaud</a></li>
    <li><label>Style :</label>Aventure / Humour / Historique / Franco-Belge</li>
    <li><label>ISBN :</label>978-2-01-210133-3</li>
    <li><label>Planches :</label>44</li>
  </ul>
  <p class="resume">Une aventure palpitante où le jeune héros résiste encore et toujours à l'envahisseur.</p>
</body>
</html>
"""


@pytest.fixture(autouse=True)
def _reset_state():
    tagger_cache.clear()


def test_normalize_bd_creator_flips_and_drops_placeholders():
    assert bedetheque_parser.normalize_bd_creator("Gaspard, Rémi") == "Rémi Gaspard"
    assert bedetheque_parser.normalize_bd_creator("Uberti, Alain") == "Alain Uberti"
    assert bedetheque_parser.normalize_bd_creator("<Indéterminé>") == ""
    assert bedetheque_parser.normalize_bd_creator("<Quadrichromie>") == ""
    assert bedetheque_parser.normalize_bd_creator("<N&B>") == ""
    assert bedetheque_parser.normalize_bd_creator("<Collectif>") == ""


def test_map_french_genres_translates_and_drops_noise():
    mapped = bedetheque_parser.map_french_genres("Science-fiction / Polar / Heroic Fantasy / Franco-Belge / BD")
    assert mapped == ["Sci-Fi", "Crime", "Fantasy"]


def test_parse_bedetheque_album_soup_extracts_all_fields():
    soup = BeautifulSoup(SAMPLE_ALBUM_HTML, "html.parser")
    meta = bedetheque_parser.parse_bedetheque_album_soup(soup, "https://www.bedetheque.com/BD-Mockerix-Tome-1-123.html")

    assert meta["series"] == "Mockérix"
    assert meta["title"] == "Mockérix le Voyageur"
    assert meta["number"] == "1"
    assert meta["volume"] == "1"
    assert meta["writer"] == "Rémi Gaspard"
    assert meta["penciller"] == "Alain Uberti"
    assert meta["colorist"] is None  # <Quadrichromie> dropped
    assert meta["letterer"] == "Jean Dupont"
    assert meta["cover_artist"] == "Alain Uberti"
    assert meta["publisher"] == "Dargaud"
    assert meta["publish_date"] == "1961-10"
    assert meta["year"] == "1961"
    assert meta["isbn"] == "9782012101333"
    assert meta["pages"] == "44"
    assert meta["genres"] == ["Adventure", "Humor", "Historical"]
    assert meta["cover_image_url"] == "https://www.bedetheque.com/media/Couvertures/mockerix01_hd.jpg"
    # French description filtered by English safeguard
    assert meta["description"] == ""


def test_original_bd_publisher_preserved_in_scoring_and_merger():
    raw_glenat = {
        "series": "Remous",
        "title": "À feu et à cendres",
        "number": "1",
        "publisher": "Glénat",
        "source": "Bedetheque",
        "source_url": "https://www.bedetheque.com/BD-Remous-Tome-1-10.html",
    }
    _, bd_score, _ = score_candidate("Remous Tome 1.cbz", raw_glenat, default_source="Bedetheque")
    # Exempt from 0.1x foreign penalty for Bedetheque source
    assert bd_score >= 0.70

    merged = merge_best_metadata_fields([
        {"metadata": raw_glenat, "score": 0.90, "source": "https://www.bedetheque.com/BD-Remous-Tome-1-10.html"}
    ])
    assert merged["publisher"] == "Glénat"


def test_domain_limiter_registers_polite_bedetheque_delay():
    assert domain_limiter._delays.get("bedetheque.com") == 2.0
    assert domain_limiter._delays.get("api.mangadex.org") == 0.4
    assert domain_limiter._delays.get("api.hardcover.app") == 1.0
    assert domain_limiter._delays.get("openlibrary.org") == 1.0


def test_search_bedetheque_falls_back_to_ddg_on_403(monkeypatch):
    monkeypatch.setattr(domain_limiter, "wait_for_domain", lambda *a, **k: None)

    fake_scraper = MagicMock()
    resp_403 = MagicMock(status_code=403, text="Cloudflare challenge")
    resp_album = MagicMock(status_code=200, text=SAMPLE_ALBUM_HTML)

    def fake_get(url, **kwargs):
        assert kwargs.get("timeout") is not None
        if "/search/albums" in url:
            return resp_403
        return resp_album

    fake_scraper.get.side_effect = fake_get
    monkeypatch.setattr(bedetheque, "_create_scraper", lambda: fake_scraper)
    monkeypatch.setattr(
        bedetheque,
        "_discover_via_ddg",
        lambda q, limit=5: ["https://www.bedetheque.com/BD-Mockerix-Tome-1-123.html"],
    )

    results = bedetheque.search_bedetheque_multi("Mockérix", limit=3, year=1961, volume="1")
    assert len(results) == 1
    assert results[0]["series"] == "Mockérix"
    assert results[0]["publisher"] == "Dargaud"


def test_search_bedetheque_fails_fast_on_album_403(monkeypatch):
    """When album pages also return 403/503, stop immediately instead of fetching every URL."""
    monkeypatch.setattr(domain_limiter, "wait_for_domain", lambda *a, **k: None)

    fake_scraper = MagicMock()
    resp_403 = MagicMock(status_code=403, text="Cloudflare challenge")
    fake_scraper.get.return_value = resp_403
    monkeypatch.setattr(bedetheque, "_create_scraper", lambda: fake_scraper)
    monkeypatch.setattr(
        bedetheque,
        "_discover_via_ddg",
        lambda q, limit=5: [
            "https://www.bedetheque.com/BD-1.html",
            "https://www.bedetheque.com/BD-2.html",
            "https://www.bedetheque.com/BD-3.html",
        ],
    )

    results = bedetheque.search_bedetheque_multi("Nightward", limit=3)
    assert results == []
    # 1 call for /search/albums + 1 call for the first album URL before breaking
    assert fake_scraper.get.call_count == 2
