# 4D Slice Escape

A zero-backend spatial puzzle. The room is four-dimensional; your drone only exists in
one 3D slice of it. Drag the `W` axis to phase walls in and out of space, cross the spans
that appear, collect every resonance shard, and reach the exit portal in as few slice
moves as possible.

Built with Vite, TypeScript, React, Three.js and Tailwind CSS. No server, no accounts, no
analytics — progress lives in `localStorage` and every sound is synthesised with the Web
Audio API at runtime.

## Run locally

```bash
npm install
npm run dev          # http://localhost:5173
```

Other scripts:

```bash
npm run typecheck     # tsc --noEmit
npm run verify:levels # BFS reachability gate for every shipped room
npm run build         # typecheck + static build into dist/
npm run preview       # serve dist/ locally
```

## Static build

```bash
npm run build
```

`dist/` is fully static. `vite.config.ts` sets `base: './'`, so `dist/index.html` references
`./assets/...` and the folder can be opened from any path — a domain root, a subdirectory,
an `iframe`, or a local file server.

| Target | Setup |
| --- | --- |
| **Vercel** | Framework preset *Vite* (or "Other"), build command `npm run build`, output directory `dist`. No environment variables. |
| **Netlify / Cloudflare Pages** | Build `npm run build`, publish `dist`. |
| **itch.io** | `npm run build`, zip the *contents* of `dist/` (not the folder), upload as an HTML project, set the viewport to `1280 × 720`, enable "fullscreen button". |
| **CrazyGames** | Zip the contents of `dist/` and upload as a build. `base: './'` keeps every asset relative, which is what their CDN requires. |
| **GitHub Pages** | Build, then publish `dist/` (relative base means it works under `/repo-name/`). |

The game is keyboard and touch ready, pauses when the tab is hidden, and never makes a
network request after the initial payload.

## Controls

**Desktop**

| Input | Action |
| --- | --- |
| `W A S D` / arrows | Move the drone |
| `Q` / `E`, mouse wheel | Scrub the `W` slice |
| `Space` | Snap the slice to the nearest shard band |
| `R` | Restart the room |
| `Esc` | Pause |

**Touch**

The left half of the canvas is a floating joystick (drag anywhere to move); the `W` slider
sits at the bottom with 44 px hit targets and smooth drag. `touch-action: none` and
`user-select: none` keep the page from scrolling or selecting text mid-run.

## Modes

- **Daily Escape** — a deterministic room seeded from the UTC date (`YYYY-MM-DD`), identical
  for every player that day. Clearing it advances a day streak.
- **Campaign** — 12 hand-tuned rooms that introduce solid and ghost walls, spans,
  `W`-bands, moving platforms and dual-axis bridges.
- **Practice** — endless procedural rooms from a random seed.

The victory sheet shows time, slice moves against par, your best from `localStorage`, and a
**Share result** button that copies a compact scorecard:

```text
4D Slice Escape · Daily Fri, Dec 25
Shards 3/3 · Slices 4 (par 4) · 0:41.2
4-day streak
```

## How the fourth axis works

Every wall, span and shard is a hyper-cuboid with a `wCenter` and `wHalfWidth`:

- **intersecting** the current `W` → solid, collidable geometry;
- **just outside** → translucent wireframe ghost, so you can see where it will materialise;
- **far away** → faded out entirely.

A new slice move is counted when you settle on a new `W` depth. Beating par means solving a
room with fewer slice changes than the minimum the generator proved necessary.

## Project structure

```text
src/
  engine/
    types.ts           Vec4, HyperBlock, LevelData, GameState, HudSnapshot
    seededRng.ts       Mulberry32 PRNG + UTC date keys
    levelGenerator.ts  campaign definitions, procedural rooms, BFS validator
    GameEngine.ts      Three.js scene, fixed-timestep loop, phasing materials, dispose()
    audio.ts           procedural Web Audio synthesiser
    persistence.ts     localStorage settings, campaign, daily streak
  ui/
    App.tsx            React shell, input, overlays, HUD plumbing
    components/        TopBar, SliceSlider, Joystick, Menu, Overlays
    format.ts          time/date formatting, share card, clipboard
scripts/
  verify-levels.ts     solvability gate (npm run verify:levels)
```

The renderer and the UI are decoupled: `GameEngine` owns the Three.js loop and emits
throttled `HudSnapshot` objects through `onHudUpdate`, so React never re-renders per frame.
The engine runs a fixed timestep with `dt` clamped to `0.05 s`, and `dispose()` releases
geometries, materials, listeners and the WebGL context when a run ends.

## Verification

```bash
npm run verify:levels
# 32/32 rooms verified solvable
```

The generator builds rooms from a walkable span graph, then proves each one with a BFS over
discretised `(x, z, wSlice)` states before it is shown. Campaign, the next twelve daily
rooms and a set of practice seeds are all checked in CI-friendly fashion — the command
exits non-zero if any room is unreachable.
