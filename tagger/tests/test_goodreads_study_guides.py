"""Goodreads often answers "title author" with only study guides; the book itself must still be found."""
import pytest

from tagger_app.sources import goodreads

GUIDES = [
    "Summary & Study Guide Mock Comic by Jo Writer",
    "Summary & Analysis of Mock Comic by Jo Writer (Mock Guides)",
    "Quicklet on Mock Comic by Jo Writer (Book Summary)",
]


@pytest.fixture
def search(monkeypatch):
    """Runs a search against made-up answers; returns (titles found, queries sent)."""
    def run(query, answers):
        sent = []

        class Reply:
            status_code = 200

            def __init__(self, titles):
                self._titles = titles

            def json(self):
                return [{"title": t, "bookUrl": f"/book/show/{abs(hash(t))}"} for t in self._titles]

        class Session:
            def get(self, url, **kwargs):
                asked = goodreads.urllib.parse.parse_qs(goodreads.urllib.parse.urlparse(url).query)["q"][0]
                sent.append(asked)
                return Reply(answers.get(asked, []))

        monkeypatch.setattr(goodreads.requests, "Session", Session)
        monkeypatch.setattr(goodreads.domain_limiter, "wait_for_domain", lambda *a, **k: None)
        monkeypatch.setattr(goodreads.tagger_cache, "get_query", lambda *a: None)
        monkeypatch.setattr(goodreads.tagger_cache, "set_query", lambda *a: None)
        monkeypatch.setattr(goodreads, "_fetch_book_page", lambda *a: None)
        return [r["title"] for r in goodreads.search_goodreads_multi(query)], sent
    return run


def test_only_guides_searches_again_with_the_title_alone(search):
    titles, sent = search("Mock Comic Jo Writer", {
        "Mock Comic Jo Writer": GUIDES,
        "Mock Comic": ["Mock Comic", "Mock Comic, Volume 2"],
    })
    assert sent == ["Mock Comic Jo Writer", "Mock Comic"]
    assert titles == ["Mock Comic", "Mock Comic, Volume 2", GUIDES[0]]


def test_guides_go_last_without_a_second_search(search):
    titles, sent = search("Mock Comic Jo Writer", {"Mock Comic Jo Writer": [*GUIDES, "Mock Comic"]})
    assert sent == ["Mock Comic Jo Writer"]
    assert titles[0] == "Mock Comic"


def test_guides_are_kept_when_there_is_nothing_else(search):
    titles, sent = search("Mock Comic", {"Mock Comic": GUIDES})
    assert titles == GUIDES
    assert sent == ["Mock Comic"]


def test_ordinary_titles_are_not_taken_for_guides(search):
    books = ["The Summary Man", "Analysis Paralysis: A Mock", "Guide to Mock City"]
    titles, sent = search("Mock", {"Mock": books})
    assert titles == books
    assert len(sent) == 1
