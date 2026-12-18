# Comics Now v5.5.2 (Unreleased)

This release stops the admin overwrite sync from removing user-added comics and fixes ambiguous reading order after syncing.

## 🐛 Bug Fixes
- **Reading List Sync Order**: Syncing default reading lists no longer leaves a comic you added yourself sharing the same position as a newly synced comic. Your own additions are moved after the synced issues so the reading order stays well defined; no comics are removed and reading progress is untouched.
- **Admin Overwrite Sync Keeps User Comics**: The admin *overwrite* sync option now refreshes list details and ordering from the default lists without removing comics a user added to their own copy.

## 📦 Changelog
- `fix(reading-lists)`: resolve duplicate sortOrder between user-added and synced comics
- `test`: bounded model checking of reading-list sync invariants
- `fix(reading-lists)`: overwrite sync merges items instead of deleting user-added comics
