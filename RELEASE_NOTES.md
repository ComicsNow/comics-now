# Comics Now v5.5.3 (Unreleased)

This release makes the app open straight into your publishers when only one library has comics in progress.

## 🐛 Bug Fixes
- **Startup Opens Your Publishers**: When the app opens on **In Progress** and only one server library has comics in progress, it now goes straight to that library's publishers ordered by last read, even if a device library has been added. With two or more libraries in progress, the Libraries screen is still shown.

## 📦 Changelog
- `fix(library)`: ignore device libraries when auto-opening the single in-progress library at startup
