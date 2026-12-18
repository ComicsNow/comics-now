# Comics Now v5.5.2 (Unreleased)

This release makes reading-list sync fully non-destructive for user content and fixes ambiguous reading order after syncing.

## 🐛 Bug Fixes
- **Reading List Sync Order**: Syncing default reading lists no longer leaves a comic you added yourself sharing the same position as a newly synced comic. Your own additions are moved after the synced issues so the reading order stays well defined; no comics are removed and reading progress is untouched.
- **Admin Overwrite Sync Keeps User Comics**: The admin *overwrite* sync option now refreshes list details and ordering from the default lists without removing comics a user added to their own copy.
- **Admin Prune Sync Protects User Lists**: The admin *prune* sync option now only removes synced copies of default lists that were deleted. Lists users created themselves are never removed. Existing synced copies are detected automatically on upgrade; no manual migration is needed.
- **AI Metadata Cleanup Rules**: Fixed a module load-order issue that silently skipped library cleanup rules (HTML stripping in summaries, genre/tag cleanup, publisher normalization, creator roles) for Gemini-sourced metadata on the running server.

## 📦 Changelog
- `fix(reading-lists)`: resolve duplicate sortOrder between user-added and synced comics
- `test`: bounded model checking of reading-list sync invariants
- `fix(reading-lists)`: overwrite sync merges items instead of deleting user-added comics
- `fix(reading-lists)`: prune deletes only orphaned sync copies via new `sourceListId` provenance (automatic startup migration + backfill)
- `fix(metadata)`: break metadata ↔ gemini normalizer require cycle that left cleanup helpers undefined
