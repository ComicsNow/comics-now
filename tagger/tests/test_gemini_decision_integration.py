"""Unit tests for Gemini Decision 1 (noul) integration in GeminiArbiter & ThreeGateMatcher."""
import sqlite3
import time
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from PIL import Image
import imagehash

from tagger_app.continuity.db import init_continuity_db, upsert_reading_order
from tagger_app.continuity.gemini_arbiter import GeminiArbiter
from tagger_app.continuity.three_gate_matcher import ThreeGateMatcher


def _make_ro_db(tmp_path, img):
    ro_path = tmp_path / "ro_decision.db"
    conn = sqlite3.connect(str(ro_path))
    conn.row_factory = sqlite3.Row
    init_continuity_db(conn)
    upsert_reading_order(conn, {
        "id": "teenage-mutant-ninja-turtles",
        "title": "Teenage Mutant Ninja Turtles",
        "publisher": "IDW Publishing",
        "issue_count": 1,
    })
    h = str(imagehash.dhash(img))
    conn.execute(
        """
        INSERT INTO reading_order_issues (
            reading_order_id, position, series_name, issue_number, publication_date, cover_hash
        ) VALUES ('teenage-mutant-ninja-turtles', 1, 'Teenage Mutant Ninja Turtles', '1', '2011-08-01', ?)
        """,
        (h,),
    )
    conn.commit()
    conn.close()
    return str(ro_path)


def test_verify_title_match_noul_success(monkeypatch):
    monkeypatch.delenv("DISABLE_GEMINI_DECISION", raising=False)
    monkeypatch.delenv("USE_GEMINI", raising=False)
    arbiter = GeminiArbiter(api_key="mock-api-key-test-001", enabled=True)

    fake_res = SimpleNamespace(answers={"is_title_match": SimpleNamespace(noul=0.92)})
    mock_client = MagicMock()
    mock_client.decisions.create.return_value = fake_res

    with patch("google.genai.Client", return_value=mock_client):
        res = arbiter.verify_title_match("TMNT", "TMNT #001 (2011).cbz", "Teenage Mutant Ninja Turtles")

    assert res is not None
    assert res["match"] is True
    assert res["probability"] == 0.92


def test_verify_title_match_disabled_env_fallback(monkeypatch):
    monkeypatch.setenv("DISABLE_GEMINI_DECISION", "1")
    arbiter = GeminiArbiter(api_key="mock-api-key-test-001", enabled=True)

    with patch("google.genai.Client") as mock_ctor:
        res = arbiter.verify_title_match("TMNT", "TMNT #001.cbz", "Teenage Mutant Ninja Turtles")

    assert res is None
    mock_ctor.assert_not_called()

    monkeypatch.delenv("DISABLE_GEMINI_DECISION", raising=False)
    monkeypatch.setenv("USE_GEMINI", "0")
    with patch("google.genai.Client") as mock_ctor2:
        res2 = arbiter.verify_title_match("TMNT", "TMNT #001.cbz", "Teenage Mutant Ninja Turtles")

    assert res2 is None
    mock_ctor2.assert_not_called()


def test_verify_title_match_exception_and_timeout_fallback(monkeypatch):
    monkeypatch.delenv("DISABLE_GEMINI_DECISION", raising=False)
    monkeypatch.delenv("USE_GEMINI", raising=False)
    arbiter = GeminiArbiter(api_key="mock-api-key-test-001", enabled=True)

    mock_client = MagicMock()
    mock_client.decisions.create.side_effect = RuntimeError("API unavailable")
    with patch("google.genai.Client", return_value=mock_client):
        assert arbiter.verify_title_match("TMNT", "TMNT #001.cbz", "Teenage Mutant Ninja Turtles") is None

    def slow_create(**kwargs):
        time.sleep(0.3)
        return SimpleNamespace(answers={"is_title_match": SimpleNamespace(noul=0.9)})

    mock_client_slow = MagicMock()
    mock_client_slow.decisions.create.side_effect = slow_create
    with patch("google.genai.Client", return_value=mock_client_slow):
        assert arbiter.verify_title_match("TMNT", "TMNT #001.cbz", "Teenage Mutant Ninja Turtles", timeout=0.05) is None


def test_three_gate_matcher_edge_case_title_tiebreaker_and_fallback(tmp_path):
    img = Image.new("RGB", (100, 150), color=(40, 80, 120))
    thumb = tmp_path / "tmnt1.jpg"
    img.save(thumb)
    ro_db = _make_ro_db(tmp_path, img)

    comic = {
        "id": "c_tmnt_1",
        "name": "TMNT #001 (2011).cbz",
        "series": "TMNT",
        "publisher": "IDW Publishing",
        "metadata": '{"Number": "1", "Year": 2011}',
        "thumb_path": str(thumb),
    }

    # 1. With noul tie-breaker returning True -> matches!
    arbiter_yes = MagicMock()
    arbiter_yes.verify_title_match.return_value = {"match": True, "probability": 0.91}
    matcher = ThreeGateMatcher(ro_db_path=ro_db, gemini_arbiter=arbiter_yes)
    matcher.load_indices()
    res = matcher.match_comic(comic, enable_gemini_arbiter=True)
    assert res is not None
    assert res["matchedArc"] == "Teenage Mutant Ninja Turtles"
    assert res["geminiVerified"] is True

    # 2. With noul returning None (disabled/error/timeout) -> falls back to deterministic reject
    arbiter_none = MagicMock()
    arbiter_none.verify_title_match.return_value = None
    matcher_fb = ThreeGateMatcher(ro_db_path=ro_db, gemini_arbiter=arbiter_none)
    matcher_fb.load_indices()
    assert matcher_fb.match_comic(comic, enable_gemini_arbiter=True) is None
