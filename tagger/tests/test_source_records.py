"""Each review match keeps what every source said, so the user can leave a wrong one out."""
import zipfile

import tagger_app.core.enrichment as enrichment
import tagger_app.core.tagger as tagger_module


class FakeSource:
    search_message = "Searching"

    def __init__(self, label, score, **metadata):
        self.id = self.label = label
        url = f"https://{label}.example/4"
        self._found = [({"series": "Mock Series", "number": "4", "source_url": url, **metadata}, score, url)]

    def is_enabled(self, _enabled):
        return True

    def resolve(self, _filename, _context, _progress):
        return self._found


def _use(monkeypatch):
    monkeypatch.setattr(enrichment, "SOURCES", [
        FakeSource("one", 0.86, writer="Ann Example", cover_image_url="https://img.example/1.jpg"),
        FakeSource("two", 0.84, penciller="Bo Sample", cover_image_url="https://img.example/2.jpg")])


def test_review_candidate_keeps_each_source(tmp_path, monkeypatch):
    _use(monkeypatch)
    monkeypatch.setattr(tagger_module, "enrich_with_continuity", lambda *_a, **_k: None)
    comic = tmp_path / "Mock Series 004.cbz"
    with zipfile.ZipFile(comic, "w") as archive:
        archive.writestr("1.jpg", b"x")
    result = tagger_module.process_single_cbz_file(
        str(comic), None, upper_threshold=0.99, lower_threshold=0.5)
    assert result["status"] == "review"
    candidate = result["candidates"][0]
    assert [r["cover_image_url"] for r in candidate["source_records"]] == [
        "https://img.example/1.jpg", "https://img.example/2.jpg"]
    assert candidate["metadata"]["penciller"] == "Bo Sample"
    assert "source_records" not in candidate["metadata"] and "source_records" not in result["metadata"]


def test_other_callers_get_no_extra_field(monkeypatch):
    _use(monkeypatch)
    found = enrichment.query_all_sources_sequentially("Mock Series 004.cbz")
    assert len(found) == 1 and "source_records" not in found[0][0]
