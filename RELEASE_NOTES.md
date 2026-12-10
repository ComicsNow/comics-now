# Comics Now v5.4.0

This release introduces custom device naming with persistent per-install device identities, lazy streaming CBZ/EPUB client extraction, hardware volume button navigation in fullscreen mode, and smarter startup and e-ink viewer behavior.

## ✨ What's New

### Per-Install Device Identity & Custom Device Naming
- **Custom Device Rename**: Added a **Rename** action in Settings → Registered Devices backed by `PUT /api/v1/device/:deviceId/name` (with ownership validation and a 64-character limit) so you can label each device clearly.
- **Persistent Install Fingerprints**: Replaced canvas-based fingerprinting with a persistent per-install UUID stored in `localStorage`, giving each browser or app installation a stable, collision-free device identity.

### Lazy Streaming CBZ & EPUB Extraction
- Integrated `@zip.js/zip.js` for `Blob`-backed CBZ and EPUB archives on the client, streaming individual pages on demand instead of buffering entire archives into memory.

### Fullscreen Hardware Volume Button Navigation
- Added support for navigating comic pages in fullscreen viewer mode using hardware volume buttons (`VolumeDown` / `AudioVolumeDown` for next page, `VolumeUp` / `AudioVolumeUp` for previous page), designed for e-ink devices like Bigme and Boox as well as Bluetooth page-turners.
- Volume navigation is gated to active fullscreen sessions and ignores key events when focus is inside input or editable elements.

### Startup In-Progress Filter Default
- When comics are currently in progress, launching the app on the root library view now automatically opens in the **In Progress** filter view.
- Preserves explicit user filter selections, active smart filters, and deep-link/query-parameter routes.

## 🔧 What's Fixed & Improved

- **Viewer Page Rendering**: Reused preloaded `Image` elements directly in both local and server comic viewers, removing redundant image cloning and load-wait overhead on page turns.
- **Full-Page Comic Viewer UI**: Added a compact, less intrusive white clock in the topmost left corner and made the top bar hidden by default (revealing with viewer controls) while keeping the top-right close button always visible.
- **Guided View & Speech Bubble Zoom**: Fixed an issue where Western comic pages with zero speech bubbles (such as covers and splash pages) triggered a full-page speech bubble zoom; these pages now stay unzoomed and advance normally.
- **E-Ink Guided View & Cinema Pan**: Tracked guided panel/bubble zoom steps in e-ink mode to trigger an anti-ghosting flash every 5th zoom rather than on every advance; prevented Cinema Pan from auto-replaying on already-viewed spreads and added an e-ink flash on Cinema Pan completion.
- **Library Loading & Filter Counts**: Standardized full library loading and avoided redundant filter count recalculations during filter switches.
