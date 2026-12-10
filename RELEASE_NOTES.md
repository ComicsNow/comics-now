# Comics Now v5.4.1

This patch release resolves transitive dependency security advisories in `css-what` without changing application behavior.

## 🔒 Security Fixes
- **css-what Dependency Override**: Added an npm override forcing `css-what >= 8.1.0` (resolved at `8.1.0` via `cheerio` / `css-select` / `cheerio-select`) and regenerated `package-lock.json` to patch Dependabot alerts #62, #63, and #64.

## 🧪 Verification
- **Jest Test Suite**: All 249 test suites (1,887 tests) passed.
