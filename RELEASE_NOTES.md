# Comics Now v5.5.3 (Unreleased)

This release makes the app open on your In Progress publishers much faster.

## 🐛 Bug Fixes
- **Faster Startup**: When the library is already cached on your device, the app now shows your In Progress publishers immediately from the cache and refreshes from the server in the background, instead of waiting for the full library download first.
- **Fonts Served Locally**: Fonts are now bundled with Comics Now instead of loading from Google, so the first screen no longer waits on an outside server and text looks right offline.
- **No More Libraries Flash**: The Libraries screen no longer appears briefly before your In Progress publishers when the app opens.
- **Smaller Downloads**: The server now compresses the library, app code and pages, so first opens and library refreshes transfer far less data, especially on mobile connections.
- **Quieter Startup**: Reading lists saved for offline use are now downloaded again only when their comics, order or reading progress changed, instead of all of them on every start.
- **Faster Opens on Poor Connections**: When the server does not answer, the app now opens from its saved copy after about a second instead of waiting several seconds.

## 📦 Changelog
- `perf(startup)`: navigate from the cached library without waiting for the server refresh
- `perf(startup)`: self-host fonts instead of render-blocking Google Fonts
- `perf(startup)`: overlap independent startup steps and read the cached library earlier
- `fix(startup)`: keep placeholders until the first screen is chosen instead of flashing Libraries
- `perf(server)`: gzip/brotli text responses, leaving event streams, range requests and comic files untouched
- `perf(reading-lists)`: skip unchanged lists when saving details for offline use
- `perf(pwa)`: fall back to the saved page after 1s and serve the precached JSZip without a network wait
