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

A party kart racer. Players vote for Harbor Grand Prix or Snowbell Circuit in the garage and race two laps on one circuit. Each player drives one kart. There are no bots in platform matches.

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
  - Each player chooses a kart and a driver and can vote for a circuit before pressing Ready.
  - The garage closes after the ready countdown or selection timeout. The most votes from connected players wins. The server breaks ties uniformly at random, including zero votes.
  - The winning circuit is shown for at least 2.5 seconds before the grid countdown. The server waits up to 30 seconds for loading.
- **One race per match, two laps.** The race ends at the first of these:
  - every kart has finished;
  - 30 s after the first kart finishes;
  - 6 minutes after the start.
- **AFK players stay in.** Nobody is put out for doing nothing: an AFK kart just sits where it is. Once anyone
  finishes, the 30 s countdown above ends the race, and the order at that moment is the result.
- **Nobody playing calls the match off.** If no player in the race steers, brakes, drifts, boosts or resets for
  3 minutes, the match is cancelled: no result goes to the platform, nobody wins or loses coins, and the page shows
  why with only Back to the lobby (`leave`; no `ended`). Opening the same match again says it was cancelled. Holding
  the throttle alone does not count, because on touch the kart drives forward by itself.
- **Ranking** follows the single race order. Finishers rank by time, then non-finishers by progress. The server reports once and the client sends `ended` once.
- **Ties:** none; every player gets a different rank.
- **A player who leaves mid-match:**
  - Their kart stops and nothing collides with it.
  - They can come back (same seat) until the race ends.
  - They are ranked by how far they got (usually last), and they still appear in the result.
- **A player who never connects:** if the whole roster is not connected 120 s after the match was created, the match
  is cancelled. No race is run and no result is sent, so nobody is paid. The race never starts with someone missing.
- **Race distance** is two laps on the selected circuit.

## 5. Result numbers

| Field | What the game sends |
|---|---|
| score | A finisher gets `karts - place + 1`. A non-finisher gets 0. |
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
