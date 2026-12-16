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

A 3D kart racer for a party. Everyone picks a kart and a driver in the garage, then races 3 laps. Drifting charges
a boost. Bots fill the rest of the grid (12 karts). There are two courses, a night harbour city and a snowy
village; the course is picked per match.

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
- **The race** is 3 laps. It ends at the first of these:
  - every kart has finished;
  - 30 s after the first kart finishes;
  - 6 minutes after the start.
- **Ranking rule:** the order the players crossed the line; players who did not finish come after them, ordered by
  how far they got. Bots are not in the result: ranks are among the players, 1..n.
- **Ties:** none; every player gets a different rank.
- **A player who leaves mid-match:**
  - Their kart stops and nothing collides with it.
  - They can come back (same seat) until the race ends.
  - They are ranked by how far they got (usually last), and they still appear in the result.
- **A player who never connects:** if the whole roster is not connected 120 s after the match was created, the match
  is cancelled. No race is run and no result is sent, so nobody is paid. The race never starts with someone missing.
- **Shortest realistic match:** about 200 s. A flawless run is about 210 s on the harbour course; the physical minimum
  at full boost all the way is about 167 s.

## 5. Result numbers

| Field | What the game sends |
|---|---|
| score | Race points: a finisher gets `12 - place + 1`, where place counts all 12 karts, bots included. Did not finish: 0. |
| ko | 0 |
| xp | 0 |
| revives / hunts | 0 |
| playtimeSec | not sent |

The result goes to `reportResult` once per match, with every roster player.

## 6. Rewards (set in the Admin by the platform team)

| | |
|---|---|
| Base coins per player | _(platform team)_ |
| Shortest paid match (seconds) | Suggested: **150**. This is below any real race (about 167 s at the very least), so quitting at once pays nothing. |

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
