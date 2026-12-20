# Comics Now v5.5.4

This release fixes all-sources metadata searches failing prematurely.

## 🐛 Bug Fixes
- **All-Sources Metadata Search**: Bypassed the Service Worker's 2.5s API timeout for `/api/v1/search/` routes and improved backend search timeout/fast-fail handling so multi-source searches no longer abort prematurely.

## 📦 Changelog
- `fix(search)`: bypass Service Worker timeout on `/api/v1/search/` and harden multi-source search timeouts
