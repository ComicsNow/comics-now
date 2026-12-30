# Comics Now v5.6.0

This release adds multi-list continuation prompts when finishing a comic, improves e-ink display comfort, and updates metadata scraping for current external book and catalog pages.

## ✨ What's New
- **Reading List Continuation Picker**: Added `GET /reading-lists/next/:comicId` so finishing a comic that belongs to multiple reading lists automatically follows the list you opened it from, or asks which list you want to continue.
- **Softer E-Ink Refresh & Stepped Panning**: Screen refreshes on e-ink devices now use a single brief white blink instead of flashing black, and wide-page panning holds discrete still positions instead of sliding continuously.
- **Choose Matching Sources**: When a match on the Tag Comics Now! Matches tab combines several sources, each source now shows its own cover, details and page link. Untick any that does not match and its details are left out, using Gemini or the standard rules to combine the rest.

## 🐛 Bug Fixes
- **External Metadata Scraping**: Updated external source parsers for names, roles, titles, descriptions, publishers, dates, duplicate authors, and series pages. Study guides are now deprioritized with a fallback title search when only guides are found, and creator names extracted from descriptions must start with a capital letter.
