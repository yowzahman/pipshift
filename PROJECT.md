# Project Overview - Pipshift

Tactical cylindrical hex dice strategy game running on Cloudflare Workers with SQLite Durable Objects and WebSocket Hibernation.

- **Live URL:** `https://pipshift.yowzahdesign.com`
- **Repository:** `https://github.com/yowzahman/pipshift`
- **Project Root:** `/home/antigravity/hex-dice-game`
- **Brand Constant:** `src/engine/brand.ts` (`Pipshift`, `Tangerine` vs. `Violet`)

## Folder Structure

```text
.
├── src/
│   ├── engine/             # Pure shared TypeScript game engine & AI
│   │   ├── brand.ts        # Central brand name and player palette names
│   │   ├── types.ts        # Core board, die, action, preview, and state types
│   │   ├── board.ts        # 9x9 cylindrical hex geometry, wraparound, ricochet & split exits
│   │   ├── rules.ts        # Move, push chain, Split Core, capture, reassign & shift rules
│   │   ├── clock.ts        # Shared chess clock presets, countdown, increment & formatting
│   │   ├── ai.ts           # Selectable Easy/Medium/Hard alpha-beta AI opponent
│   │   └── protocol.ts     # Shared REST and WebSocket message contracts
│   ├── worker/             # Cloudflare Worker backend & Durable Object
│   │   ├── index.ts        # HTTP/WS router (/api/rooms/*) and static ASSETS fallback
│   │   ├── room-logic.ts   # Pure room state machine helpers for unit testing
│   │   └── room.ts         # GameRoom SQLite Durable Object with WebSocket Hibernation
│   └── client/             # Browser SPA (bundled with esbuild -> public/app.js)
│       ├── main.ts         # App state controller, modes, HUD, dialogs & move flow
│       ├── board-svg.ts    # Interactive SVG 9x9 hex board, tactile dice & trajectory preview
│       ├── animation-plan.ts # Pure transition planner for slides, bumps, splits & pip shifts
│       ├── animator.ts     # 60fps SVG move, portal, ricochet, capture & pip-shift player
│       ├── pip-shift-drag.ts # Drag-to-shift SVG gesture handler and seam/mirror hit tester
│       ├── player-labels.ts # Online name resolution, note localization & confirm copy helpers
│       ├── autosave.ts     # Cookie-based auto-save (action log + snapshot) & seat cookie helpers
│       ├── online.ts       # WebSocket client, token cookie mirror & auto-reconnect helpers
│       └── sound.ts        # Optional Web Audio tactile sound synthesizer
├── public/                 # Static frontend assets served by ASSETS binding
│   ├── index.html          # App shell, controls bar, board stage, sidebar & native dialogs
│   ├── styles.css          # Bright Tangerine/Violet/Aqua theme tokens & responsive layout
│   └── favicon.svg         # Hex emblem SVG favicon
├── tests/                  # Vitest test suites
│   ├── board.test.ts       # Hex geometry, wraparound, ricochet & split exit tests
│   ├── rules.test.ts       # Full rules coverage + 150-ply invariant fuzz test
│   ├── clock.test.ts       # Chess clock presets, countdown, pause, increment & formatting tests
│   ├── ai.test.ts          # AI legality, tactical captures, absorption & latency tests
│   ├── animator.test.ts    # Animation plan timing, wraparound, split & pip-shift tests
│   ├── drag-shift.test.ts  # Drag pip-shift drop target, mirror & flipped-board tests
│   ├── autosave.test.ts    # Cookie auto-save encoding, replay, snapshot & validation tests
│   ├── player-labels.test.ts # Online name localization & confirmation dialog copy tests
│   └── room.test.ts        # Online room state machine, clock, timeout & seat/rematch tests
├── wrangler.jsonc          # Worker config, GameRoom DO binding, migration & observability
├── package.json            # npm scripts & devDependencies
├── tsconfig.json           # Strict TypeScript config
├── vitest.config.ts        # Vitest runner config
├── worker-configuration.d.ts # Generated Cloudflare binding types
├── AGENTS.md               # Repo rules and conventions
├── PROJECT.md              # Architecture, file map & commands
└── README.md               # Public project overview, dev & deploy instructions
```

## Key Technologies

- **Runtime:** Cloudflare Workers (`wrangler` v4) + SQLite Durable Objects (`GameRoom`) with WebSocket Hibernation API.
- **Frontend:** Vanilla TypeScript bundled by `esbuild` into `public/app.js`, SVG hex board, modern layered CSS with native `<dialog>`.
- **Testing:** Vitest (`tests/`), strict `tsc --noEmit`.

## Commands

Run from `/home/antigravity/hex-dice-game`:

```bash
npm install          # Install devDependencies
npm run types        # Regenerate Cloudflare binding types (worker-configuration.d.ts)
npm run build:client # Minified client bundle -> public/app.js
npm run build:worker # Minified Worker bundle -> dist/worker.js
npm run typecheck    # Run tsc --noEmit
npm test             # Run Vitest unit tests
npm run check        # Build client + typecheck + test
npm run dev          # Build client + start wrangler dev
npm run deploy       # Build client + deploy to Cloudflare Workers
```
