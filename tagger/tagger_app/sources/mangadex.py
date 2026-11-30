"""MangaDex metadata source (REST API v5).

Provides manga series discovery, native year filtering, batched per-volume cover art
resolution via uploads.mangadex.org, English/Romaji/Japanese alt-title extraction,
and structured creator role mapping without requiring an API key.
"""
import requests

from tagger_app.config import HEADERS as BASE_HEADERS
from tagger_app.core.cache import tagger_cache
from tagger_app.core.covers import is_safe_cover_url
from tagger_app.core.limiter import domain_limiter
from tagger_app.core.metadata import (
    clean_author_names,
    clean_description,
    score_candidate,
)
from tagger_app.core.query import extract_query_hints

MANGADEX_API_BASE = "https://api.mangadex.org"
MANGADEX_COVERS_BASE = "https://uploads.mangadex.org/covers"
HEADERS = {
    **BASE_HEADERS,
    "User-Agent": "ComicsNow/1.0 (Metadata Tagger)",
    "Accept": "application/json",
}

_DEMOGRAPHIC_LABELS = {
    "shounen": "Shounen",
    "shoujo": "Shoujo",
    "seinen": "Seinen",
    "josei": "Josei",
}


def _pick_titles(attributes):
    """Extract canonical primary title (preferring English) and deduplicated alt_titles."""
    title_map = attributes.get("title") or {}
    alt_list = attributes.get("altTitles") or []

    en_titles = []
    jaro_titles = []
    ja_titles = []
    other_titles = []

    if isinstance(title_map, dict):
        for lang, val in title_map.items():
            if not val or not isinstance(val, str):
                continue
            cleaned = val.strip()
            if not cleaned:
                continue
            if lang == "en":
                en_titles.append(cleaned)
            elif lang == "ja-ro":
                jaro_titles.append(cleaned)
            elif lang == "ja":
                ja_titles.append(cleaned)
            else:
                other_titles.append(cleaned)

    for entry in alt_list:
        if not isinstance(entry, dict):
            continue
        for lang, val in entry.items():
            if not val or not isinstance(val, str):
                continue
            cleaned = val.strip()
            if not cleaned:
                continue
            if lang == "en":
                en_titles.append(cleaned)
            elif lang == "ja-ro":
                jaro_titles.append(cleaned)
            elif lang == "ja":
                ja_titles.append(cleaned)

    ordered = en_titles + jaro_titles + ja_titles + other_titles
    primary = ordered[0] if ordered else ""

    alt_titles = []
    seen = {primary.lower()} if primary else set()
    for candidate in en_titles + jaro_titles + ja_titles:
        low = candidate.lower()
        if low not in seen:
            seen.add(low)
            alt_titles.append(candidate)

    return primary, alt_titles


def _fetch_volume_covers(manga_ids, volume=None):
    """Batch-query MangaDex /cover for per-volume cover URLs, preferring English locale."""
    if not manga_ids:
        return {}

    params = [
        ("limit", "50"),
        ("order[volume]", "asc"),
    ]
    for mid in manga_ids:
        params.append(("manga[]", str(mid)))
    if volume is not None and str(volume).strip():
        params.append(("volumes[]", str(volume).strip()))

    domain_limiter.wait_for_domain("api.mangadex.org")
    try:
        resp = requests.get(
            f"{MANGADEX_API_BASE}/cover",
            params=params,
            headers=HEADERS,
            timeout=15,
        )
        if resp.status_code != 200:
            return {}
        data = resp.json().get("data") or []
    except Exception as e:
        print(f"[-] MangaDex cover batch lookup failed: {e}")
        return {}

    # Track (priority_rank, url) per manga_id: en=0, ja=1, other=2
    best_by_manga = {}
    for cover in data:
        attrs = cover.get("attributes") or {}
        file_name = attrs.get("fileName")
        if not file_name:
            continue

        manga_id = None
        for rel in cover.get("relationships") or []:
            if rel.get("type") == "manga" and rel.get("id"):
                manga_id = rel["id"]
                break
        if not manga_id:
            continue

        url = f"{MANGADEX_COVERS_BASE}/{manga_id}/{file_name}.512.jpg"
        if not is_safe_cover_url(url):
            continue

        locale = str(attrs.get("locale") or "").lower()
        rank = 0 if locale == "en" else (1 if locale == "ja" else 2)
        prev = best_by_manga.get(manga_id)
        if prev is None or rank < prev[0]:
            best_by_manga[manga_id] = (rank, url)

    return {mid: pair[1] for mid, pair in best_by_manga.items()}


def _extract_manga_metadata(item, volume_covers=None, volume_hint=None):
    """Convert a MangaDex /manga API entry into a Comics Now metadata dict."""
    if not isinstance(item, dict):
        return None

    manga_id = item.get("id")
    attrs = item.get("attributes") or {}
    if not manga_id or not attrs:
        return None

    primary_title, alt_titles = _pick_titles(attrs)
    if not primary_title:
        return None

    writers = []
    pencillers = []
    fallback_cover_file = None

    for rel in item.get("relationships") or []:
        rel_type = rel.get("type")
        rel_attrs = rel.get("attributes") or {}
        if rel_type == "author":
            name = rel_attrs.get("name")
            if name and name not in writers:
                writers.append(name)
        elif rel_type == "artist":
            name = rel_attrs.get("name")
            if name and name not in pencillers:
                pencillers.append(name)
        elif rel_type == "cover_art" and not fallback_cover_file:
            fallback_cover_file = rel_attrs.get("fileName")

    writers = clean_author_names(writers)
    pencillers = clean_author_names(pencillers)
    authors = []
    for name in writers + pencillers:
        if name not in authors:
            authors.append(name)

    cover_url = (volume_covers or {}).get(manga_id)
    if not cover_url and fallback_cover_file:
        candidate_url = f"{MANGADEX_COVERS_BASE}/{manga_id}/{fallback_cover_file}.512.jpg"
        if is_safe_cover_url(candidate_url):
            cover_url = candidate_url
    if cover_url and not is_safe_cover_url(cover_url):
        cover_url = None

    # Genres from tags + publication demographic
    genres = []
    demo = str(attrs.get("publicationDemographic") or "").lower()
    if demo in _DEMOGRAPHIC_LABELS:
        genres.append(_DEMOGRAPHIC_LABELS[demo])
    for tag in attrs.get("tags") or []:
        t_name = ((tag.get("attributes") or {}).get("name") or {}).get("en")
        if t_name and t_name not in genres:
            genres.append(t_name)

    desc_map = attrs.get("description") or {}
    raw_desc = desc_map.get("en") if isinstance(desc_map, dict) else ""
    description = clean_description(raw_desc or "")

    year_val = attrs.get("year")
    year_str = str(year_val) if year_val else None

    vol_str = str(volume_hint).strip() if volume_hint is not None and str(volume_hint).strip() else None
    display_title = f"{primary_title} Vol. {vol_str}" if vol_str else primary_title

    return {
        "series": primary_title,
        "title": display_title,
        "alt_titles": alt_titles,
        "volume": vol_str,
        "number": vol_str,
        "writer": ", ".join(writers) if writers else "",
        "penciller": ", ".join(pencillers) if pencillers else None,
        "authors": authors,
        "year": year_str,
        "publish_date": year_str,
        "description": description,
        "genres": genres,
        "source": "MangaDex",
        "source_url": f"https://mangadex.org/title/{manga_id}",
        "cover_image_url": cover_url,
    }


def search_mangadex_multi(query, limit=10, year=None, volume=None):
    """Search MangaDex v5 for manga series and optional per-volume cover art."""
    if not query or not str(query).strip():
        return []

    clean_q = str(query).strip()
    vol_str = str(volume).strip() if volume is not None and str(volume).strip() else None
    year_int = None
    if year is not None and str(year).strip().isdigit():
        year_int = int(str(year).strip())

    cache_key = f"{clean_q.lower()}_{limit}_{year_int or ''}_{vol_str or ''}"
    cached = tagger_cache.get_query("mangadex", cache_key)
    if cached is not None:
        return cached

    print(f"[*] Querying MangaDex API for: '{clean_q}'")
    domain_limiter.wait_for_domain("api.mangadex.org")

    params = [
        ("title", clean_q),
        ("limit", str(min(max(1, int(limit)), 25))),
        ("includes[]", "author"),
        ("includes[]", "artist"),
        ("includes[]", "cover_art"),
        ("contentRating[]", "safe"),
        ("contentRating[]", "suggestive"),
        ("contentRating[]", "erotica"),
    ]
    if year_int is not None:
        params.append(("year", str(year_int)))

    candidates = []
    try:
        resp = requests.get(
            f"{MANGADEX_API_BASE}/manga",
            params=params,
            headers=HEADERS,
            timeout=15,
        )
        if resp.status_code != 200:
            print(f"[-] MangaDex API returned status: {resp.status_code}")
            return []

        items = resp.json().get("data") or []
        manga_ids = [it.get("id") for it in items if isinstance(it, dict) and it.get("id")]
        volume_covers = _fetch_volume_covers(manga_ids, volume=vol_str) if (vol_str and manga_ids) else {}

        for item in items:
            meta = _extract_manga_metadata(item, volume_covers=volume_covers, volume_hint=vol_str)
            if meta:
                entity_key = f"{item.get('id')}_v{vol_str or '0'}"
                tagger_cache.set_entity("mangadex_manga", entity_key, meta)
                candidates.append(meta)
    except Exception as e:
        print(f"[-] MangaDex search failed: {e}")
        return []

    tagger_cache.set_query("mangadex", cache_key, candidates)
    return candidates


def resolve_mangadex(filename, cover_path=None, on_progress=None, existing_meta=None):
    """Resolve metadata for a comic/manga file via MangaDex."""
    if on_progress:
        on_progress("Searching MangaDex...")

    hints = extract_query_hints(filename, existing_meta)
    query = hints.get("query")
    if not query:
        return []

    year = hints.get("year")
    volume = hints.get("volume") or hints.get("number")

    try:
        res = search_mangadex_multi(query, limit=5, year=year, volume=volume)
        if not res and year is not None:
            res = search_mangadex_multi(query, limit=5, year=None, volume=volume)
    except Exception as e:
        print(f"[-] MangaDex resolve failed: {e}")
        return []

    return [
        score_candidate(filename, item, cover_path=cover_path, default_source="MangaDex")
        for item in res
    ]
