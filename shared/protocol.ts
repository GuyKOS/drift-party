import type { Round } from './cup';
import type { CourseId, Driver, PackedInput, Phase } from './race';

/** What a client may send. The server checks every field. */
export type ClientMessage =
  /** `look`: the saved garage preview. `players`: expected number of players when creating a local test room. */
  | { t: 'join'; session?: string | null; token?: string | null; resume?: string | null; players?: number; look?: { vehicle: number; driver: number } }
  /** Inputs for consecutive steps; `seq` numbers the first, the rest follow it. */
  | { t: 'in'; seq: number; k: PackedInput[] }
  /** In the garage before the race: your pick, ready or not, and (test room host only) start now. */
  | { t: 'look'; vehicle?: number; driver: number }
  | { t: 'vote'; course: CourseId }
  | { t: 'ready'; ready: boolean }
  | { t: 'force' }
  /** The client has built the first course and can enter the grid countdown. */
  | { t: 'loaded' };

/** What the server sends. */
export type ServerMessage =
  /**
   * You are in. `seat` is your kart. Sent again after a reconnect. `leg`: which race of the match this is (0-based) of
   * `legs`; `past`: the races already run (course, order and times), for the summary at the end.
   */
  /** `started`: the race was already under way (or over) when you joined: no garage, straight back into it. */
  | { t: 'joined'; resume: string; seat: number; course: CourseId; leg: number; legs: number; past: Round[]; started: boolean }
  /**
   * The race just ended, and the match goes on: the next race is on `course`. The page shows this race's result,
   * then reloads into the next race (its seat comes back with the resume token) after `in` ms.
   */
  | { t: 'next'; course: CourseId; in: number }
  /** Voting is closed. Load the chosen course before the first race starts. */
  | { t: 'grid'; course: CourseId }
  /** Who drives each kart; sent on joining and whenever it changes before the start. */
  | { t: 'drivers'; drivers: Driver[] }
  /**
   * The race at `time` on the race clock. `ack`: the last of your inputs that has been driven. `karts`: packed (see
   * packKart); `inputs`: what each person is driving with (bots: null); `ghost`: karts of people who are not here.
   * `present`/`total`: people connected, for the waiting screen.
   */
  | { t: 'state'; phase: Phase; time: number; ack: number; karts: number[][]; inputs: (PackedInput | null)[]; ghost: number[]; present: number; total: number }
  /**
   * The garage, by seat: picked a kart themselves, ready, connected. `host` may start now. `startsIn`: ms left of the
   * countdown once everyone is ready (null: not running). `autoIn`: ms until the race starts by itself (only once the
   * whole roster is here). `cancelIn`: ms until the match is cancelled because someone has not come (null: not at
   * risk). `forceable`: whether enough players have joined and picked a vehicle in a test room (null on NAKA Lite).
   */
  | { t: 'lobby'; chosen: boolean[]; driverChosen: boolean[]; votes: (CourseId | null)[]; ready: boolean[]; present: boolean[]; host: number; startsIn: number | null; autoIn: number | null; cancelIn: number | null; forceable: boolean | null }
  | { t: 'error'; message: string };
