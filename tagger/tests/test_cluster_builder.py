"""Unit tests for Gemini story arc dynamic candidate filtering and token rate limiting."""
import json
import sqlite3
import pytest
from pathlib import Path

from tagger_app.continuity.db import init_continuity_db, upsert_reading_order
from tagger_app.continuity.cluster_builder import (
    extract_series_phrases_for_arc,
    get_arc_candidate_comics,
    build_arc_target_prompt,
    parse_arc_matches,
)


def _setup_test_db(tmp_path):
    cn_p = tmp_path / "cn_test.db"
    cn_conn = sqlite3.connect(str(cn_p))
    cn_conn.execute(
        """
        CREATE TABLE comics (
            id TEXT PRIMARY KEY,
            name TEXT,
            series TEXT,
            publisher TEXT,
            path TEXT,
            metadata TEXT,
            updatedAt INTEGER
        )
        """
    )
    cn_conn.execute(
        """
        INSERT INTO comics (id, name, series, publisher, path, metadata, updatedAt)
        VALUES 
            ('c_ab_1', 'Absolute Nightward v01 - The Farm (2025).cbz', 'Absolute Nightward', 'DC Comics', '/path/1.cbz', '{"Series": "Absolute Nightward", "Volume": "1"}', 100),
            ('c_agl_1', '01 Absolute Amber Beacon - Vol: 1 [DC Comics] (2025).cbz', 'Absolute Amber Beacon', 'DC Comics', '/path/2.cbz', '{"Series": "Absolute Amber Beacon", "Volume": "1"}', 200),
            ('c_amm_1', '01 Absolute Lunar Pathfinder - Vol. 1 [DC Comics] (2025).cbz', 'Absolute Lunar Pathfinder', 'DC Comics', '/path/3.cbz', '{"Series": "Absolute Lunar Pathfinder", "Volume": "1"}', 300),
            ('c_bat_reg', 'Nightward #404 (1987).cbz', 'Nightward', 'DC Comics', '/path/4.cbz', '{"Series": "Nightward"}', 400),
            ('c_marvel_1', 'Secret Wars #1.cbz', 'Secret Wars', 'Marvel', '/path/5.cbz', '{"Series": "Secret Wars"}', 500)
        """
    )
    cn_conn.commit()
    cn_conn.close()
    return str(cn_p)


def test_extract_series_phrases_for_arc():
    checklist = [
        {"position": 1, "title": "Absolute Nightward: Volume 1", "subtitle": "The Farm"},
        {"position": 2, "title": "Absolute Amber Beacon: Volume 1", "subtitle": "Without Fear"},
        {"position": 3, "title": "Absolute Lunar Pathfinder: Volume 1", "subtitle": "Lunar Sight"},
    ]
    phrases = extract_series_phrases_for_arc(checklist)
    assert any("absolute nightward" in p for p in phrases)
    assert any("absolute amber beacon" in p for p in phrases)
    assert any("absolute lunar pathfinder" in p for p in phrases)


def test_get_arc_candidate_comics_extracts_only_relevant_candidates(tmp_path):
    cn_p = _setup_test_db(tmp_path)
    checklist = [
        {"position": 1, "title": "Absolute Nightward: Volume 1", "subtitle": "The Farm"},
        {"position": 2, "title": "Absolute Amber Beacon: Volume 1", "subtitle": "Without Fear"},
        {"position": 3, "title": "Absolute Lunar Pathfinder: Volume 1", "subtitle": "Lunar Sight"},
    ]
    phrases = extract_series_phrases_for_arc(checklist)
    candidates = get_arc_candidate_comics(cn_p, "DC Comics", phrases)

    cand_ids = {c["id"] for c in candidates}
    assert "c_ab_1" in cand_ids
    assert "c_agl_1" in cand_ids
    assert "c_amm_1" in cand_ids
    assert "c_marvel_1" not in cand_ids  # Filtered by publisher
    assert "c_bat_reg" not in cand_ids   # Regular Nightward not in Absolute list


def test_build_arc_target_prompt_and_parse():
    arc = {
        "id": "absolute-universe",
        "clean_title": "Absolute Universe",
        "publisher": "DC Comics",
        "checklist": [
            {"position": 1, "title": "Absolute Nightward: Volume 1", "subtitle": "The Farm", "release_year": 2025},
            {"position": 2, "title": "Absolute Amber Beacon: Volume 1", "subtitle": "Without Fear", "release_year": 2025},
        ]
    }
    candidates = [
        {"id": "c_ab_1", "name": "Absolute Nightward v01.cbz", "series": "Absolute Nightward", "volume": "1", "number": "", "year": 2025, "title": "The Farm"},
        {"id": "c_agl_1", "name": "01 Absolute Amber Beacon.cbz", "series": "Absolute Amber Beacon", "volume": "1", "number": "", "year": 2025, "title": ""},
    ]

    prompt = build_arc_target_prompt(arc, candidates)
    assert "Absolute Universe" in prompt
    assert "c_ab_1" in prompt
    assert "c_agl_1" in prompt

    raw_resp = json.dumps({
        "matches": [
            {"position": 1, "comic_id": "c_ab_1", "confidence": 1.0, "reason": "Direct Volume 1 match"},
            {"position": 2, "comic_id": "c_agl_1", "confidence": 0.95, "reason": "Direct Volume 1 match"},
        ]
    })
    matches = parse_arc_matches(raw_resp, arc, {c["id"]: c for c in candidates}, min_confidence=0.85)
    assert len(matches) == 2
    assert matches[0]["comic_id"] == "c_ab_1"
    assert matches[1]["comic_id"] == "c_agl_1"
