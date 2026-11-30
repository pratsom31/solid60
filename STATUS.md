# Status

Updated 2026-11-30. Web app verified at `0abf743` (see `VERDICT.md`); `npm test` 17/17, `npm run build` passes, checked in a real browser on `vite preview`.

## Works

- Full flow: welcome → onboarding (name required, goal optional) → main app, on empty and on existing data.
- Check-ins, steps/energy/sleep/RHR, notes and progress photos save and survive a reload.
- Photos are downscaled (~1080px JPEG), stored under their own per-day key, and gallery labels use local calendar dates. Legacy embedded photos migrate on load without losing check-ins or notes.
- Storage failures are honest: a full device shows an error toast and never a fake "saved".
- JSON backup & restore, from the Info tab and from the welcome screen (restores onto a new device).
- Local-date day counting; day 61+ shows a completion summary, and "start new cycle" archives totals while removing only Solid 60-owned keys.
- Numeric inputs are clamped; the daily mindset message is stable for the day.
- Self-contained static build with relative asset paths, deployable to any static host at any path.

## Gap to daily use

- Not verified on a phone viewport, Android WebView or iOS Safari, and camera capture hasn't been tested from the installed app.
- Not hosted yet; only `vite preview` has been exercised.
- No accounts or cloud sync yet — data lives in one browser on one device, so a backup file is the only way to move it.
- Can't edit a past day from the 60-day grid.

## Next 3 actions

1. **Android APK (Capacitor):** scaffold the Android project and build a debug APK so the app installs and opens natively.
2. **Google + email accounts:** Firebase Auth plus Firestore sync for daily logs (photos stay on-device), with local-only mode kept working.
3. **Phone test:** install the APK on a real phone and exercise onboarding, logging, photo capture and backup/restore there.
