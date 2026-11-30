"""Pure HTML/BeautifulSoup parser & French-to-English normalizer for Bédéthèque (BDGest).

Zero network I/O so all parsing, French creator normalization, and genre translation
logic is 100% unit-testable offline.
"""
import re
from urllib.parse import urljoin
from bs4 import BeautifulSoup

from tagger_app.core.covers import is_safe_cover_url
from tagger_app.core.metadata import (
    clean_author_names,
    clean_description,
    normalize_publisher,
)

BEDETHEQUE_BASE_URL = "https://www.bedetheque.com"

FRENCH_GENRE_MAP = {
    "science-fiction": "Sci-Fi",
    "science fiction": "Sci-Fi",
    "anticipation": "Sci-Fi",
    "fantastique": "Fantasy",
    "heroic fantasy": "Fantasy",
    "héroïc fantasy": "Fantasy",
    "fantasy": "Fantasy",
    "aventure": "Adventure",
    "aventures": "Adventure",
    "policier": "Crime",
    "polar": "Crime",
    "thriller": "Thriller",
    "espionnage": "Espionage",
    "historique": "Historical",
    "histoire": "Historical",
    "humour": "Humor",
    "western": "Western",
    "horreur": "Horror",
    "epouvante": "Horror",
    "épouvante": "Horror",
    "biographie": "Biography",
    "tranche de vie": "Slice of Life",
    "jeunesse": "All Ages",
    "guerre": "War",
    "steampunk": "Steampunk",
    "cyberpunk": "Cyberpunk",
    "post-apocalyptique": "Post-Apocalyptic",
    "roman graphique": "Graphic Novel",
}

_IGNORED_STYLE_TOKENS = {
    "franco-belge", "franco belge", "bd", "bande dessinée", "bande dessinee",
    "comics", "comic", "album", "albums", "divers",
}

_PLACEHOLDER_CREATORS = {
    "<indéterminé>", "<indetermine>", "<n&b>", "<quadrichromie>",
    "<collectif>", "<anonyme>", "<bichromie>", "<monochrome>",
    "indéterminé", "indetermine", "collectif", "anonyme",
}


def normalize_bd_creator(raw_name):
    """Flip Bédéthèque 'Last, First' creator strings into 'First Last' and drop placeholders."""
    if not raw_name or not isinstance(raw_name, str):
        return ""
    cleaned = re.sub(r'\s+', ' ', raw_name).strip()
    if not cleaned:
        return ""
    low = cleaned.lower()
    if low in _PLACEHOLDER_CREATORS or (cleaned.startswith("<") and cleaned.endswith(">")):
        return ""
    if "," in cleaned:
        parts = [p.strip() for p in cleaned.split(",", 1)]
        if len(parts) == 2 and parts[0] and parts[1]:
            cleaned = f"{parts[1]} {parts[0]}"
    return cleaned


def map_french_genres(raw_styles):
    """Map French BD style tags to canonical English ComicInfo genres, dropping format noise."""
    if not raw_styles:
        return []
    tokens = []
    if isinstance(raw_styles, (list, tuple)):
        for entry in raw_styles:
            tokens.extend(re.split(r'[/,;]', str(entry)))
    else:
        tokens = re.split(r'[/,;]', str(raw_styles))

    mapped = []
    for token in tokens:
        t = token.strip()
        if not t:
            continue
        low = t.lower()
        if low in _IGNORED_STYLE_TOKENS:
            continue
        eng = FRENCH_GENRE_MAP.get(low)
        if eng and eng not in mapped:
            mapped.append(eng)
    return mapped


def _parse_bd_date(raw_date):
    """Parse 'MM/YYYY', 'DD/MM/YYYY', or 'YYYY' into (publish_date, year)."""
    if not raw_date:
        return None, None
    s = str(raw_date).strip()
    m_dmy = re.search(r'\b(0?[1-9]|[12]\d|3[01])/(0?[1-9]|1[0-2])/((?:19|20)\d{2})\b', s)
    if m_dmy:
        day, month, year = int(m_dmy.group(1)), int(m_dmy.group(2)), m_dmy.group(3)
        return f"{year}-{month:02d}-{day:02d}", year
    m_my = re.search(r'\b(0?[1-9]|1[0-2])/((?:19|20)\d{2})\b', s)
    if m_my:
        month, year = int(m_my.group(1)), m_my.group(2)
        return f"{year}-{month:02d}", year
    m_y = re.search(r'\b((?:19|20)\d{2})\b', s)
    if m_y:
        year = m_y.group(1)
        return year, year
    return None, None


def _extract_cover_url(soup, page_url):
    """Find highest-resolution album cover URL on a Bédéthèque page and validate it."""
    candidates = []
    for a in soup.select('a[href*="/media/Couvertures/"]'):
        if a.get("href"):
            candidates.append(a["href"])
    for img in soup.select('img[src*="/media/Couvertures/"]'):
        if img.get("src"):
            candidates.append(img["src"])
    og_img = soup.find("meta", property="og:image")
    if og_img and og_img.get("content"):
        candidates.append(og_img["content"])

    for raw in candidates:
        full = urljoin(page_url or BEDETHEQUE_BASE_URL, str(raw).strip())
        if is_safe_cover_url(full):
            return full
    return None


def parse_bedetheque_search_results(html, base_url=BEDETHEQUE_BASE_URL):
    """Extract unique Bédéthèque album detail URLs from a search result HTML page."""
    if not html:
        return []
    soup = BeautifulSoup(html, "html.parser")
    urls = []
    seen = set()
    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        if not re.search(r'(?:/BD-|/album-).*\.html', href, re.IGNORECASE):
            continue
        full = urljoin(base_url, href).split("#")[0]
        if full not in seen and "bedetheque.com" in full.lower():
            seen.add(full)
            urls.append(full)
    return urls


def parse_bedetheque_album_soup(soup, url):
    """Extract normalized comic metadata from a Bédéthèque album BeautifulSoup tree."""
    if soup is None:
        return None

    series = ""
    title = ""
    number = None

    # Series & title from header / album structure
    serie_el = (
        soup.select_one(".bandeau-info h1 a")
        or soup.select_one("h1.serie a")
        or soup.select_one(".album-main .serie")
    )
    if serie_el:
        series = serie_el.get_text(" ", strip=True)

    num_el = soup.select_one(".numa") or soup.select_one(".tome")
    if num_el:
        m_num = re.search(r'(\d+)', num_el.get_text(" ", strip=True))
        if m_num:
            number = str(int(m_num.group(1)))

    title_el = (
        soup.select_one(".titre")
        or soup.select_one(".album-title")
        or soup.select_one(".bandeau-info h2")
    )
    if title_el:
        title = re.sub(r'^\s*\d+\s*[\.\-–]\s*', '', title_el.get_text(" ", strip=True)).strip()

    if not series:
        og_title = soup.find("meta", property="og:title")
        raw_t = og_title.get("content", "").strip() if og_title else ""
        if not raw_t and soup.title and soup.title.string:
            raw_t = soup.title.string.strip()
        raw_t = re.sub(r'\s*[-–|]\s*BD.*$', '', raw_t).strip()
        m_tome = re.match(r'^(.+?)\s*[-–]\s*T(?:ome)?\.?\s*0*(\d+)\s*[-–:]\s*(.+)$', raw_t, re.IGNORECASE)
        if m_tome:
            series = m_tome.group(1).strip()
            number = number or str(int(m_tome.group(2)))
            title = title or m_tome.group(3).strip()
        elif raw_t:
            series = raw_t

    if not series and not title:
        return None
    if not series:
        series = title

    writers, pencillers, inkers, colorists, letterers, cover_artists = [], [], [], [], [], []
    publisher = None
    publish_date = None
    year = None
    isbn = None
    pages = None
    raw_styles = []

    def _add_creator(bucket, raw_val):
        name = normalize_bd_creator(raw_val)
        if name and name not in bucket:
            bucket.append(name)

    for li in soup.select("ul.infos li, .infos li, dl dt"):
        label_el = li.find("label") if li.name == "li" else li
        if not label_el:
            continue
        label = label_el.get_text(" ", strip=True).rstrip(":").strip().lower()
        if li.name == "dt":
            val_container = li.find_next_sibling("dd")
        else:
            val_container = li
        if not val_container:
            continue

        links = [a.get_text(" ", strip=True) for a in val_container.find_all("a") if a.get_text(strip=True)]
        raw_val = val_container.get_text(" ", strip=True)
        if li.name == "li":
            raw_val = re.sub(r'^' + re.escape(label_el.get_text(" ", strip=True)), '', raw_val).strip(" :\u00a0")

        values = links if links else ([raw_val] if raw_val else [])

        if "scénario" in label or "scenario" in label:
            for v in values:
                _add_creator(writers, v)
        elif "dessin" in label:
            for v in values:
                _add_creator(pencillers, v)
        elif "encrage" in label:
            for v in values:
                _add_creator(inkers, v)
        elif "couleur" in label:
            for v in values:
                _add_creator(colorists, v)
        elif "lettrage" in label:
            for v in values:
                _add_creator(letterers, v)
        elif "couverture" in label:
            for v in values:
                _add_creator(cover_artists, v)
        elif "editeur" in label or "éditeur" in label:
            pub_text = values[0] if values else raw_val
            if pub_text:
                publisher = normalize_publisher(pub_text)
        elif "dépot" in label or "depot" in label or "parution" in label:
            if not publish_date:
                publish_date, year = _parse_bd_date(raw_val)
        elif "isbn" in label or "ean" in label:
            cleaned = re.sub(r'[^0-9X]', '', raw_val.upper())
            if len(cleaned) in (10, 13):
                isbn = cleaned
        elif "planche" in label:
            m_p = re.search(r'(\d+)', raw_val)
            if m_p:
                pages = m_p.group(1)
        elif "style" in label or "genre" in label:
            raw_styles.append(raw_val)

    writers = clean_author_names(writers)
    pencillers = clean_author_names(pencillers)
    inkers = clean_author_names(inkers)
    colorists = clean_author_names(colorists)
    letterers = clean_author_names(letterers)
    cover_artists = clean_author_names(cover_artists)

    all_authors = []
    for grp in (writers, pencillers, inkers, colorists, letterers, cover_artists):
        for p in grp:
            if p not in all_authors:
                all_authors.append(p)

    desc_el = soup.select_one(".resume, .description, p.resume")
    raw_desc = desc_el.get_text(" ", strip=True) if desc_el else ""
    description = clean_description(raw_desc)

    genres = map_french_genres(raw_styles)
    cover_url = _extract_cover_url(soup, url)

    return {
        "series": series,
        "title": title or (f"{series} Tome {number}" if number else series),
        "volume": number,
        "number": number,
        "writer": ", ".join(writers) if writers else "",
        "penciller": ", ".join(pencillers) if pencillers else None,
        "inker": ", ".join(inkers) if inkers else None,
        "colorist": ", ".join(colorists) if colorists else None,
        "letterer": ", ".join(letterers) if letterers else None,
        "cover_artist": ", ".join(cover_artists) if cover_artists else None,
        "authors": all_authors,
        "publisher": publisher,
        "publish_date": publish_date,
        "year": year,
        "isbn": isbn,
        "pages": pages,
        "genres": genres,
        "description": description,
        "source": "Bedetheque",
        "source_url": url or BEDETHEQUE_BASE_URL,
        "cover_image_url": cover_url,
    }
