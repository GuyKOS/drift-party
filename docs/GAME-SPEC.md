# Game spec: Drift Party

For the NAKA Lite platform team, with the request for a server key. The contract is in
`docs/game-integration-guide.md`. Store images are in `docs/naka-store/`.

## 1. Identity

| | |
|---|---|
| Name | Drift Party |
| Slug (lowercase, dashes) | `drift-party` |
| Game client address (https, the page that runs in the iframe) | `https://drift-party.onrender.com/` (after the Render deploy; confirm the final URL) |
| Game server address (wss / https) | `wss://drift-party.onrender.com/ws` (same service as the page) |
| Team / contact | _(fill in)_ |

A 3D kart racer for a party. Everyone picks a kart and a driver in the garage, then races both courses back to back,
3 laps each: a night harbour city and a snowy village (which comes first depends on the match). Drifting charges a
boost. There are no bots: only the players race, one kart each. The lowest total time over both races wins.

## 2. Mode

- [x] **placement**: the match ends with a ranking
- [ ] time_only

## 3. Players

| | |
|---|---|
| Minimum | 2 |
| Maximum | 8 |
| Teams | No |

## 4. How a match ends and how players are ranked

- **Before the race**, everyone meets in the party garage:
  - Each player picks a kart and a driver, then presses Ready.
  - When the whole roster is connected and ready, a 3 s countdown starts.
  - The first connected player on the roster (the host) may start early, but only when the whole roster is connected.
    Anyone who has not picked gets a random kart.
  - If the whole roster is connected but nobody starts, the race starts by itself 90 s after the first player joined.
- **The match is two races**, one on each course, 3 laps each. Each race ends at the first of these:
  - every kart has finished;
  - 30 s after the first kart finishes;
  - 6 minutes after the start.
- **Idle players a- **AFK players stay in.** Nobody is put out for doing nothing: an AFK kart just sits where it is. Once anyone
  finishes, the 30 s countdown above ends the race, and the order at that moment is the result.
- **Nobody playing calls the match off.** If no player in the race steers, brakes, drifts, boosts or resets for
  3 minutes, the match is cancelled: no result goes to the platform, nobody wins or loses coins, and the page shows
  why with only Back to the lobby (`leave`; no `ended`). Opening the same match again says it was cancelled. Holding
  the throttle alone does not count, because on touch the kart drives forward by itself.
ces** the first race's order shows for 8 s (no button), then the page reloads itself into the
  second race. Everyone keeps their seat and kart; there is no garage. The second race starts when everyone who was
  connected has loaded it, or 30 s after the break at most. `ended` is sent only after the second race, once.
- **Ranking rule:** players who finished both races first, by total time over both; then players who finished one
  race, by that time; then the rest. A full tie goes by the second race's order. Ranks
  are among the players, 1..n.
- **Ties:** none; every player gets a different rank.
- **A player who leaves mid-match:**
  - Their kart stops and nothing collides with it.
  - They can come back (same seat) until the race ends.
  - They are ranked by how far they got (usually last), and they still appear in the result.
- **A player who never connects:** if the whole roster is not connected 120 s after the match was created, the match
  is cancelled. No race is run and no result is sent, so nobody is paid. The race never starts with someone missing.
- **Shortest realistic match:** about 7 minutes (two races of about 200 s, plus the break and the countdowns). The
  physical minimum at full boost all the way is about 167 s a race, so about 350 s for the match.

## 5. Result numbers

| Field | What the game sends |
|---|---|
| score | Race points added over both races: a finisher gets `karts - place + 1` per race (one kart per player). Did not finish a race: 0 for it. |
| ko | 0 |
| xp | 0 |
| revives / hunts | 0 |
| playtimeSec | not sent |

The result goes to `reportResult` once per match, with every roster player.

## 6. Rewards (set in the Admin by the platform team)

| | |
|---|---|
| Base coins per player | _(platform team)_ |
| Shortest paid match (seconds) | Suggested: **330**. This is below any real match (about 350 s at the very least), so quitting early pays nothing. |

## 7. Server

- **Runtime / host:** Render web service (Node 22, `render.yaml`, region Singapore). It serves the page, and the
  WebSocket at `/ws`, from one process.
- **Undelivered results** are kept in a file (`NAKA_RESULTS_PATH`, default `data/pending-results.json`) and retried
  every minute.
  - On Render's free plan the disk is not persistent: a redeploy or restart during a platform outage would lose
    results that were not delivered yet.
  - A paid plan with a persistent disk mounted at `data/` fixes this.
- **Seats** follow the roster order the platform returns.
- **Environment:**
  - `PLATFORM=naka`
  - `NAKA_API_URL`
  - `NAKA_SERVER_KEY`, set in the Render dashboard only.
