# Comics Now! v5.1.4 Release Notes

**Comics Now! v5.1.4** wires up the Story Arcs auto-sync scheduler so ReadingOrders.com continuity data updates automatically on the configured schedule, and removes obsolete Story Arcs settings UI wiring.

---

## ✨ New Features & Improvements

* **Story Arcs Auto-Sync Scheduler**:
  * Added a background scheduler that checks hourly whether a Story Arcs (ReadingOrders.com) delta sync is due based on the configured **Auto-Sync Schedule (Days)** (`0` = disabled) and **Ingestion Mode**, using the crawler's persisted last sync timestamp so service restarts do not trigger redundant crawls.
  * Added a dedicated `POST /api/v1/settings/story-arcs` endpoint so saving Story Arcs schedule settings re-arms the scheduler immediately without resetting unrelated general settings.
* **Settings UI Cleanup**:
  * Removed obsolete reading-orders DOM bindings and dead settings modal handlers from the frontend while preserving the shared `lastSyncTime` formatter.

---

## 🐛 Bug Fixes

* **Gemini Batch Tagging & Cover Arbiter Model**:
  * Updated the default Gemini model to `gemini-3.5-flash-lite` and normalized deprecated `gemini-flash-lite-latest` model identifiers in continuity configuration loading to prevent `404 NOT_FOUND` errors from the Gemini API.
* **Dynamic Tagging Threshold Summary**:
  * Updated the Sources & AI settings threshold breakdown (`Skip` / `Queue Review` / `Auto-Tag`) to dynamically reflect the loaded and edited `Auto-Tag` and `Review Confirmation` threshold values.
