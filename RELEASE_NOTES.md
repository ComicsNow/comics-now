# Comics Now v5.5.2 (Unreleased)

This release fixes ambiguous reading order after syncing default reading lists.

## 🐛 Bug Fixes
- **Reading List Sync Order**: Syncing default reading lists no longer leaves a comic you added yourself sharing the same position as a newly synced comic. Your own additions are moved after the synced issues so the reading order stays well defined; no comics are removed and reading progress is untouched.

## 📦 Changelog
- `fix(reading-lists)`: resolve duplicate sortOrder between user-added and synced comics
- `test`: bounded model checking of reading-list sync invariants
