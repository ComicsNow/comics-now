# Comics Now! v5.3.3 Release Notes

**Comics Now! v5.3.3** refines the full-page comic viewer interface so the top bar stays hidden during reading and appears alongside the viewer controls, while keeping the top-right close button always accessible.

---

## ✨ Improvements

* **Full-Page Comic Viewer**:
  * Hidden the top bar by default when viewing a comic in full-page mode for a distraction-free reading experience.
  * Automatically reveals the top bar when full-page viewer controls are triggered and hides it again when controls are dismissed.
  * Kept the top-right close button persistently visible at all times, even when the top bar and controls are hidden.

---

## 🧪 Testing

* **Viewer Controls**:
  * Updated full-page viewer control persistence tests to verify top bar visibility and persistent close button behavior (241/241 Jest suites, 1831/1831 tests passing).
