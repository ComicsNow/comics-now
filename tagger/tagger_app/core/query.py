"""Filename -> search query normalization, shared by every source resolver."""
import re

COMIC_EXTENSIONS = ('.cbz', '.cbr', '.rar', '.pdf', '.epub')


def strip_comic_extension(filename):
    """Remove a known comic container extension, case-insensitively."""
    if not filename:
        return filename
    lower = filename.lower()
    for extension in COMIC_EXTENSIONS:
        if lower.endswith(extension):
            return filename[:-len(extension)]
    return filename


def clean_search_query(filename):
    """Derive a search query from a comic filename.

    Drops: known comic extensions (.cbz/.cbr/.rar/.pdf); bracketed tags like
    (2024) / (Digital) / [scan];
    explicit volume markers (v2, vol. 3); explicit issue markers (#2); and
    zero-padded issue numbers (01, 002, 0007).

    Keeps bare numbers without a leading zero (e.g. the '2' in
    "Justice League vs Godzilla vs Kong 2"), since those are often part of the title.
    """
    q = strip_comic_extension(filename)
    q = re.sub(r'[\(\[\{].*?[\)\]\}]', '', q)                              # (2024) (Digital) [scan]
    q = re.sub(r'\bv(ol|olume)?\.?\s*\d+\b', '', q, flags=re.IGNORECASE)   # v2 / vol. 3
    q = re.sub(r'\btome\.?\s*\d+\b', '', q, flags=re.IGNORECASE)          # Tome 1 / tome. 4
    q = re.sub(r'#\d+\b', '', q)                                          # #2
    q = re.sub(r'\b0\d+\b', '', q)                                        # zero-padded issue nums: 01, 002
    q = ' '.join(q.split()).strip()
    return q


def _normalize_isbn(raw):
    """Return a clean 10- or 13-digit ISBN string if valid, else None."""
    if not raw:
        return None
    cleaned = re.sub(r'[^0-9X]', '', str(raw).upper())
    return cleaned if len(cleaned) in (10, 13) else None


def extract_query_hints(filename, existing_meta=None):
    """Extract structured lookup hints (query, year, volume, number, isbn, author)
    from a comic filename and optional existing metadata before tokens are stripped.
    """
    meta = existing_meta if isinstance(existing_meta, dict) else {}
    raw_name = strip_comic_extension(filename or "")
    query = clean_search_query(filename or "")
    if not query:
        query = str(meta.get("series") or meta.get("title") or "").strip()

    # Year: prefer existing_meta, then bracketed (YYYY) / [YYYY] in filename
    year = None
    for candidate in (meta.get("year"), meta.get("publish_date"), meta.get("cover_date")):
        if candidate:
            m_y = re.search(r'\b((?:19|20)\d{2})\b', str(candidate))
            if m_y:
                year = int(m_y.group(1))
                break
    if year is None and raw_name:
        m_y = re.search(r'[\(\[\{]\s*((?:19|20)\d{2})\s*[\)\]\}]', raw_name)
        if m_y:
            year = int(m_y.group(1))

    # Volume: existing_meta or v01 / Vol. 2 / Book 3 / Tome 4 / T04
    volume = None
    if meta.get("volume") is not None and str(meta.get("volume")).strip():
        m_v = re.search(r'(\d+)', str(meta.get("volume")))
        if m_v:
            volume = str(int(m_v.group(1)))
    if volume is None and raw_name:
        m_v = re.search(
            r'\b(?:v(?:ol|olume)?|book|tome)\.?\s*0*(\d+)\b|\bT0*(\d+)\b',
            raw_name,
            flags=re.IGNORECASE,
        )
        if m_v:
            val = m_v.group(1) or m_v.group(2)
            volume = str(int(val))

    # Number: existing_meta, #12, zero-padded 012, or volume fallback
    number = None
    for candidate in (meta.get("number"), meta.get("issue_number")):
        if candidate is not None and str(candidate).strip():
            number = str(candidate).strip().lstrip("#")
            break
    if number is None and raw_name:
        m_n = re.search(r'#\s*0*(\d+(?:\.\d+)?)\b', raw_name)
        if not m_n:
            m_n = re.search(r'\b0+(\d+)\b', raw_name)
        if m_n:
            number = m_n.group(1)
    if number is None and volume is not None:
        number = volume

    # ISBN: existing_meta or filename
    isbn = _normalize_isbn(meta.get("isbn") or meta.get("gtin"))
    if isbn is None and raw_name:
        m_isbn = re.search(r'\bISBN[-:\s]*([0-9Xx\-]{10,17})\b', raw_name, flags=re.IGNORECASE)
        if m_isbn:
            isbn = _normalize_isbn(m_isbn.group(1))
        else:
            m_ean = re.search(r'\b(97[89]\d{10})\b', raw_name)
            if m_ean:
                isbn = m_ean.group(1)

    # First creator / author hint from existing_meta
    author = None
    raw_author = meta.get("writer") or meta.get("authors")
    if isinstance(raw_author, (list, tuple)) and raw_author:
        first = str(raw_author[0]).strip()
        author = first or None
    elif isinstance(raw_author, str) and raw_author.strip():
        author = re.split(r'[,;&]', raw_author)[0].strip() or None

    return {
        "query": query,
        "year": year,
        "volume": volume,
        "number": number,
        "isbn": isbn,
        "author": author,
    }
