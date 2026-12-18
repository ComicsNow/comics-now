# Comics Now v5.5.3 (Unreleased)

This release makes the app open on your In Progress publishers much faster.

## 🐛 Bug Fixes
- **Faster Startup**: When the library is already cached on your device, the app now shows your In Progress publishers immediately from the cache and refreshes from the server in the background, instead of waiting for the full library download first.
- **Fonts Served Locally**: Fonts are now bundled with Comics Now instead of loading from Google, so the first screen no longer waits on an outside server and text looks right offline.
- **No More Libraries Flash**: The Libraries screen no longer appears briefly before your In Progress publishers when the app opens.

## 📦 Changelog
- `perf(startup)`: navigate from the cached library without waiting for the server refresh
- `perf(startup)`: self-host fonts instead of render-blocking Google Fonts
- `perf(startup)`: overlap independent startup steps and read the cached library earlier
- `fix(startup)`: keep placeholders until the first screen is chosen instead of flashing Libraries
