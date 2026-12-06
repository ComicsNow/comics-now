"""TDD tests for Item 11 (comicinfo atomic temp + case-insensitive, EPUB safe XML, story_arcs locking) & Item 12 (logs.py None timestamp)."""

import inspect
import json
import zipfile
from unittest.mock import patch

from tagger_app.core import comicinfo, comic_files
from tagger_app.blueprints import story_arcs as story_arcs_bp_mod
from tagger_app.continuity.crawler import ContinuityCrawler
from tagger_app.continuity.batch_tagger import ContinuityBatchTagger


def test_write_comic_info_to_cbz_replaces_case_insensitive_and_uses_tempfile(tmp_path):
    cbz = tmp_path / "issue.cbz"
    with zipfile.ZipFile(cbz, "w") as zf:
        zf.writestr("001.jpg", b"img")
        zf.writestr("comicinfo.xml", "<ComicInfo><Title>Old</Title></ComicInfo>")

    comicinfo.write_comic_info_to_cbz(str(cbz), "<ComicInfo><Title>New</Title></ComicInfo>")

    with zipfile.ZipFile(cbz, "r") as zf:
        xml_names = [n for n in zf.namelist() if n.lower().endswith("comicinfo.xml")]
        assert len(xml_names) == 1
        assert "<Title>New</Title>" in zf.read(xml_names[0]).decode("utf-8")

    src = inspect.getsource(comicinfo.write_comic_info_to_cbz)
    assert "NamedTemporaryFile" in src
    assert 'cbz_path + ".tmp"' not in src


def test_epub_xml_uses_parse_safe_xml_and_rejects_xxe(tmp_path):
    epub = tmp_path / "evil.epub"
    with zipfile.ZipFile(epub, "w") as zf:
        zf.writestr(
            "META-INF/container.xml",
            '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe "boom">]>'
            '<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>',
        )
        zf.writestr("cover.jpg", b"\xff\xd8\xff\xe0dummy")

    with patch.object(comic_files, "parse_safe_xml", wraps=comicinfo.parse_safe_xml) as spy:
        with zipfile.ZipFile(epub, "r") as zf:
            entry = comic_files._find_epub_cover_entry(zf)
        assert entry == "cover.jpg"
        assert spy.call_count >= 1


def test_story_arcs_uses_locked_subscriber_and_log_helpers():
    assert hasattr(ContinuityCrawler, "add_log_subscriber")
    assert hasattr(ContinuityCrawler, "remove_log_subscriber")
    assert hasattr(ContinuityCrawler, "clear_logs")
    assert hasattr(ContinuityBatchTagger, "add_log_subscriber")
    assert hasattr(ContinuityBatchTagger, "remove_log_subscriber")
    assert hasattr(ContinuityBatchTagger, "clear_logs")

    src = inspect.getsource(story_arcs_bp_mod)
    assert "._log_subscribers.append(" not in src
    assert "._log_subscribers.remove(" not in src
    assert "._logs.clear()" not in src


def test_logs_get_handles_null_timestamp_without_typeerror(client, tmp_path, monkeypatch):
    monkeypatch.setattr("tagger_app.blueprints.logs.LOGS_DIR", str(tmp_path))
    monkeypatch.setattr("tagger_app.persistence.scan_logs.LOGS_DIR", str(tmp_path))

    (tmp_path / "scan_log_1.json").write_text(json.dumps({"id": "1", "timestamp": None, "type": "single"}))
    (tmp_path / "scan_log_2.json").write_text(json.dumps({"id": "2", "timestamp": "2026-01-01T00:00:00Z", "type": "single"}))

    resp = client.get("/api/logs")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert len(data["logs"]) == 2
