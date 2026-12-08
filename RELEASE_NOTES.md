# Comics Now! v5.3.2 Release Notes

**Comics Now! v5.3.2** prevents unwanted e-ink auto-refresh flashes during in-page zoom interactions.

---

## 🔧 Bug Fixes

* **E-Ink Viewer**:
  * Suppressed e-ink auto-refresh (`triggerEinkFlash`) when pressing a panel, using speech bubble zoom, or using double-tap zoom, keeping auto-refresh reserved for page turns.
* **Testing**:
  * Added regression tests covering e-ink auto-refresh suppression during zoom actions (241/241 Jest suites, 1831/1831 tests passing).

---

# Comics Now! v5.3.1 Release Notes

**Comics Now! v5.3.1** delivers comprehensive security hardening, Cloudflare/Service-Worker authentication fixes, and reliability improvements across the web app, tagger service, and MCP server.

---

## 🔒 Security & Authentication

* **Cloudflare & Service-Worker Auth**:
  * Updated the Service Worker to avoid caching or intercepting authenticated API/navigation requests in ways that conflict with Cloudflare Access / session cookies, and hardened viewer opener auth handling.
  * Strengthened trusted-IP and authentication middleware checks across admin and user routes.
* **SSRF & URL Safety**:
  * Added centralized URL safety validation (`url-safety.js`) for cover proxy and metadata extraction endpoints to block private/loopback/link-local network targets and unsafe redirects.
* **Access Control & Input Validation**:
  * Hardened user management, reading list CRUD/ordering, story-arc routes, library folder browsing, reading progress, and page-streaming endpoints against unauthorized access, path traversal, and malformed input.
  * Hardened Tagger Flask blueprints, config handling, and MCP server `call_api` guards against unsafe inputs and unauthorized operations.
* **XSS & Safe DOM Rendering**:
  * Replaced unsafe HTML interpolation with escaped/safe DOM rendering in the web UI and Tagger web templates.

---

## 🔧 Bug Fixes & Reliability

* **Database & Archive Handling**:
  * Improved SQLite connection/transaction handling and extracted safer ZIP/archive reader helpers for comic and PDF/EPUB page extraction.
* **Tagger & Continuity**:
  * Fixed edge cases in Tagger batch tagging, continuity crawling/matching, collection completeness, and scan log/scheduler routes.
* **Frontend & Metadata**:
  * Fixed minor issues in story-arc viewer navigation, Gemini tagger/defaults handling, and publisher logo/settings routes.

---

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
