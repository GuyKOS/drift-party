# Drift Party: kart racer (handoff notes for coding agents)

The game is called **Drift Party** (folder `game-3`). It is a browser kart racer (three.js + TypeScript) that runs
on the **NAKA Lite** platform inside an iframe. Talk to the user in Thai; code, comments and commit messages in English.

## State right now

- `client/index.html` is the race page; the old tap-button placeholder is gone. The page has two modes:
  - **Practice** (no `?session`, and only on localhost or a private-network address; deployed, a direct link shows
    only "play it on NAKA Lite"): the garage, then you against the bots, run entirely in the page. There are two
    courses, Harbor Grand Prix (`circuit`) and Snowbell Circuit (`snow`), with 12 karts each, and a two-race Grand
    Prix (`shared/cup.ts`).
  - **NAKA Lite** (`?session=...#token=...`): the game server runs one match per session: both courses back to back
    (`LEGS`, `nextLeg`, `matchResults` in `shared/race.ts`). Between races the page reloads itself with `#resume=` and
    rejoins its seat; `ended` and the one result come after the second race.
    - Only people race, one kart each: no bots. A player who does not come keeps a parked kart that nothing hits.
    - The page sends its input every step and predicts its own kart with the same physics.
    - The server sends its state 20 times a second; the page reconciles with each one.
    - The server reports the result once.
- The course for a session is picked from a hash of the session id.
- On the platform everyone first meets in the **party garage** (server phase `waiting`):
  - Each person picks a vehicle and a driver (`look`), then presses Ready (`ready`).
  - When everyone on the roster is here and ready, a 3 s countdown starts. Changing a pick or leaving cancels it.
  - The **host** may start at once (`force`). NAKA does not say who the party leader is, so the host is the first
    person on the roster who is connected.
  - Whoever did not pick gets a random vehicle and driver. The race also starts by itself 90 s after the first join.
  - The race then has its own 3-2-1 on the grid.
  - AFK players are never put out. If nobody in a race steers, brakes, drifts, boosts or resets for 3 minutes
    (`NOBODY_PLAYS` in shared/race.ts), the server cancels the match: no result, no coins, Back only.
- Nothing is committed (no commits in this repo yet). **Commit or push only when the user asks.**

## Run and check

```sh
npm install
npm run dev          # server :2567 + Vite :5173
npm test             # race physics on every track, the server race (shared/net.test.ts), end flow, NAKA kit
npm run typecheck
npm run build        # dist/ (served by `npm start`)
```

- Practice: http://localhost:5173/. The `?track=snow`, `?preview=cup`, `?overview` and `?t=20` options still work.
- Online test without NAKA: leave `PLATFORM` unset and open http://localhost:5173/?session=any-name in one to four
  tabs. Everyone who came presses Ready (or the first tab presses Start now). Seats nobody took stay parked on the grid.
- With `PLATFORM=naka`, the server needs `NAKA_API_URL` and `NAKA_SERVER_KEY` (see `.env.example`).
- `window.raceReady` turns true after the first frame. Headless screenshots wait for it.

Keep `npm test`, `npm run typecheck` and `npm run build` passing.

## Files

| Path | What it is |
|---|---|
| `shared/track.ts` | Tracks: the centre line sampled every 1 m, `locate`, `sampleAt`, `heightAt`, raised parts, tunnels and underpasses. Pure. |
| `shared/kart.ts` | Kart physics: `KART`, `Kart`, `Input` (throttle, steer, drift, boost, reset), `gridKart`, `stepKart`, `rescue`, `collideKarts`, `standings`, `botInput`. Pure. |
| `shared/race.ts` | One server race: `createRace`, `startRace`, `stepRace`, `advance` (one step for all karts; the page uses it to predict), `results` (rank among people, plus a score), and packing karts and inputs for the wire. |
| `shared/protocol.ts` | WebSocket messages: `join` and `in` from the page; `joined`, `drivers`, `state` and `error` from the server. |
| `server/index.ts` | Serves `dist/`. Keeps a room per session, runs the race clock at 60 steps/s and queues each person's inputs. Calls `identify` and `reportResult` through the kit. |
| `server/garage.ts` | The practice garage's "ready up" room (`/garage-live`). Practice only. |
| `client/race/main.ts` | The race page for both modes: input, camera, HUD, results. Online prediction is in `applyState`. |
| `client/race/net.ts` | The online connection: join and resume, input batching, reconnecting, the platform end flow. |
| `client/end-flow.ts` | The platform's end-of-match rules: `ended` once, Back sends `leave`, nothing covers the result. Keep them. |
| `client/race/garage.ts`, `driver-rig.ts`, `rolling-wheels.ts` | Vehicles (0 Crimson, 1 Flame Rider; 2 and 3 are retired) and drivers. |
| `client/race/town-world.ts`, `harbor.ts`, `snowbell.ts`, `race-features.ts`, `driving-effects.ts` | Scenery and effects. |
| `docs/game-integration-guide.md`, `docs/game-kit/` | The NAKA Lite guide and kit. Read them before touching the server or the platform flow. |

## Conventions (easy to get wrong)

- Metres and seconds. x is east, z is south, y is up. The minimap draws north (−z) at the top.
- **Heading**: 0 = +z, and a higher heading turns toward +x (left). `steer` +1 is right, so it *lowers* the heading.
  A three.js object with `rotation.y = heading` faces the kart's way. Karts use `rotation.order = 'YXZ'` so the
  pitch is applied after the yaw.
- **Lateral**: + is right of the direction of travel; right = (−tz, tx).
- `s` is the distance along the lap measured on the ground (height does not add to it). `progress` keeps adding
  across laps (negative on the grid); laps and places come from it.
- `locate(track, x, z, hint)` searches only ±40 samples around the hint, so a kart never jumps to another part of
  the track (or onto the bridge above it). Pass the kart's `index`; pass −1 only for a first search.
- Track test rule: parts of the lap more than 80 m apart along it must be `2 × barrier + 4` m apart on the ground
  unless their heights differ by more than 5 m. Every bend must have a radius above `barrier`. Check this with a
  quick script before you add or move control points.

## Physics summary (`stepKart`)

Each step runs in this order:
1. Speed: throttle, brake, reverse, coast; on the ground only. Offroad (past `halfWidth + curb`) is capped at `grassMax`.
2. Drift.
3. Steering and slip.
4. Move.
5. Barrier, or the bridge railing (on a `rail` part while `y > 0.5`).
6. Ramp-side wall.
7. Vertical.
8. Progress, boost pads, finish.

Details of the newer mechanics:
- **Jumps**: when grounded, `vy` follows the road. If the road drops away faster than gravity (`KART.gravity`, 28)
  can pull the kart down, the kart flies, then lands on `groundAt`. In the air the throttle does nothing and
  steering is `airSteer` (0.3). Karts more than `KART.levels` (3 m) apart in height don't collide.
- **Raised road**: a `Rise` (from, up, flat, down, height, rail?, eased?) defines it, and `raise(track, rises)` writes
  the sample heights. `down: 0` makes a kicker that ends in a drop. Off the side of a raised part (`|lateral| > deckHalf`)
  the ground is the floor (0). A step higher than `climb` (0.7 m) acts as a wall: the kart slides along its outside.
- **Drift**:
  - Starts when `input.drift` is held while steering at more than `driftMin` speed, with a small hop.
  - While drifting the kart always turns into the drift; the stick only makes the turn 0.5× wider or 1.5× tighter.
  - The nose points `slip` rad into the corner past the direction of travel.
  - Charge builds on the ground. Letting go gives `KART.turbo` tiers: 0.8 s of charge gives 0.6 s of boost, 1.7 s
    gives 1.1 s.
  - Boost raises the top speed to `boostSpeed` (1.35×).
- Bots (`botInput`) aim at a point ahead in their lane and lift off for sharp bends. They do not drift yet.

## Platform rules (NAKA Lite, from the user, must not be broken)

- Don't change how the game server reports results (`reportResult`): once per match, from the server.
- Never put coins or secrets in `postMessage`.
- Never navigate `window.top` or `window.parent`.
- Client to platform: `ready`, then `ended` exactly once, then `leave` when the player presses Back.
- On the platform there is no Start button: the game starts by itself and shows "Waiting for players x/y".
- The result screen stays up until Back. A local game (no `?session`) may show Start / Play again.
- The token arrives in the URL hash (`#token=`): remove it from the URL, send it only to our own server.

## Content rules

- Original designs only. Make games *like* a genre or reference, never a copy of a specific existing game (its
  name, characters, art, music, levels or look).
- Assets: Quaternius (CC0) and the user's own Meshy exports. Keep sources in `tools/`. The "Crash" vehicle was
  removed because its built-in driver looked like an existing game character; don't bring it back.

## Next steps

1. Deploy it (Render, with `render.yaml`) and play one real NAKA Lite session with two or more people. Watch the
   server log while you do.
2. Load less on phones. The build is about 9.8 MB: the character and building models are 0.5–1.7 MB each.
3. Item boxes, bots that drift, sound.
