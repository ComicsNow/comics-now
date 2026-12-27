# Comics Now! API Documentation

This document provides a technical overview of the REST API for Comics Now! All endpoints are prefixed with `/api/v1`.

## Authentication

Comics Now! uses role-based authentication. Most endpoints require a valid user session. Admin endpoints require an `admin` role.

### Public Auth & Health
- **GET `/health`**: Unauthenticated `no-store` connectivity probe (`{ status: 'ok', timestamp }`) used by the offline PWA self-healing check.
- **GET `/user/me`**: Returns the current user's profile and authentication status.

---

## Library & Browsing

### `GET /comics`
Returns the complete library accessible to the current user, grouped by publisher and series.

### `GET /search`
**Query Params:** `query` (search term), `field` (`all` | `title` | `series` | `publisher` | `character`, default `all`)
Returns a flat list of comics matching the query within the selected `field`, filtered by user access and sorted by multi-tier relevance (exact match $\rightarrow$ prefix match $\rightarrow$ whole-word match $\rightarrow$ series/title match $\rightarrow$ metadata/synopsis match) before alphabetical tie-breaking.

### `GET /folders/:path`
**Path:** Base64 encoded physical path or `root`.
Returns the contents of a directory (folders and comics) for Folder Mode browsing.

---

## Reader & Content

### `GET /comics/:id/guided-view`
Returns the JSON sidecar containing panel and speech bubble coordinates for the specified comic (machine-detected or editor-authored). Supports `ETag` revalidation (returns `304 Not Modified` when unchanged), so coordinate updates are picked up immediately.

### `GET /comics/pages`
**Query Params:** `path` (Base64 encoded)
Returns an array of image filenames for the comic at the specified path.

### `GET /comics/pages/image`
**Query Params:** `path` (Base64), `page` (filename)
Serves the raw image buffer for a specific page. Supports caching.

### `GET /comics/download`
**Query Params:** `path` (Base64)
Downloads the full comic archive. Supports `Range` requests for partial downloads.

---

## Progress & Sync

### `GET /sync/check/:comicId`
**Query Params:** `deviceId`
Checks if there is newer reading progress available from other devices for this comic.

### `POST /sync/update`
**Body:** `{ comicId, deviceId, lastReadPage }`
Updates the reading progress for a specific device and syncs it to the user's global status.

### `POST /comics/status`
**Body:** `{ comicId, status }` (`status` is 'read' or 'unread')
Manually marks a comic as read or unread for the current user.

### `POST /series/status`
**Body:** `{ publisher, series, status, rootFolder? }`
Bulk updates the status of all comics in a series.

---

## Devices

### `POST /device/register`
Registers a new device for the user.

### `GET /devices`
Returns a list of all devices registered to the current user.

### `DELETE /devices/:deviceId`
Removes a registered device.

### `GET /sync/devices/:comicId`
Fetches synchronization info for all devices for a specific comic.

---

## Reading Preferences

Per-user and per-comic reading mode toggles. Note: Guided navigation preferences (Guided Mode, Bubble Mode, Hot Zoom) are handled client-side via Local Storage and no longer have server-side endpoints.

### Manga Mode (Right-to-Left)
- **GET `/manga-mode-preference`**: Returns the library-level manga mode preference for the user.
- **POST `/comics/manga-mode`**
  - **Body:** `{ comicId, mangaMode }` (boolean)
- **POST `/comics/set-all-manga-mode`**: Set bulk Manga mode preference.
  - **Body (Optional):** `{ mangaMode, preferenceType, targetId }`. If `preferenceType` ('comic', 'series', 'publisher', 'library') and `targetId` are provided, sets at that level. Otherwise, sets for the entire library.

### Continuous Mode (Vertical Scroll)
- **GET `/continuous-mode-preference`**: Returns the user's default continuous mode preference.
- **POST `/continuous-mode-preference`**
  - **Body:** `{ continuousMode }` (boolean)
- **POST `/comics/continuous-mode`**
  - **Body:** `{ comicId, continuousMode }` (boolean)
- **POST `/comics/set-all-continuous-mode`**: Wipes per-comic overrides and sets the default for the entire library.
  - **Body:** `{ continuousMode }` (boolean)

### Global Library Preferences
- **GET `/user/library-preferences`**: Returns the user's global library preferences.
- **POST `/user/library-preferences`**: Updates the user's global library preferences.

---

## Reading Lists

### `GET /reading-lists`
Returns all reading lists for the current user with progress statistics.

### `POST /reading-lists`
**Body:** `{ name, description, comicIds? }`
Creates a new reading list.

### `PUT /reading-lists/reorder`
**Body:** `{ listOrder }` (Array of list IDs)
Updates the global ordering of all reading lists.

### `GET /reading-lists/:id`
Returns detailed information and all comic items for a specific list.

### `GET /reading-lists/next/:comicId`
Returns `{ choices }`: for each of your lists that continues after this comic, your place in it and the next comic. Comics missing from the library are skipped.

### `PUT /reading-lists/:id`
Updates the name and description of a reading list.

### `DELETE /reading-lists/:id`
Deletes a reading list.

### `POST /reading-lists/:id/comics`
**Body:** `{ comicIds }`
Adds comics to a reading list.

### `DELETE /reading-lists/:id/comics`
**Body:** `{ comicIds }`
Removes comics from a reading list.

### `PUT /reading-lists/:id/reorder`
**Body:** `{ comicOrder }` (Array of comic IDs)
Updates the reading order within a specific list.

### `POST /reading-lists/:id/mark-read`
Marks all comics within the specific reading list as read.

### `POST /reading-lists/export` / `POST /reading-lists/import`
Handles JSON-based export/import of reading list definitions.

### Bulk Operations
- **POST `/reading-lists/bulk`**: Creates multiple reading lists at once.
  - **Body:** `{ lists: [{ name, description?, comicIds? }], syncToAll? }` (`syncToAll` requires admin)
- **POST `/reading-lists/delete-bulk`**: Deletes multiple reading lists by ID or name.
  - **Body:** `{ listIds?, names?, globally? }` (`globally` requires admin)
- **POST `/reading-lists/bulk-add-comics`**: Adds comics across multiple lists.
  - **Body:** `{ operations: [{ listId, comicIds }] }` or `{ listIds, comicIds }`
- **POST `/reading-lists/bulk-remove-comics`**: Removes comics across multiple lists (same body shapes as bulk-add).
- **POST `/reading-lists/mark-read-bulk`**: Marks all comics in the given lists as read.
  - **Body:** `{ listIds, read? }` (`read` defaults to `true`)
- **POST `/reading-lists/sync-defaults`**: Ensures the built-in default reading lists exist for the current user.
- **POST `/admin/reading-lists/sync-to-all`**: Syncs the default reading lists to every registered user (admin only).
  - **Body:** `{ overwrite?, prune? }`
- **POST `/admin/reading-lists/delete-globally`**: Deletes a reading list by name or ID for all users (admin only).
  - **Body:** `{ name?, listId? }`

---

## Metadata (ComicVine)

### `GET /comics/info`
**Query Params:** `path` (Base64)
Returns the stored metadata (ComicInfo.xml contents) for a comic.

### `GET /search/comicvine`
**Query Params:** `query`
Performs a live search on ComicVine for volumes or issues.

### `GET /search/external`
**Query Params:** `source` (source ID, default `all`), `query`
Searches external metadata sources through the Tag Comics Now! service; configured credentials (ComicVine, Google Books, Metron) are applied server-side.

### `GET /comicvine/volume/:id` / `GET /comicvine/issue/:id`
Fetches detailed metadata and creator credits for a specific ComicVine resource.

### `GET /comicvine/volume/:volumeId/issues`
Lists all issues in a ComicVine volume.

### `POST /metadata/synthesize`
**Body:** `{ sources: Array, filename?, existingMeta? }` (requires $\ge 2$ candidate sources)
Synthesizes unified ComicInfo metadata across multiple staged candidates. Uses Google Gemini AI when enabled and within daily quota, or deterministic field-priority and union merging (`synthesizeMetadataDeterministic`) when Gemini is disabled or unconfigured.

### `POST /metadata/extract-from-url`
**Body:** `{ url, comicId?, filename?, apply?, storage? }`
Extracts structured ComicInfo metadata from a comic web page URL (via Jina Reader + Google Gemini AI) and optionally applies it to `comicId`.

---

## Administration (Admin Only)

### User Management
- **GET `/users`**: List all registered users.
- **GET `/users/:userId/access`**: Get a user's hierarchical access permissions.
- **POST `/users/:userId/access`**: Update a user's access permissions for specific publishers or series.
- **GET `/users/:userId/stats`**: Per-user reading stats (opened/completed/in-progress, active days, per-day activity, recent activity). **Query Params:** `days` (window in days, default 30).
- **GET `/library-tree`**: Returns the full publisher/series hierarchy for access management.

### Impersonation
Guards judge the real admin identity, not the impersonated user.
- **GET `/admin/impersonate/status`**: Returns the current impersonation state (drives the app-wide banner).
- **POST `/admin/impersonate/:userId`**: Starts impersonating a non-admin user (sets a signed cookie; start and stop are audited).
- **POST `/admin/impersonate/stop`**: Stops impersonating and clears the impersonation cookie.
- **GET `/admin/impersonate/audit`**: Returns the recent impersonation audit trail (latest 100 entries).

### Library Management
- **POST `/scan`**: Triggers a library scan for new files.
- **GET `/admin/libraries`**: List root library folders.
- **POST `/admin/libraries`**: Add a new root library folder.
- **DELETE `/admin/libraries`**: Remove a root library folder.
- **GET `/comics-directories`**: Lists accessible local directories.
- **POST `/rename-cbz`**: Renames a single comic archive.
- **GET `/rename/stream`**: SSE stream for rename operations.
- **POST `/rename/clear`**: Clears the rename operation output log.
- **POST `/move-comics`**: Bulk moves or restructures comics.
- **GET `/move/stream`**: SSE stream for move operations.
- **POST `/move/clear`**: Clears the move operation output log.
- **GET `/operation-errors`**: Combined error log from rename and move operations, newest first.
- **POST `/comics/info`**: Saves metadata for a comic (`?path=`, Base64): updates the database and writes `ComicInfo.xml` back into the archive (skipped in Folder Mode).
- **POST `/admin/metadata/migrate`**: Migrates metadata between formats/storage.

### Automation (Tag Comics Now! & ML)
- **POST `/tag-comics-now/run`**: Starts the automated metadata tagging process.
- **GET `/tag-comics-now/schedule`**: Returns current automation schedule.
- **POST `/tag-comics-now/schedule`**: Updates the automation schedule.
- **GET `/tag-comics-now/pending`**: Returns the current match awaiting manual review.
- **GET `/tag-comics-now/preview`**: Returns preview data for tagging.
- **POST `/tag-comics-now/apply`**: Applies a selected metadata match to a comic.
- **POST `/tag-comics-now/skip`**: Skips the current pending match.
- **POST `/tag-comics-now/match-covers`**: Initiates cover matching process.
- **GET `/tag-comics-now/sources`**: Lists the available metadata sources and which are enabled.
- **GET `/tag-comics-now/scope-counts`**: Returns scan-scope counts (e.g. unmatched).
- **POST `/tag-comics-now/cancel`**: Cancels the running tagging scan.
- **POST `/tag-comics-now/search`**: Searches a metadata source directly.
  - **Body:** `{ source, query }`
- **GET `/tag-comics-now/pending-details`**: Returns detailed match information for the pending match under review.
- **GET `/tag-comics-now/scan-logs`** / **GET `/tag-comics-now/scan-logs/:id`**: Lists scan history / returns a single scan log.
- **POST `/tag-comics-now/clear-history`**: Clears the enhanced tracking history.
- **GET `/tag-comics-now/logs`**: Returns the in-memory tagger log buffer.
- **GET `/tag-comics-now/naming-rules`** / **POST `/tag-comics-now/naming-rules`**: Gets/updates the filename naming rules.
- **GET `/tag-comics-now/folder-rules`** / **POST `/tag-comics-now/folder-rules`**: Gets/updates the folder hierarchy rules.
- **POST `/tag-comics-now/naming-preview`** / **POST `/tag-comics-now/folder-preview`**: Previews the resulting filename/folder path for given metadata and rules.
- **POST `/guided/run`**: Starts the machine learning scan for panel detection.
- **POST `/guided/run-scope`**: Starts ML scan restricted to specific items.
- **POST `/guided/cancel`**: Cancels the whole guided queue.
- **POST `/guided/cancel-current`**: Skips only the comic currently being processed.
- **GET `/guided/status`**: Returns the status of the Guided Reader background worker.
- **GET `/guided/settings`** / **POST `/guided/settings`**: Gets/updates guided-view automation settings (auto-on-add and scan schedule).
- **GET `/guided/logs`** / **POST `/guided/logs/clear`**: Returns/clears the guided worker log buffer.

### AI Metadata (Gemini)
- **GET `/gemini/config`**: Returns the Gemini integration settings.
- **POST `/gemini/config`**: Updates Gemini settings (API key, model, cover matching, daily cap, terms acceptance).
- **GET `/gemini/models`**: Lists the available Gemini Flash-Lite models.
- Legacy aliases for the browser extension are also served under `/api/v1/_ext/gemini/*` and `/api/v1/_ext/cover-match/config`.

### MCP Tools
Used by the bundled MCP server for AI-assisted guided-view authoring and metadata tagging.
- **GET `/comics/:id/guided-pages`**: Lists a comic's page names and guided-view status.
- **GET `/comics/:id/page-image`**: Streams one native-resolution page image (`?page=`).
- **POST `/comics/:id/guided-view`**: Writes an AI-authored guided-view sidecar.
  - **Body:** `{ type, pages, coords? }` (`coords`: `normalized` (default) or `absolute`)
- **POST `/comics/tags/batch`**: Reads stored metadata for multiple comics.
  - **Body:** `{ comicIds }`
- **GET `/comics/:id/tags`**: Reads the current metadata for a comic.
- **POST `/comics/tags/bulk`**: Writes ComicInfo metadata for many comics.
  - **Body:** `{ items: [{ comicId, fields, storage? }] }` or `{ comicIds, fields, storage? }` (`storage`: `sidecar` | `archive` | `db`)
- **POST `/comics/:id/tags`**: Writes ComicInfo metadata for a comic.
  - **Body:** `{ fields, storage? }`

### Story Arcs & Continuity (ReadingOrders.com)
- **GET `/api/v1/story-arcs`**: Returns all indexed story arcs with library completeness metrics (`ownedCount`, `missingCount`, `totalIssues`, `completenessPercent`).
  - **Query:** `?publisher=Marvel+Comics` (optional)
- **GET `/api/v1/story-arcs/:arcId`**: Returns full story arc details, ordered reading sequence, collected edition volumes, and local library matches.
- **GET `/api/v1/story-arcs/continuity/lookup`**: Looks up story arc membership and next-issue continuity for a series and issue number.
  - **Query:** `?series=Civil+War&issue=1`
- **GET `/api/v1/story-arcs/continuity/next/:comicId`**: Returns the next chronological issue in the arc for the reader continuity prompt.
- **GET `/api/v1/story-arcs/sync/status`**: Returns the current status of the ReadingOrders crawler runner.
- **POST `/api/v1/story-arcs/sync`**: *(Admin Only)* Triggers an autonomous delta sync with rate limiting and ETag 304 conditional validation.
  - **Body:** `{ mode?: "both" | "issues" | "collected", force?: boolean }`

### System
- **GET `/settings`**: Retrieves global server settings.
- **POST `/settings`**: Updates global settings (ComicVine API key, scan interval).
- **GET `/logs`**: Returns system event logs.
- **GET `/tag-comics-now/stream`** / **GET `/guided/stream`**: Server-Sent Events (SSE) streams for real-time operation logs.
