"""Tests for tagger_app.blueprints.search_dispatch."""
import threading
import time

from tagger_app.blueprints import search_dispatch


def _make_search_fns(overrides=None):
    base = {
        "comicvine": lambda q, key: [],
        "gcd": lambda q, **kw: [],
        "lcg": lambda q: [],
        "metron": lambda q, u, p, **kw: [],
        "goodreads": lambda q: [],
        "blackwells": lambda q: [],
        "waterstones": lambda q: [],
        "googlebooks": lambda q, **kw: [],
        "amazon": lambda q: [],
        "forbiddenplanet": lambda q: [],
        "mangadex": lambda q, **kw: [],
        "hardcover": lambda q, **kw: [],
        "openlibrary": lambda q, **kw: [],
        "bedetheque": lambda q, **kw: [],
    }
    if overrides:
        base.update(overrides)
    return base


def test_all_source_returns_partial_results_on_timeout(monkeypatch):
    """Slow sources must not block source=all beyond the bounded timeout."""
    release_slow = threading.Event()

    def fast_lcg(query):
        return [{"title": f"{query} #1", "id": "lcg-1"}]

    def slow_amazon(query):
        release_slow.wait(timeout=5.0)
        return [{"title": "Slow Result", "id": "amz-1"}]

    monkeypatch.setattr(search_dispatch, "DEFAULT_SEARCH_TIMEOUT", 0.15, raising=False)
    fns = _make_search_fns({"lcg": fast_lcg, "amazon": slow_amazon})

    start = time.monotonic()
    try:
        status, results = search_dispatch.execute_external_search(
            {"source": "all", "query": "Nightward"},
            {},
            fns,
        )
    finally:
        release_slow.set()
    elapsed = time.monotonic() - start

    assert status == 200
    assert elapsed < 1.0
    assert any(r.get("source") == "lcg" and r.get("title") == "Nightward #1" for r in results)
    assert not any(r.get("source") == "amazon" for r in results)


def test_all_source_collects_all_fast_sources_and_skips_errors():
    """All fast sources return results and raising sources are isolated."""
    def fast_lcg(query):
        return [{"title": "Fast LCG"}]

    def failing_gcd(query, **kw):
        raise RuntimeError("boom")

    fns = _make_search_fns({"lcg": fast_lcg, "gcd": failing_gcd})
    status, results = search_dispatch.execute_external_search(
        {"source": "all", "query": "Vela"},
        {},
        fns,
    )

    assert status == 200
    assert results == [{"title": "Fast LCG", "source": "lcg"}]


def test_all_source_handles_executor_shutdown_runtime_error(monkeypatch):
    """If submit raises RuntimeError (e.g. after shutdown), dispatch skips it without crashing."""
    class FailingExecutor:
        def __init__(self, max_workers=1):
            self.shutdown_calls = []

        def submit(self, fn):
            raise RuntimeError("cannot schedule new futures after shutdown")

        def shutdown(self, wait=True, cancel_futures=False):
            self.shutdown_calls.append((wait, cancel_futures))

    created = []

    def make_executor(max_workers=1):
        inst = FailingExecutor(max_workers=max_workers)
        created.append(inst)
        return inst

    monkeypatch.setattr(search_dispatch, "ThreadPoolExecutor", make_executor)
    status, results = search_dispatch.execute_external_search(
        {"source": "all", "query": "Nightward"},
        {},
        _make_search_fns(),
    )

    assert status == 200
    assert results == []
    assert created and created[0].shutdown_calls == [(False, True)]
