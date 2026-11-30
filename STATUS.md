# Status

Audit date: 2026-11-29. Method: read `src/App.jsx` (539 lines) and all config end to end, `npm run build` (passes, 54 KB gzip), served `vite preview` and clicked through every tab in a real browser, including reload-persistence checks against existing local data.

## Works

- Full flow runs: welcome → 2-step onboarding (name required, goal optional) → main app. No crashes on empty state; JSON parse errors in storage fall back cleanly.
- Data persists across reloads and sessions (verified live: localStorage `solid60_data` / `solid60_start` / `solid60_user` survive a reload; an existing challenge started 2026-09-20 still loads).
- Today tab: 4 toggle check-ins with toast, 4 numeric fields (steps/energy/sleep/RHR), notes — all saved on every change.
- 60-day grid renders correctly from the start date, with today highlighted and run dots.
- Photos: picker, preview, blur toggle, per-day save, gallery view.
- Mindset (12 reframes), weekly template, info/stats screens all render.
- Honest data warning shown once on first entry, plus a permanent warning in the Info tab.
- Build artifact is a self-contained static site; deployable as-is to any static host at a root path.

## Gap to daily use

1. **Silent data loss from photos (critical).** Photos are stored as full-resolution base64 data URLs inside `solid60_data` (App.jsx:124). One phone photo is 2–5 MB; localStorage quota is ~5–10 MB total. After 1–3 photos, `save()` (App.jsx:46-48) hits QuotaExceededError, swallows it in an empty `catch`, and the UI still toasts "Photo saved". Worse: because every keystroke re-saves the whole data object, once photos exist, **all** logging silently stops persisting while the app looks fine. This will hit a daily user in week one.
2. **No export/import or recovery path.** The Info tab correctly warns data can vanish, but offers no backup. The only data action in the app is "Reset challenge data" — which calls `localStorage.clear()` (App.jsx:468), wiping *every* key on the origin, not just Solid 60's four.
3. **Wrong dates near midnight.** `todayKey()` and grid keys use UTC (`toISOString().split("T")[0]`, App.jsx:49,137), but day counting uses local `Date.now()` — in European timezones, check-ins between 00:00–01:00 land on the wrong day.
4. **No completion state.** After day 60, `dayNum()` clamps (App.jsx:52) so the app shows "Day 60 of 60, 100%" forever — verified live with a real 70-day-old challenge. No finish screen, no summary, no way to start a new cycle except wiping everything.
5. **Can't edit past days.** Grid tiles aren't clickable; yesterday's missed check-in or typo is permanent.
6. **README overclaims.** "Progress photos with face blur" — the blur is a CSS `blur(18px)` over the *entire* image at display time (App.jsx:387,483), not face detection; the unblurred original is what's stored. "Weekly schedule tracker" is a hardcoded, non-editable list.
7. **No input validation** (confirmed live): steps accepts −50, energy accepts 999, sleep accepts 3.700000047683716.
8. **"Today's message" isn't daily.** `mindsetIdx` is random per page load (App.jsx:69), so the featured reframe changes on every reload.
9. Performance degradation after photos: every keystroke `JSON.stringify`s the entire data blob including multi-MB images.
10. Not installable as a PWA (no manifest/service worker) despite mobile meta tags; fine in-browser on a phone viewport (layout is a 480px column) but no add-to-home-screen polish.

## Next 3 actions

1. **Fix photo storage before anything else:** downscale to ~1080px JPEG via canvas before saving, store under a separate storage key per day, and make `save()` surface failures (error toast, no fake "saved"). This removes the silent-total-data-loss path.
2. **Add export/import:** one-tap JSON download of all four keys in the Info tab, plus a restore picker. Cheapest possible insurance for device-only data; also enables moving to a phone.
3. **Fix dates and add an ending:** use local calendar dates for `todayKey()`/grid keys, and replace the day-60 clamp with a completion screen (totals + photos + export prompt + "start new cycle").
