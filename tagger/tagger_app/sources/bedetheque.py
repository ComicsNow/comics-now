"""Bédéthèque (BDGest) metadata source for Franco-Belgian / European comics.

Searches bedetheque.com/search/albums using cloudscraper + polite 2.0s rate limiting,
with DuckDuckGo fallback on Cloudflare 403/503 challenges, and delegates HTML parsing
and French-to-English normalization to bedetheque_parser.py.
"""
import re
from bs4 import BeautifulSoup

from tagger_app.config import get_browser_headers
from tagger_app.core.cache import tagger_cache
from tagger_app.core.limiter import domain_limiter
from tagger_app.core.metadata import score_candidate
from tagger_app.core.query import extract_query_hints
from tagger_app.sources.bedetheque_parser import (
    BEDETHEQUE_BASE_URL,
    parse_bedetheque_album_soup,
    parse_bedetheque_search_results,
)

BEDETHEQUE_SEARCH_URL = f"{BEDETHEQUE_BASE_URL}/search/albums"


def _create_scraper():
    import cloudscraper
    return cloudscraper.create_scraper()


def _discover_via_ddg(query, limit=5):
    """Fallback album URL discovery via DuckDuckGo when Cloudflare blocks direct search."""
    urls = []
    try:
        from ddgs import DDGS
        domain_limiter.wait_for_domain("duckduckgo.com")
        search_q = f"site:bedetheque.com/BD- {query}"
        for result in DDGS(timeout=5).text(search_q, max_results=max(limit * 2, 6)):
            href = (result or {}).get("href", "")
            if "bedetheque.com" in href.lower() and re.search(r'(?:/BD-|/album-).*\.html', href, re.I):
                clean_url = href.split("#")[0]
                if clean_url not in urls:
                    urls.append(clean_url)
    except Exception as e:
        print(f"[-] Bédéthèque DDG fallback failed: {e}")
    return urls


def _fetch_album_urls(scraper, query, limit=5, year=None, isbn=None):
    """Search bedetheque.com/search/albums, falling back to DDG on 403/503 or error."""
    params = {}
    if isbn:
        params["RechISBN"] = isbn
    else:
        params["RechSerie"] = query
        params["RechTexte"] = query
    if year is not None:
        params["RechDLDeb"] = f"01/{year}"
        params["RechDLFin"] = f"12/{year}"

    headers = get_browser_headers(query=query)
    domain_limiter.wait_for_domain("bedetheque.com")

    try:
        resp = scraper.get(BEDETHEQUE_SEARCH_URL, params=params, headers=headers, timeout=8)
        if resp.status_code in (403, 503):
            print(f"[-] Bédéthèque search returned HTTP {resp.status_code}; using DDG fallback")
            return _discover_via_ddg(isbn or query, limit=limit)
        if resp.status_code == 200:
            urls = parse_bedetheque_search_results(resp.text, base_url=BEDETHEQUE_BASE_URL)
            if urls:
                return urls
            return _discover_via_ddg(isbn or query, limit=limit)
    except Exception as e:
        print(f"[-] Bédéthèque direct search failed ({e}); using DDG fallback")
        return _discover_via_ddg(isbn or query, limit=limit)

    return []


def _matches_filters(meta, year=None, volume=None):
    """Check optional post-parse year and volume/tome filters."""
    if year is not None:
        cand_year = str(meta.get("year") or "").strip()
        if cand_year and cand_year != str(year):
            return False
    if volume is not None:
        cand_vol = str(meta.get("number") or meta.get("volume") or "").strip().lstrip("0")
        target_vol = str(volume).strip().lstrip("0")
        if cand_vol and target_vol and cand_vol != target_vol:
            return False
    return True


def search_bedetheque_multi(query, limit=5, year=None, volume=None, isbn=None):
    """Search Bédéthèque for Franco-Belgian comic albums and return parsed metadata dicts."""
    clean_q = str(query or "").strip()
    clean_isbn = re.sub(r'[^0-9X]', '', str(isbn or "").upper())
    if len(clean_isbn) not in (10, 13):
        clean_isbn = None

    if not clean_q and not clean_isbn:
        return []

    year_int = int(str(year).strip()) if (year is not None and str(year).strip().isdigit()) else None
    vol_str = str(volume).strip() if (volume is not None and str(volume).strip()) else None

    cache_key = f"{clean_isbn or clean_q.lower()}_{limit}_{year_int or ''}_{vol_str or ''}"
    cached = tagger_cache.get_query("bedetheque", cache_key)
    if cached is not None:
        return cached

    print(f"[*] Querying Bédéthèque for: '{clean_isbn or clean_q}'")
    results = []
    try:
        scraper = _create_scraper()
        album_urls = _fetch_album_urls(
            scraper,
            clean_q,
            limit=limit,
            year=year_int,
            isbn=clean_isbn,
        )

        headers = get_browser_headers(query=clean_q, referer=f"{BEDETHEQUE_BASE_URL}/")
        for album_url in album_urls[: max(int(limit) * 2, 6)]:
            if len(results) >= int(limit):
                break

            meta = tagger_cache.get_entity("bedetheque_album", album_url)
            if meta is None:
                try:
                    domain_limiter.wait_for_domain("bedetheque.com")
                    resp = scraper.get(album_url, headers=headers, timeout=8)
                    if resp.status_code in (403, 503):
                        print(f"[-] Bédéthèque album fetch blocked (HTTP {resp.status_code}); failing fast")
                        break
                    if resp.status_code != 200:
                        continue
                    soup = BeautifulSoup(resp.text, "html.parser")
                    meta = parse_bedetheque_album_soup(soup, album_url)
                    if meta:
                        tagger_cache.set_entity("bedetheque_album", album_url, meta)
                except Exception as e:
                    print(f"[-] Bédéthèque album fetch failed for {album_url}: {e}")
                    break

            if meta and _matches_filters(meta, year=year_int, volume=vol_str):
                results.append(meta)
    except Exception as e:
        print(f"[-] Bédéthèque search failed: {e}")
        return []

    tagger_cache.set_query("bedetheque", cache_key, results)
    return results


def resolve_bedetheque(filename, cover_path=None, on_progress=None, existing_meta=None):
    """Resolve metadata for a Franco-Belgian comic album via Bédéthèque."""
    if on_progress:
        on_progress("Searching Bédéthèque (BDGest)...")

    hints = extract_query_hints(filename, existing_meta)
    query = hints.get("query")
    isbn = hints.get("isbn")
    year = hints.get("year")
    volume = hints.get("volume") or hints.get("number")
    if not query and not isbn:
        return []

    try:
        res = search_bedetheque_multi(query, limit=5, year=year, volume=volume, isbn=isbn)
        if not res and (year is not None or volume is not None):
            res = search_bedetheque_multi(query, limit=5, year=None, volume=None, isbn=isbn)
    except Exception as e:
        print(f"[-] Bédéthèque resolve failed: {e}")
        return []

    return [
        score_candidate(filename, item, cover_path=cover_path, default_source="Bedetheque")
        for item in res
    ]
