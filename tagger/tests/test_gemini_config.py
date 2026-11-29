"""Tests for Gemini model configuration and deprecated model normalization."""
import json
from pathlib import Path

from tagger_app.continuity.crypto_utils import load_continuity_gemini_config
from tagger_app.continuity import gemini_arbiter


def test_continuity_gemini_config_default_model(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    cfg_path = tmp_path / "config.json"
    cfg_path.write_text(json.dumps({"geminiApiKey": "mock-api-key-test-001"}), encoding="utf-8")

    cfg = load_continuity_gemini_config(cfg_path)
    assert cfg["model"] == "gemini-3.5-flash-lite"


def test_continuity_gemini_config_normalizes_deprecated_latest(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    for bad_model in ("gemini-flash-lite-latest", "models/gemini-flash-lite-latest"):
        cfg_path = tmp_path / "config.json"
        cfg_path.write_text(
            json.dumps({"geminiApiKey": "mock-api-key-test-001", "geminiModel": bad_model}),
            encoding="utf-8",
        )
        cfg = load_continuity_gemini_config(cfg_path)
        assert cfg["model"] == "gemini-3.5-flash-lite"


def test_continuity_gemini_config_respects_env_override(tmp_path, monkeypatch):
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    cfg_path = tmp_path / "config.json"
    cfg_path.write_text(
        json.dumps({"geminiApiKey": "mock-api-key-test-001", "geminiModel": "gemini-flash-lite-latest"}),
        encoding="utf-8",
    )

    cfg = load_continuity_gemini_config(cfg_path)
    assert cfg["model"] == "gemini-2.5-flash"


def test_arbiter_gemini_config_normalizes_deprecated_latest(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    cfg_path = tmp_path / "config.json"
    cfg_path.write_text(
        json.dumps({"geminiApiKey": "mock-api-key-test-001", "geminiModel": "gemini-flash-lite-latest"}),
        encoding="utf-8",
    )
    monkeypatch.setattr(gemini_arbiter, "CONFIG_FILE", cfg_path)

    cfg = gemini_arbiter.load_gemini_config()
    assert cfg["model"] == "gemini-3.5-flash-lite"
