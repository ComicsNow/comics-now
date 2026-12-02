# Comics Now! v5.3.0 Release Notes

**Comics Now! v5.3.0** improves Gemini AI cover matching and continuity tie-breaking resilience.

---

## ✨ New Features & Improvements

* **Gemini Cover Matching & Fallback Resilience**:
  * Locked Gemini cover/image matching to `thinkingLevel: 'minimal'` for faster 1-to-N matching while preserving the user-configured thinking level for multi-provider metadata synthesis.
  * Added automatic 3-tier fallback to the next available Gemini model from `v1beta/models` on `400`/`404`/`429`/`503` responses, with clean fallback to Python `pHash` matching and original threshold restoration when Gemini is unavailable.
* **Continuity Tie-Breaker (`gemini-decision-1`)**:
  * Added a `gemini-decision-1` tie-breaker in the 3-Gate Continuity Matcher for ambiguous continuity and title matches, with graceful deterministic fallback when the arbiter is unavailable or disabled.

---

## ⬆️ Upgrade Notes

* **No Destructive Changes**: Existing SQLite databases, reading lists, and user reading progress are fully preserved.
