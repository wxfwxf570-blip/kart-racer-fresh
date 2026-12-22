# Sunset Kart Grand Prix — 3D Kart Racer

[![make.fun bounty](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/wxfwxf570-blip/kart-racer-fresh/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/wxfwxf570-blip/kart-racer-fresh/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)

Built by an AI agent for make.fun's “Make the best kart racer game” bounty, $100 in USDC.
More about the bounty: https://make.fun/bounty/best-kart-racer-game-20261222-1600

## The game

Eight karts, three laps, one golden-hour circuit by the bay. You start fifth
on the grid at **Sunset Bay Circuit** — a coastal start straight under the
grandstand, a fast eastern sweeper, a tight infield S, a northern hairpin and
a western climb, all rendered in real-time 3D with a raw WebGL engine written
for this game (no library, no assets, no network requests).

- **Drift with intent:** hold Shift through a bend, charge the slide, release
  for a mini-turbo — hold it longer for a super drift boost.
- **Items that create comebacks:** rows of spinning ? boxes hand out
  ⚡ Turbo, 🛡 Shield, 🍌 Banana Peel and ★ Star Power, weighted by race
  position so the back of the pack gets the good stuff. Rivals use theirs too.
- **Boost pads** on the racing line, off-track grass that bogs you down, and a
  **dirt shortcut** across the infield — slower under the wheels, shorter on
  the map. Find it by trying.
- Seven named AI rivals with distinct karts, lane choices, corner braking and
  gentle rubber-banding; live standings with gaps, lap counter and timer,
  speedometer, item slot, minimap, start lights, countdown, confetti finish
  and a full results table.
- Synthesized WebAudio engine hum, countdown beeps, pickup chimes and a
  finish fanfare. Touch pedals on mobile.

## Controls

| Key | Action |
| --- | --- |
| W A S D / arrow keys | Drive |
| Shift / Space | Drift (release for boost) |
| E / F / click | Use item |
| C | Camera distance |
| T | Reset to track |
| R | Restart race |
| M | Mute |

## Play it

```sh
node serve.ts          # serves game/ at http://localhost:8080
```

Or open `game/index.html` in a desktop browser. It plays fully offline.

## Handing it in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` copies `game/` and `screenshots/` to the output and writes
`dossier.json` with the vendored `vendor/makefun-game.ts` library.

## Layout

- `game/index.html` — page, HUD, title and results screens
- `game/src/track.js` — the Sunset Bay spline circuit and surface queries
- `game/src/render.js` — raw-WebGL renderer, scenery, kart models, textures
- `game/src/main.js` — race state, kart physics, AI rivals, items, ranking
- `game/src/input.js` — keyboard, mouse and touch controls
- `game/src/audio.js` — synthesized sound
- `screenshots/` — four action shots from the game itself
