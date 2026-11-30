"""Hardcover metadata source (GraphQL API v1).

Provides graphic novel, comic trade paperback, and book metadata via Hardcover's
GraphQL API with Bearer token authentication, ISBN-10/13 and release_year filtering,
per-edition cover/page selection, and structured creator/series extraction.
"""
import re
import requests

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

HARDCOVER_GRAPHQL_URL = "https://api.hardcover.app/v1/graphql"

_BOOK_FIELDS = """
      id title subtitle description release_year release_date slug pages cached_tags
      image { url }
      contributions { contribution author { name } }
      book_series { position series { name } }
"""

_EDITION_FIELDS = """
    isbn_13 isbn_10 title pages release_date
    image { url }
    publisher { name }
"""

_ISBN_QUERY = (
    "query SearchHardcoverByIsbn($isbn: String!, $limit: Int!) {"
    " editions(where: {_or: [{isbn_13: {_eq: $isbn}}, {isbn_10: {_eq: $isbn}}]}, limit: $limit) {"
    + _EDITION_FIELDS
    + " book {" + _BOOK_FIELDS + " } } }"
)

_TITLE_QUERY = (
    "query SearchHardcoverByTitle($pattern: String!, $limit: Int!) {"
    " books(where: {title: {_ilike: $pattern}}, limit: $limit, order_by: {users_count: desc}) {"
    + _BOOK_FIELDS
    + " editions(limit: 10) {" + _EDITION_FIELDS + " } } }"
)


def _build_auth_headers(api_key):
    """Build Hardcover GraphQL headers, normalizing raw or 'Bearer ...' tokens."""
    token = str(api_key or "").strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    return {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "ComicsNow/1.0 (Metadata Tagger)",
    }


def _clean_isbn(raw):
    if not raw:
        return None
    cleaned = re.sub(r'[^0-9X]', '', str(raw).upper())
    return cleaned if len(cleaned) in (10, 13) else None


def _select_best_edition(editions, isbn=None, year=None):
    """Select the highest-priority edition matching ISBN, release year, and safe cover art."""
    if not editions or not isinstance(editions, list):
        return None

    target_isbn = _clean_isbn(isbn)
    target_year = str(year).strip() if year is not None else None

    def rank(ed):
        if not isinstance(ed, dict):
            return -1
        score = 0
        ed_isbn13 = _clean_isbn(ed.get("isbn_13"))
        ed_isbn10 = _clean_isbn(ed.get("isbn_10"))
        if target_isbn and target_isbn in (ed_isbn13, ed_isbn10):
            score += 100
        rel_date = str(ed.get("release_date") or "")
        if target_year and rel_date.startswith(target_year):
            score += 40
        img_url = (ed.get("image") or {}).get("url")
        if img_url and is_safe_cover_url(img_url):
            score += 20
        pub_name = (ed.get("publisher") or {}).get("name")
        if pub_name:
            score += 10
        if ed.get("pages"):
            score += 5
        return score

    best = max(editions, key=rank)
    return best if isinstance(best, dict) else None


def _extract_tags(cached_tags):
    """Extract clean genre tags from Hardcover cached_tags payloads."""
    genres = []
    if isinstance(cached_tags, dict):
        items = []
        for val in cached_tags.values():
            if isinstance(val, list):
                items.extend(val)
    elif isinstance(cached_tags, list):
        items = cached_tags
    else:
        return []

    for entry in items:
        if isinstance(entry, dict):
            tag = entry.get("tag") or entry.get("name")
        elif isinstance(entry, str):
            tag = entry
        else:
            tag = None
        if tag and isinstance(tag, str):
            t = tag.strip()
            if t and t.lower() not in ("comic", "comics") and t not in genres:
                genres.append(t)
        if len(genres) >= 8:
            break
    return genres


def _extract_book_metadata(book, edition=None, isbn_hint=None, year_hint=None):
    """Convert a Hardcover GraphQL book + chosen edition into a Comics Now metadata dict."""
    if not isinstance(book, dict):
        return None

    chosen = edition if isinstance(edition, dict) else _select_best_edition(
        book.get("editions") or [], isbn=isbn_hint, year=year_hint
    )
    chosen = chosen or {}

    title = (chosen.get("title") or book.get("title") or "").strip()
    subtitle = (book.get("subtitle") or "").strip()
    full_title = f"{title}: {subtitle}" if (subtitle and subtitle.lower() not in title.lower()) else title
    if not full_title:
        return None

    series_name = ""
    position = None
    for bs in book.get("book_series") or []:
        if not isinstance(bs, dict):
            continue
        ser_obj = bs.get("series") or {}
        if ser_obj.get("name"):
            series_name = str(ser_obj["name"]).strip()
            if bs.get("position") is not None:
                pos_str = str(bs["position"]).strip()
                position = pos_str[:-2] if pos_str.endswith(".0") else pos_str
            break

    writers, pencillers, inkers, colorists, letterers, cover_artists = [], [], [], [], [], []
    for contrib in book.get("contributions") or []:
        if not isinstance(contrib, dict):
            continue
        name = ((contrib.get("author") or {}).get("name") or "").strip()
        if not name:
            continue
        role = str(contrib.get("contribution") or "").lower()
        if "cover" in role:
            cover_artists.append(name)
        elif "color" in role or "colour" in role:
            colorists.append(name)
        elif "letter" in role:
            letterers.append(name)
        elif "ink" in role:
            inkers.append(name)
        elif "art" in role or "illustrat" in role or "pencil" in role:
            pencillers.append(name)
        else:
            writers.append(name)

    writers = clean_author_names(writers)
    pencillers = clean_author_names(pencillers)
    inkers = clean_author_names(inkers)
    colorists = clean_author_names(colorists)
    letterers = clean_author_names(letterers)
    cover_artists = clean_author_names(cover_artists)

    all_authors = []
    for group in (writers, pencillers, inkers, colorists, letterers, cover_artists):
        for person in group:
            if person not in all_authors:
                all_authors.append(person)

    raw_pub = (chosen.get("publisher") or {}).get("name")
    publisher = normalize_publisher(raw_pub) if raw_pub else None

    ed_cover = (chosen.get("image") or {}).get("url")
    bk_cover = (book.get("image") or {}).get("url")
    cover_url = None
    for cand_url in (ed_cover, bk_cover):
        if cand_url and is_safe_cover_url(cand_url):
            cover_url = cand_url
            break

    release_date = chosen.get("release_date") or book.get("release_date")
    release_year = book.get("release_year")
    if release_date and not release_year:
        m_y = re.search(r'\b((?:19|20)\d{2})\b', str(release_date))
        if m_y:
            release_year = m_y.group(1)
    year_str = str(release_year) if release_year else None
    publish_date = str(release_date) if release_date else year_str

    pages_val = chosen.get("pages") or book.get("pages")
    pages_str = str(pages_val) if pages_val else None

    isbn = _clean_isbn(chosen.get("isbn_13")) or _clean_isbn(chosen.get("isbn_10"))
    slug = (book.get("slug") or "").strip()
    source_url = f"https://hardcover.app/books/{slug}" if slug else "https://hardcover.app"

    return {
        "title": full_title,
        "series": series_name or full_title,
        "volume": position,
        "number": position,
        "writer": ", ".join(writers) if writers else "",
        "penciller": ", ".join(pencillers) if pencillers else None,
        "inker": ", ".join(inkers) if inkers else None,
        "colorist": ", ".join(colorists) if colorists else None,
        "letterer": ", ".join(letterers) if letterers else None,
        "cover_artist": ", ".join(cover_artists) if cover_artists else None,
        "authors": all_authors,
        "publisher": publisher,
        "publish_date": publish_date,
        "year": year_str,
        "pages": pages_str,
        "isbn": isbn,
        "description": clean_description(book.get("description") or ""),
        "genres": _extract_tags(book.get("cached_tags")),
        "source": "Hardcover",
        "source_url": source_url,
        "cover_image_url": cover_url,
    }


def _matches_year(book, year_int):
    """Return True if book.release_year or any edition release_date matches year_int."""
    if book.get("release_year") is not None:
        try:
            if int(book["release_year"]) == year_int:
                return True
        except (TypeError, ValueError):
            pass
    year_prefix = str(year_int)
    if str(book.get("release_date") or "").startswith(year_prefix):
        return True
    for ed in book.get("editions") or []:
        if isinstance(ed, dict) and str(ed.get("release_date") or "").startswith(year_prefix):
            return True
    return False


def search_hardcover_multi(query, api_key=None, limit=10, year=None, isbn=None):
    """Query Hardcover GraphQL API by ISBN or title (+ optional release year)."""
    if not api_key or not str(api_key).strip():
        return []

    clean_isbn = _clean_isbn(isbn)
    clean_q = str(query or "").strip()
    if not clean_isbn and not clean_q:
        return []

    year_int = None
    if year is not None and str(year).strip().isdigit():
        year_int = int(str(year).strip())

    cache_key = f"{clean_isbn or clean_q.lower()}_{limit}_{year_int or ''}"
    cached = tagger_cache.get_query("hardcover", cache_key)
    if cached is not None:
        return cached

    print(f"[*] Querying Hardcover GraphQL API for: '{clean_isbn or clean_q}'")
    domain_limiter.wait_for_domain("api.hardcover.app")

    capped_limit = min(max(1, int(limit)), 20)
    if clean_isbn:
        payload = {
            "query": _ISBN_QUERY,
            "variables": {"isbn": clean_isbn, "limit": capped_limit},
        }
    else:
        fetch_limit = min(capped_limit * 2, 25) if year_int is not None else capped_limit
        payload = {
            "query": _TITLE_QUERY,
            "variables": {"pattern": f"%{clean_q}%", "limit": fetch_limit},
        }

    candidates = []
    try:
        resp = requests.post(
            HARDCOVER_GRAPHQL_URL,
            json=payload,
            headers=_build_auth_headers(api_key),
            timeout=15,
        )
        if resp.status_code != 200:
            print(f"[-] Hardcover API returned status: {resp.status_code}")
            return []

        body = resp.json()
        data = body.get("data") or {}

        if clean_isbn:
            for ed in data.get("editions") or []:
                book = (ed or {}).get("book")
                meta = _extract_book_metadata(book, edition=ed, isbn_hint=clean_isbn, year_hint=year_int)
                if meta:
                    candidates.append(meta)
        else:
            books = data.get("books") or []
            if year_int is not None:
                books = [b for b in books if isinstance(b, dict) and _matches_year(b, year_int)]
            for book in books[:capped_limit]:
                meta = _extract_book_metadata(book, isbn_hint=clean_isbn, year_hint=year_int)
                if meta:
                    candidates.append(meta)
    except Exception as e:
        print(f"[-] Hardcover search failed: {e}")
        return []

    tagger_cache.set_query("hardcover", cache_key, candidates)
    return candidates


def resolve_hardcover(filename, api_key=None, cover_path=None, on_progress=None, existing_meta=None):
    """Resolve metadata for a comic/graphic novel via Hardcover GraphQL API."""
    if not api_key or not str(api_key).strip():
        if on_progress:
            on_progress("Skipped (No Hardcover API token)")
        return []

    if on_progress:
        on_progress("Searching Hardcover...")

    hints = extract_query_hints(filename, existing_meta)
    query = hints.get("query")
    isbn = hints.get("isbn")
    year = hints.get("year")
    if not query and not isbn:
        return []

    try:
        res = []
        if isbn:
            res = search_hardcover_multi(query, api_key=api_key, limit=5, year=year, isbn=isbn)
        if not res and query:
            res = search_hardcover_multi(query, api_key=api_key, limit=5, year=year)
            if not res and year is not None:
                res = search_hardcover_multi(query, api_key=api_key, limit=5, year=None)
    except Exception as e:
        print(f"[-] Hardcover resolve failed: {e}")
        return []

    return [
        score_candidate(filename, item, cover_path=cover_path, default_source="Hardcover")
        for item in res
    ]
