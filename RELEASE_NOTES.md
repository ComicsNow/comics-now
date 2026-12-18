# Comics Now v5.5.3 (Unreleased)

This release makes the app open straight into your In Progress publishers, and faster.

## 🐛 Bug Fixes
- **Startup Opens Your Publishers**: When the app opens on **In Progress** and only one server library has comics in progress, it now goes straight to that library's publishers ordered by last read, even if a device library has been added. With two or more libraries in progress, the Libraries screen is still shown.
- **Faster Startup**: When the library is already cached on your device, the app now shows your In Progress publishers immediately from the cache and refreshes from the server in the background, instead of waiting for the full library download first.

## 📦 Changelog
- `fix(library)`: ignore device libraries when auto-opening the single in-progress library at startup
- `perf(startup)`: navigate from the cached library without waiting for the server refresh
