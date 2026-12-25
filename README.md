# Pipshift

Tactical hex dice strategy played on a looping 9 by 9 cylindrical board, built with TypeScript, SVG, and Cloudflare Workers (SQLite Durable Objects with WebSocket Hibernation).

- **Live Game:** `https://pipshift.absolutelybill.workers.dev`
- **Modes:** vs. AI (`Easy`, `Medium`, `Hard`), Local 2-Player pass-and-play, and real-time Online multiplayer via shareable room links.

## Highlights

- **Exact 25-pip strategy mechanics:** Nine active dice plus one spare per player (`1-2-3-4-5-4-3-2-1`). Every move slides the exact pip count with cylindrical left/right wraparound, top/bottom rail bounces, push chains, adjacent pip shifts, central Split Core (`E5`) splitting, and automatic/interactive pip reassignment after captures.
- **Original bright aesthetic:** High-contrast Tangerine vs. Violet palette with non-color shape markers (circle vs. diamond), Aqua-Cyan Split Core, and interactive trajectory previews.
- **Serverless real-time multiplayer:** Each online room runs inside its own SQLite-backed Cloudflare Durable Object with WebSocket Hibernation, auto-reconnection tokens, spectator view, resign/rematch voting, and 24-hour idle cleanup alarms.

## Local Development

```bash
npm install
npm run types      # Regenerate worker-configuration.d.ts after wrangler.jsonc changes
npm run check      # Build client bundle, type-check, and run Vitest tests
npm run dev        # Run local Worker + Durable Object server
```

## Deployment

```bash
npm run deploy     # Build client bundle and deploy to Cloudflare Workers
```

*Inspired by the mechanics of Tom Kruszewski's 1985 board game Chase.*
