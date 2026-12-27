"""Shop pages as they are laid out today: Blackwell's, Amazon and Goodreads."""
import json

import pytest
from bs4 import BeautifulSoup

from tagger_app.core.shop_titles import tidy_shop_title
from tagger_app.sources import goodreads
from tagger_app.sources.amazon import parse_amazon_product_soup
from tagger_app.sources.blackwells import parse_blackwells_product_soup


def soup(html):
    return BeautifulSoup(html, "html.parser")


@pytest.mark.parametrize("raw, expected", [
    ("\n\t\tMock Comic Volume 1\t\t\t\t- Mock Comic\t\t", "Mock Comic Volume 1"),
    ("The Lost One. Volume 1 - Absolute Mock", "The Lost One. Volume 1 - Absolute Mock"),
    ("Mock Comic Volume 1 - Mock Comic (Paperback)", "Mock Comic Volume 1"),
    ("Spider-Mock", "Spider-Mock"),
])
def test_tidy_shop_title(raw, expected):
    assert tidy_shop_title(raw) == expected


def test_blackwells_title_and_subtitle_are_kept_apart():
    html = '<h1 class="product__name">\n\t\tMock Comic\t\t<span>The best one yet</span></h1>'
    meta = parse_blackwells_product_soup(soup(html), "https://blackwells.co.uk/bookshop/product/9780000000002")
    assert meta["title"] == "Mock Comic: The best one yet"


AMAZON_BYLINE = """
<span id="productTitle">Mock Comic, Vol. 1</span>
<div id="bylineInfo">by
 <span class="author notFaded"><a class="a-link-normal" href="/a">Jo Writer</a>
  <span class="contribution"><span class="a-color-secondary">(Author), </span></span></span>
 <span class="author notFaded"><a class="a-link-normal" href="/b">Sam Artist</a>
  <span class="contribution"><span class="a-color-secondary">(Artist)</span></span></span>
</div>
"""


def test_amazon_lists_each_person_once():
    meta = parse_amazon_product_soup(soup(AMAZON_BYLINE), "https://www.amazon.com/dp/0000000000")
    assert meta["authors"] == ["Jo Writer", "Sam Artist"]
    assert meta["writer"] == "Jo Writer"
    assert meta["penciller"] == "Sam Artist"


def test_amazon_series_page_is_not_a_book():
    html = "<title>Mock (5 book series)</title><h1>Follow the author</h1><meta property='og:title' content='Mock series'>"
    assert parse_amazon_product_soup(soup(html), "https://www.amazon.com/dp/B000000000") is None


def test_goodreads_page_gives_description_publisher_date_and_roles(monkeypatch):
    state = {
        "Book:1": {
            "legacyId": 7, "title": "Mock Comic, Volume 1",
            'description({"stripped":true})': "The story itself.",
            "details": {"publisher": "Mock Press", "publicationTime": 1350975600000, "numPages": 160},
            "primaryContributorEdge": {"node": {"__ref": "C:1"}, "role": "Writer"},
            "secondaryContributorEdges": [{"node": {"__ref": "C:2"}, "role": "Illustrator"}],
        },
        "Book:2": {"legacyId": 8, "title": "Another", "details": {"publisher": "Wrong"}},
        "C:1": {"name": "Jo Writer"}, "C:2": {"name": "Sam Artist"},
    }
    ld = {"@type": "Book", "name": "Mock Comic, Volume 1", "isbn": "9780000000002",
          "author": [{"name": "Jo Writer"}, {"name": "Sam Artist"}]}
    page = (f'<script type="application/ld+json">{json.dumps(ld)}</script>'
            f'<script id="__NEXT_DATA__" type="application/json">'
            f'{json.dumps({"props": {"pageProps": {"apolloState": state}}})}</script>')

    class Reply:
        status_code = 200
        content = page.encode()

    class Session:
        def get(self, *args, **kwargs):
            return Reply()

    monkeypatch.setattr(goodreads.domain_limiter, "wait_for_domain", lambda *a, **k: None)
    monkeypatch.setattr(goodreads.tagger_cache, "get_entity", lambda *a: None)
    monkeypatch.setattr(goodreads.tagger_cache, "set_entity", lambda *a: None)
    meta = goodreads.parse_goodreads_ld_json("https://www.goodreads.com/book/show/7-mock", session=Session())
    assert meta["description"] == "The story itself."
    assert meta["publisher"] == "Mock Press"
    assert meta["publish_date"] == "2012-10-23"
    assert meta["writer"] == "Jo Writer"
    assert meta["penciller"] == "Sam Artist"
    assert meta["pages"] == "160"
