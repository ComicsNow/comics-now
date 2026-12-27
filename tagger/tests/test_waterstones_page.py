"""Waterstones product pages: the current layout (JSON-LD and .contributors) and the older itemprop one."""
from bs4 import BeautifulSoup

from tagger_app.sources.waterstones import parse_waterstones_product_soup

URL = "https://www.waterstones.com/book/mock-comic/jo-writer/9780000000002"

CURRENT_PAGE = """
<h1 class="title"><span id="scope_book_title">Mock Comic Volume 1 (Paperback)</span></h1>
<span class="contributors">
  <a class="text-author" href="/author/1"><b><span>Jo Writer</span></b></a> <span class="text-primary"> (author)</span> ,
  <a class="text-author" href="/author/2"><b><span>Sam Artist</span></b></a> <span class="text-primary"> (artist)</span>
</span>
<div id="scope_book_description">The story itself.</div>
<div class="tab-content-synopsis">Gift edition blurb. The story itself. A review quote.</div>
<div class="pdp-spec">Publisher: Mock Press ISBN: 9780000000002 Number of pages: 160</div>
<span class="authors"><a class="text-author" href="/author/3"><b>Someone Unrelated</b></a></span>
<script type="application/ld+json">
{"@graph": [{"@type": "Product", "name": "Mock Comic Volume 1"},
 {"@type": "Book", "name": "Mock Comic Volume 1", "isbn": "9780000000002", "numberOfPages": "160",
  "datePublished": "2012-10-23", "image": "https://img.test/cover.jpg",
  "author": [{"@type": "Person", "name": "Jo Writer"}, {"@type": "Person", "name": "Sam Artist"}]}]}
</script>
"""

OLDER_PAGE = """
<span itemprop="name">Mock Comic</span>
<span itemprop="author">Jo Writer (author)</span><span itemprop="author">Sam Artist (artist)</span>
<div itemprop="description">The story itself.</div>
<meta itemprop="datePublished" content="2010-01-02"/>
"""


def parse(html):
    return parse_waterstones_product_soup(BeautifulSoup(html, "html.parser"), URL)


def test_current_page_gives_roles_date_and_clean_title():
    meta = parse(CURRENT_PAGE)
    assert meta["title"] == "Mock Comic Volume 1"
    assert meta["authors"] == ["Jo Writer", "Sam Artist"]
    assert meta["writer"] == "Jo Writer"
    assert meta["penciller"] == "Sam Artist"
    assert meta["publish_date"] == "2012-10-23"
    assert meta["description"] == "The story itself."
    assert meta["isbn"] == "9780000000002"
    assert meta["pages"] == "160"
    assert meta["cover_image_url"] == "https://img.test/cover.jpg"


def test_json_ld_authors_are_used_when_the_names_are_not_on_the_page():
    html = CURRENT_PAGE.replace('class="contributors"', 'class="other"')
    assert parse(html)["authors"] == ["Jo Writer", "Sam Artist"]


def test_broken_json_ld_does_not_break_the_page():
    meta = parse(CURRENT_PAGE.replace('{"@graph"', '{"@graph'))
    assert meta["writer"] == "Jo Writer"
    assert meta["title"] == "Mock Comic Volume 1"


def test_older_page_still_works():
    meta = parse(OLDER_PAGE)
    assert meta["title"] == "Mock Comic"
    assert meta["writer"] == "Jo Writer"
    assert meta["penciller"] == "Sam Artist"
    assert meta["publish_date"] == "2010-01-02"
