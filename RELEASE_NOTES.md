# Comics Now! v5.2.0 Release Notes

**Comics Now! v5.2.0** expands interactive metadata search, automated tagging, and MCP tools with four new metadata providers (**MangaDex**, **Hardcover**, **Open Library**, and **Bédéthèque / BDGest**), wires up the Story Arcs auto-sync scheduler, and updates the default Gemini AI model.

---

## ✨ New Features & Improvements

* **Expanded Metadata Sources (Interactive Search, Automated Tagger & MCP)**:
  * **MangaDex (`src-mangadex`)**: Added public REST API v5 integration with native release-year filtering, batched per-volume cover art lookup (`uploads.mangadex.org`), English/Romaji/Japanese alt-title matching, and structured author/artist role mapping (no API key required).
  * **Hardcover (`src-hardcover`)**: Added GraphQL v1 integration with AES-256-GCM encrypted Bearer token storage (`hardcoverApiKey` / `HARDCOVER_API_KEY`), ISBN-10/13 and release-year filtering, per-edition cover art and page count selection, and structured creator/series credits.
  * **Open Library (`src-openlibrary`)**: Added public REST search integration with ISBN, year, and author filtering, cover art resolution via `covers.openlibrary.org`, and cached `/works/*.json` synopsis hydration (no API key required).
  * **Bédéthèque / BDGest (`src-bedetheque`)**: Added Franco-Belgian and European comic album discovery with polite domain rate limiting, `"Last, First"` creator normalization, French-to-English genre mapping, and preservation of original BD publishers (`Dargaud`, `Dupuis`, `Le Lombard`, `Casterman`, `Delcourt`, `Soleil`, `Glénat`, etc.) during multi-source scoring and synthesis.
  * **Interactive Search & MCP Enhancements**: Exposed Year and Issue/Volume filter fields for compatible external providers in the Comic Details search modal, added cover proxy CDN allowlisting for all four new providers, updated Tag Comics Now! settings with source toggles and the Hardcover API token field, and extended the MCP `external_metadata_search` tool with `year` and `issue_number` parameters.
* **Multi-Source Merging & Continuity Alignment**:
  * Added ISBN-10/13 fast-path matching and `alt_titles` cross-language similarity grouping during multi-source candidate consolidation, plus `Tome` volume parsing and collected issue-range matching in the 3-Gate Continuity Matcher.
* **Story Arcs Auto-Sync Scheduler**:
  * Added a background scheduler that checks hourly whether a Story Arcs (ReadingOrders.com) delta sync is due based on the configured **Auto-Sync Schedule (Days)** (`0` = disabled) and **Ingestion Mode**, using the crawler's persisted last sync timestamp so service restarts do not trigger redundant crawls.
  * Added a dedicated `POST /api/v1/settings/story-arcs` endpoint so saving Story Arcs schedule settings re-arms the scheduler immediately without resetting unrelated general settings.
* **Settings UI Cleanup**:
  * Removed obsolete reading-orders DOM bindings and dead settings modal handlers from the frontend while preserving the shared `lastSyncTime` formatter.
* **Gemini Cover Matching & Fallback Resilience**:
  * Locked Gemini cover/image matching to `thinkingLevel: 'minimal'` for faster 1-to-N matching while preserving the user-configured thinking level for multi-provider metadata synthesis.
  * Added automatic fallback to the next available Gemini model from `v1beta/models` on `400`/`404`/`429`/`503` responses, with clean fallback to Python `pHash` matching and original threshold restoration when Gemini is unavailable.
  * Added a `gemini-decision-1` (`noul`) tie-breaker in the 3-Gate Continuity Matcher for ambiguous continuity/title matches, with graceful deterministic fallback when the arbiter is unavailable or disabled.

---

## 🐛 Bug Fixes

* **Gemini Batch Tagging & Cover Arbiter Model**:
  * Updated the default Gemini model to `gemini-3.5-flash-lite` and normalized deprecated `gemini-flash-lite-latest` model identifiers in continuity configuration loading to prevent `404 NOT_FOUND` errors from the Gemini API.
* **Dynamic Tagging Threshold Summary**:
  * Updated the Sources & AI settings threshold breakdown (`Skip` / `Queue Review` / `Auto-Tag`) to dynamically reflect the loaded and edited `Auto-Tag` and `Review Confirmation` threshold values.

---

## ⬆️ Upgrade Notes

* **Hardcover API Token (Optional)**: Configure your Hardcover Bearer token under **Tag Comics Now! -> Settings -> Tier 2 Credentials** (or via `HARDCOVER_API_KEY`). Tokens are encrypted at rest using AES-256-GCM; when blank, Hardcover is skipped automatically without errors during scans.
* **No Destructive Changes**: Existing SQLite databases, reading lists, and user reading progress are fully preserved.
