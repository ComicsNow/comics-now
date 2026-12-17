# Comics Now v5.5.0

This release adds configurable sorting for the **In Progress** library view.

## ✨ New Features
- **Unified Order By Dropdown**: Consolidated sorting into a single **Order by** dropdown across library views (`Last Read (Newest first)`, `Name (A-Z)`, `Published Date`). Defaults to **Last Read** on app open and when switching to **In Progress**, and defaults to **Name (A-Z)** for **Unread** and **Read** filters.

## 🐛 Bug Fixes
- **In Progress Last Read Sorting**: Fixed Last Read timestamp propagation and sorting in folder view and library sync.
- **Offline & Service Worker**: Improved offline startup guards, sync manager resilience, and service worker caching behavior.
- **Viewer Navigation & Continuity**: Fixed end-of-issue/story-arc navigation, continuity jump handling, and offline viewer loading.
- **Smart Lists**: Improved publisher and story-arc matching in smart lists.
