# Solid 60

A 60-day gentle reintroduction to taking care of yourself.

Built for people coming back after a hard year, who've burned out on intense programs, or who've never found a way into fitness that didn't punish them for being human.

## What it is

- 60-day check-in grid
- Daily activity logging (runs, circuits, steps, energy, sleep)
- Progress photos (shrunk to fit your device, optional whole-image blur in the gallery)
- JSON backup & restore — move your challenge to another device
- A real finish line: completion summary and a safe way to start a new cycle
- Mindset reframes — not affirmations, actual cognitive shifts
- A fixed weekly template to plan around
- No accounts. No cloud. Your data stays on your device.

## Running locally

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

## Deploying to Vercel

1. Go to [vercel.com](https://vercel.com) and create a free account
2. Click "Add New Project"
3. Upload this folder or connect your GitHub repo
4. Vercel auto-detects Vite — no configuration needed
5. Click Deploy

Your app will be live at a URL like `solid60.vercel.app`.

## Tech stack

- React 18
- Vite
- Local storage (no backend)

## Roadmap

- V1.5: Supabase auth + cloud sync
- V2: Macro tracking, user accounts, shareable challenge links
