# Kart racing handoff for Claude Code

Work in D:\work\game-3. The sibling game directory is a separate workspace. Speak Thai with the user. Read AGENTS.md for project conventions. Its original track count and test count are outdated. The working tree currently contains untracked source and assets. Preserve these files. Do not clean, reset, commit or push without explicit permission.

## Run and preview

Use npm install if dependencies are missing. Use npm run dev for Vite on 5173 and the backend on 2567. Check for an existing server first. The root page is the race. Without ?session it is practice in the page; with ?session it joins a server race (see AGENTS.md).

- http://localhost:5173/ opens Harbor Grand Prix.
- http://localhost:5173/?track=snow opens Snowbell Circuit.
- http://localhost:5173/?preview=cup opens the simulated two-race podium immediately. See docs/grand-prix-preview.jpg. This mode skips cup and personal best writes.
- Append &overview for a map or &t=20 for a simulated practice start to a track URL. Practice and overview do not count for the cup.

## Current implementation

- client/race/main.ts handles race, camera, HUD, top four floating ranks, results and preview. client/index.html and client/race/race.css contain HUD markup and styles.
- shared/cup.ts calculates results. A local race on either course starts a Grand Prix. The first result is held in sessionStorage under kart.cup.v1. The other course completes it in the same tab. Repeating the first course replaces that result. Points run from 12 to 1, DNF earns zero. Ties use combined time, then final round order. Completing the pair clears pending progress. There is no persistent cup history.
- Practice races are local with bots; the garage has WebSocket ready states in server/garage.ts. NAKA Lite sessions race on the server (shared/race.ts, server/index.ts, client/race/net.ts) with client prediction.
- client/race/garage.ts handles models, rig setup and selection. Vehicles 0 Crimson and 1 Flame Rider. IDs 2 and 3 are retired; 3 (Crash) was removed because its driver resembled an existing game character. Four selectable drivers. Flame Rider has no rear flag. Its cushion and leg poses were adjusted for clipping.
- client/race/driver-rig.ts uses runtime arm bones, two-link IK and rigid closed white gloves. Original GLBs are unchanged. Inspect fingers, cuffs, seat and wheel at full steering lock when editing. Some red inner trim can remain visible on Flame Rider.
- shared/track.ts defines routes, shared/kart.ts handles physics. client/race/town-world.ts and snowbell.ts build scenery. quaternius.json contains converted CC0 buildings. Preserve user-supplied assets.
- Recent UI changes include the larger lower-left speedometer and podium with a full 12-driver breakdown. Keep the quick preview available. The user prefers seeing working changes quickly.

## Verification

Run npm test, npm run typecheck and npm run build. Vite warns about a race chunk over 500 kB. Check mobile and desktop in-browser. The cup flow was exercised with simulated finishes. A complete manual two-race playthrough has not been verified. The preview uses mock results on the starting grid, so background lap information can differ from the podium.

The last requested feature was the instant results preview. Await the next task from the user.
