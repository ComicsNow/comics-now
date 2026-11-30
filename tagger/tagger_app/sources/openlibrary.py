"""Open Library metadata source (REST Search & Works API).

Provides public book, graphic novel, and collected comic metadata via openlibrary.org
with explicit field projection, ISBN/year/author filtering, covers.openlibrary.org
resolution, and cached /works/*.json synopsis hydration (no API key required).
"""
import re
import requests

from tagger_app.config import HEADERS as BASE_HEADERS
from tagger_app.core.cache import tagger_cache
from tagger_app.core.covers import is_safe_cover_url
from tagger_app.core.limiter import domain_limiter
from tagger_app.core.metadata import (
    clean_author_names,
    clean_description,
    normalize_publisher,
    score_candidate,
)
from tagger_app.core.query import extract_query_hints

OPENLIBRARY_SEARCH_URL = "https://openlibrary.org/search.json"
OPENLIBRARY_BASE_URL = "https://openlibrary.org"
OPENLIBRARY_FIELDS = (
    "key,title,subtitle,author_name,first_publish_year,publish_year,"
    "publish_date,isbn,cover_i,publisher,number_of_pages_median,subject"
)
HEADERS = {
    **BASE_HEADERS,
    "User-Agent": "ComicsNow/1.0 (Metadata Tagger)",
    "Accept": "application/json",
}


def _clean_isbn(raw):
    if not raw:
        return None
    cleaned = re.sub(r'[^0-9X]', '', str(raw).upper())
    return cleaned if len(cleaned) in (10, 13) else None


def _pick_best_isbn(isbn_list):
    """Prefer a 13-digit ISBN (978/979), falling back to a 10-digit ISBN."""
    if not isbn_list or not isinstance(isbn_list, list):
        return None
    fallback_10 = None
    for entry in isbn_list:
        cleaned = _clean_isbn(entry)
        if not cleaned:
            continue
        if len(cleaned) == 13:
            return cleaned
        if len(cleaned) == 10 and not fallback_10:
            fallback_10 = cleaned
    return fallback_10


def _build_cover_url(doc, best_isbn):
    """Resolve Open Library cover art URL via cover_i or ISBN fallback."""
    cover_i = doc.get("cover_i")
    url = None
    if cover_i:
        url = f"https://covers.openlibrary.org/b/id/{cover_i}-L.jpg"
    elif best_isbn:
        url = f"https://covers.openlibrary.org/b/isbn/{best_isbn}-L.jpg?default=false"
    if url and is_safe_cover_url(url):
        return url
    return None


def _fetch_work_description(work_key):
    """Fetch and cache the synopsis from an Open Library /works/{id}.json document."""
    if not work_key or not str(work_key).startswith("/works/"):
        return ""

    cached = tagger_cache.get_entity("openlibrary_work", work_key)
    if cached is not None:
        return cached

    domain_limiter.wait_for_domain("openlibrary.org")
    desc = ""
    try:
        resp = requests.get(
            f"{OPENLIBRARY_BASE_URL}{work_key}.json",
            headers=HEADERS,
            timeout=15,
        )
        if resp.status_code == 200:
            data = resp.json()
            raw_desc = data.get("description")
            if isinstance(raw_desc, dict):
                raw_desc = raw_desc.get("value")
            if isinstance(raw_desc, str):
                desc = clean_description(raw_desc)
    except Exception as e:
        print(f"[-] Open Library work hydration failed for {work_key}: {e}")
        return ""

    tagger_cache.set_entity("openlibrary_work", work_key, desc)
    return desc


def _doc_matches_year(doc, year_int):
    """Check whether first_publish_year or publish_year list contains year_int."""
    if doc.get("first_publish_year") == year_int:
        return True
    pub_years = doc.get("publish_year")
    if isinstance(pub_years, list) and year_int in pub_years:
        return True
    return False


def _extract_doc_metadata(doc, hydrate_description=False):
    """Convert an Open Library search.json doc into a Comics Now metadata dict."""
    if not isinstance(doc, dict):
        return None

    title = (doc.get("title") or "").strip()
    if not title:
        return None
    subtitle = (doc.get("subtitle") or "").strip()
    full_title = f"{title}: {subtitle}" if (subtitle and subtitle.lower() not in title.lower()) else title

    authors = clean_author_names(doc.get("author_name") or [])
    best_isbn = _pick_best_isbn(doc.get("isbn") or [])
    cover_url = _build_cover_url(doc, best_isbn)

    publishers = doc.get("publisher") or []
    publisher = None
    if isinstance(publishers, list) and publishers:
        publisher = normalize_publisher(publishers[0])
    elif isinstance(publishers, str) and publishers.strip():
        publisher = normalize_publisher(publishers)

    first_year = doc.get("first_publish_year")
    pub_dates = doc.get("publish_date") or []
    publish_date = str(pub_dates[0]) if (isinstance(pub_dates, list) and pub_dates) else (str(first_year) if first_year else None)
    year_str = str(first_year) if first_year else None

    pages_val = doc.get("number_of_pages_median")
    pages_str = str(pages_val) if pages_val else None

    genres = []
    for subj in doc.get("subject") or []:
        if not isinstance(subj, str):
            continue
        s = subj.strip()
        if s and s.lower() not in ("comic", "comics", "graphic novels", "comic books, strips, etc.") and s not in genres:
            genres.append(s)
        if len(genres) >= 8:
            break

    work_key = doc.get("key") or ""
    description = _fetch_work_description(work_key) if hydrate_description and work_key else ""
    source_url = f"{OPENLIBRARY_BASE_URL}{work_key}" if work_key.startswith("/") else OPENLIBRARY_BASE_URL

    return {
        "title": full_title,
        "series": full_title,
        "authors": authors,
        "writer": ", ".join(authors) if authors else "",
        "isbn": best_isbn,
        "publisher": publisher,
        "publish_date": publish_date,
        "year": year_str,
        "pages": pages_str,
        "description": description,
        "genres": genres,
        "source": "Open Library",
        "source_url": source_url,
        "cover_image_url": cover_url,
    }


def search_openlibrary_multi(query, limit=10, year=None, isbn=None, author=None):
    """Search Open Library with explicit field projection and cached work synopses."""
    clean_isbn = _clean_isbn(isbn)
    clean_q = str(query or "").strip()
    clean_author = str(author or "").strip() or None
    if not clean_isbn and not clean_q:
        return []

    year_int = None
    if year is not None and str(year).strip().isdigit():
        year_int = int(str(year).strip())

    cache_key = f"{clean_isbn or clean_q.lower()}_{limit}_{year_int or ''}_{clean_author or ''}"
    cached = tagger_cache.get_query("openlibrary", cache_key)
    if cached is not None:
        return cached

    print(f"[*] Querying Open Library API for: '{clean_isbn or clean_q}'")
    domain_limiter.wait_for_domain("openlibrary.org")

    capped_limit = min(max(1, int(limit)), 25)
    params = {
        "fields": OPENLIBRARY_FIELDS,
        "limit": min(capped_limit * 2, 25) if year_int is not None else capped_limit,
    }
    if clean_isbn:
        params["isbn"] = clean_isbn
    else:
        params["q"] = clean_q
        if clean_author:
            params["author"] = clean_author

    candidates = []
    try:
        resp = requests.get(
            OPENLIBRARY_SEARCH_URL,
            params=params,
            headers=HEADERS,
            timeout=15,
        )
        if resp.status_code != 200:
            print(f"[-] Open Library API returned status: {resp.status_code}")
            return []

        docs = resp.json().get("docs") or []
        if year_int is not None:
            docs = [d for d in docs if isinstance(d, dict) and _doc_matches_year(d, year_int)]

        for idx, doc in enumerate(docs[:capped_limit]):
            meta = _extract_doc_metadata(doc, hydrate_description=(idx < 3))
            if meta:
                candidates.append(meta)
    except Exception as e:
        print(f"[-] Open Library search failed: {e}")
        return []

    tagger_cache.set_query("openlibrary", cache_key, candidates)
    return candidates


def resolve_openlibrary(filename, cover_path=None, on_progress=None, existing_meta=None):
    """Resolve metadata for a comic/graphic novel via Open Library."""
    if on_progress:
        on_progress("Searching Open Library...")

    hints = extract_query_hints(filename, existing_meta)
    query = hints.get("query")
    isbn = hints.get("isbn")
    year = hints.get("year")
    author = hints.get("author")
    if not query and not isbn:
        return []

    try:
        res = []
        if isbn:
            res = search_openlibrary_multi(query, limit=5, year=year, isbn=isbn)
        if not res and query:
            res = search_openlibrary_multi(query, limit=5, year=year, author=author)
            if not res and (year is not None or author):
                res = search_openlibrary_multi(query, limit=5, year=None, author=None)
    except Exception as e:
        print(f"[-] Open Library resolve failed: {e}")
        return []

    return [
        score_candidate(filename, item, cover_path=cover_path, default_source="Open Library")
        for item in res
    ]
