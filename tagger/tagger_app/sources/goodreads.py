"""Goodreads metadata source.

Searches through Goodreads' JSON autocomplete endpoint, because the HTML search page
sits behind a JavaScript challenge. Book pages add fuller details when they load, but
they are often challenged too, so autocomplete data alone must make a usable result.
"""
import json
import re
import urllib.parse
from datetime import datetime, timezone
from bs4 import BeautifulSoup
import requests

from tagger_app.config import get_browser_headers
from tagger_app.core.metadata import (
    clean_author_names,
    clean_description,
    normalize_publisher,
    score_candidate,
)
from tagger_app.core.query import clean_search_query
from tagger_app.core.cache import tagger_cache
from tagger_app.core.limiter import domain_limiter

GOODREADS_URL = "https://www.goodreads.com"


def _page_state_details(soup, goodreads_url):
    """Details that are in the page's own data but not in its JSON-LD: description, publisher, date, roles."""
    tag = soup.find('script', id='__NEXT_DATA__')
    try:
        state = json.loads(tag.string)["props"]["pageProps"]["apolloState"]
    except (AttributeError, KeyError, TypeError, ValueError):
        return {}
    book_id = re.search(r"/show/(\d+)", goodreads_url)
    book = next((v for k, v in state.items() if k.startswith("Book:") and isinstance(v, dict)
                 and book_id and str(v.get("legacyId")) == book_id.group(1) and v.get("title")), None)
    if not book:
        return {}

    details = book.get("details") or {}
    writers, artists = [], []
    for edge in [book.get("primaryContributorEdge"), *(book.get("secondaryContributorEdges") or [])]:
        person = state.get(((edge or {}).get("node") or {}).get("__ref")) or {}
        role = str((edge or {}).get("role") or "").lower()
        if person.get("name") and ("writer" in role or "author" in role):
            writers.append(person["name"])
        elif person.get("name") and any(r in role for r in ("illustrator", "artist", "penciller")):
            artists.append(person["name"])
    published = details.get("publicationTime")
    return {
        "description": book.get('description({"stripped":true})') or book.get("description"),
        "publisher": details.get("publisher"),
        "publish_date": datetime.fromtimestamp(published / 1000, timezone.utc).strftime("%Y-%m-%d") if published else None,
        "pages": str(details["numPages"]) if details.get("numPages") else None,
        "writer": ", ".join(writers) or None,
        "penciller": ", ".join(artists) or None,
    }


def parse_goodreads_ld_json(goodreads_url, session=None, query=None):
    """
    Fetches a Goodreads page and parses the schema.org JSON-LD to extract structured book data.
    """
    cached = tagger_cache.get_entity("goodreads_page", goodreads_url)
    if cached is not None:
        return cached

    print(f"[*] Fetching Goodreads page: {goodreads_url}")
    domain_limiter.wait_for_domain("goodreads.com")

    headers = get_browser_headers(query=query, referer="https://www.google.com/")
    response = (session or requests.Session()).get(goodreads_url, headers=headers, timeout=20)

    if response.status_code == 202:
        print("[-] Goodreads page returned AWS WAF Challenge (status 202). Cannot bypass without JS rendering.")
        return None
    elif response.status_code != 200:
        print(f"[-] Failed to load Goodreads page: status code {response.status_code}")
        return None

    soup = BeautifulSoup(response.content, 'html.parser')
    script_tag = soup.find('script', type='application/ld+json')

    if not script_tag:
        print("[-] Could not locate structured JSON-LD data on Goodreads page.")
        return None

    try:
        data = json.loads(script_tag.string)
    except Exception as e:
        print(f"[-] Error decoding JSON-LD: {e}")
        return None

    cover_image = data.get("image")
    if isinstance(cover_image, dict):
        cover_image = cover_image.get("url")
    elif isinstance(cover_image, list) and cover_image:
        cover_image = cover_image[0]

    publisher = data.get("publisher", {}).get("name") if isinstance(data.get("publisher"), dict) else data.get("publisher")
    if publisher:
        publisher = normalize_publisher(publisher)

    metadata = {
        "title": data.get("name"),
        "authors": clean_author_names([author.get("name") for author in data.get("author", []) if "name" in author]),
        "isbn": data.get("isbn"),
        "publisher": publisher,
        "publish_date": data.get("datePublished"),
        "description": data.get("description"),
        "genres": data.get("genre", []),
        "source_url": goodreads_url,
        "cover_image_url": cover_image,
        "pages": str(data.get("numberOfPages") or data.get("pageCount")) if (data.get("numberOfPages") or data.get("pageCount")) else None
    }

    for field, value in _page_state_details(soup, goodreads_url).items():
        if value and not metadata.get(field):
            metadata[field] = normalize_publisher(value) if field == "publisher" else value

    if metadata["description"]:
        desc_soup = BeautifulSoup(metadata["description"], 'html.parser')
        metadata["description"] = clean_description(desc_soup.get_text())
    else:
        metadata["description"] = ""

    tagger_cache.set_entity("goodreads_page", goodreads_url, metadata)
    print(f"[+] Successfully extracted metadata for: '{metadata['title']}' by {', '.join(metadata['authors'])}")
    return metadata


def _metadata_from_autocomplete(item):
    """Build basic metadata from one autocomplete result, or None if it is unusable."""
    if not isinstance(item, dict) or not item.get("title") or not item.get("bookUrl"):
        return None

    author = (item.get("author") or {}).get("name")
    description = item.get("description") or {}
    # Cut-off descriptions are dropped so they never end up in a comic's tags.
    html = "" if description.get("truncated") else (description.get("html") or "")
    # Thumbnails carry a size suffix such as "._SX50_"; without it the image is full size.
    cover = re.sub(r"\._[A-Z0-9_,]+_(?=\.\w+$)", "", item.get("imageUrl") or "")
    pages = item.get("numPages")

    return {
        "title": item["title"],
        "authors": clean_author_names([author]) if author else [],
        "isbn": None,
        "publisher": None,
        "publish_date": None,
        "description": clean_description(BeautifulSoup(html, "html.parser").get_text()) if html else "",
        "genres": [],
        "source_url": urllib.parse.urljoin(GOODREADS_URL, item["bookUrl"].split("?")[0]),
        "cover_image_url": cover or None,
        "pages": str(pages) if pages else None,
    }


def _fetch_book_page(url, session):
    try:
        return parse_goodreads_ld_json(url, session=session)
    except Exception as e:
        print(f"[-] Failed to fetch Goodreads detail {url}: {e}")
        return None


_STUDY_GUIDE = re.compile(
    r"^(?:quicklet on|study guide|conversation starters|workbook for)\b"
    r"|\b(?:summary|analysis|study guide)\s*(?:of|and|&|:)"
    r"|\((?:book summary|supersummary|litcharts)[^)]*\)", re.I)


def _is_study_guide(meta):
    return bool(_STUDY_GUIDE.search(meta["title"]))


def _title_without_author(query, guides):
    """Guides are named "... Title by Author". If the query ends with that author, return the rest of it."""
    for guide in guides:
        author = re.search(r"\bby\s+([^(,:]+)", guide["title"], re.I)
        name = author.group(1).strip() if author else ""
        if name and query.lower().endswith(" " + name.lower()):
            return re.sub(r"\s+by$", "", query[:-len(name)].strip(), flags=re.I)
    return None


def _autocomplete(query, session):
    """Usable results from the search box's JSON list, or None if the request failed."""
    url = f"{GOODREADS_URL}/book/auto_complete?format=json&q={urllib.parse.quote(query)}"
    try:
        domain_limiter.wait_for_domain("goodreads.com")
        response = session.get(url, headers=get_browser_headers(query=query), timeout=20)
        if response.status_code != 200:
            print(f"[-] Goodreads search returned status: {response.status_code}")
            return None
        return [meta for meta in map(_metadata_from_autocomplete, response.json()) if meta]
    except (requests.RequestException, ValueError) as e:
        print(f"[-] Goodreads search failed: {e}")
        return None


def search_goodreads_multi(query, limit=3):
    cached = tagger_cache.get_query("goodreads", query)
    if cached is not None:
        return cached

    print(f"[*] Querying Goodreads Search for query: '{query}'")
    session = requests.Session()
    found = _autocomplete(query, session)
    if found is None:
        return []

    if found and all(map(_is_study_guide, found)):
        title = _title_without_author(query, found)
        if title:
            print(f"[*] Goodreads found only study guides; searching for the title alone: '{title}'")
            found = (_autocomplete(title, session) or []) + found

    candidates = sorted(found, key=_is_study_guide)[:limit]  # guides last, otherwise in the site's order
    print(f"[*] Goodreads found {len(candidates)} books.")

    for index, basic in enumerate(candidates):
        details = _fetch_book_page(basic["source_url"], session)
        if not details or not details.get("title"):
            print("[*] Goodreads book pages unavailable; using search result details.")
            break
        candidates[index] = details

    tagger_cache.set_query("goodreads", query, candidates)
    return candidates


def resolve_goodreads(filename, cover_path=None, on_progress=None, existing_meta=None):
    if on_progress:
        on_progress("Searching Goodreads...")
    query = clean_search_query(filename)

    try:
        res = search_goodreads_multi(query)
    except Exception as e:
        print(f"[-] Goodreads resolve failed: {e}")
        return []

    candidates = []
    for r in res:
        candidates.append(score_candidate(filename, r, cover_path=cover_path, default_source="Goodreads"))
    return candidates
