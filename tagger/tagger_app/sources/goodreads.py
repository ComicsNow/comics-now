"""Goodreads metadata source.

Searches through Goodreads' JSON autocomplete endpoint, because the HTML search page
sits behind a JavaScript challenge. Book pages add fuller details when they load, but
they are often challenged too, so autocomplete data alone must make a usable result.
"""
import json
import re
import urllib.parse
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


def search_goodreads_multi(query, limit=3):
    cached = tagger_cache.get_query("goodreads", query)
    if cached is not None:
        return cached

    print(f"[*] Querying Goodreads Search for query: '{query}'")
    url = f"{GOODREADS_URL}/book/auto_complete?format=json&q={urllib.parse.quote(query)}"
    session = requests.Session()

    try:
        domain_limiter.wait_for_domain("goodreads.com")
        response = session.get(url, headers=get_browser_headers(query=query), timeout=20)
        if response.status_code != 200:
            print(f"[-] Goodreads search returned status: {response.status_code}")
            return []
        items = response.json()
    except (requests.RequestException, ValueError) as e:
        print(f"[-] Goodreads search failed: {e}")
        return []

    basics = [_metadata_from_autocomplete(item) for item in items]
    candidates = [meta for meta in basics if meta][:limit]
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
