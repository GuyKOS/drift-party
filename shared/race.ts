/**
 * One race as the server runs it, and as the page predicts it: who drives which kart, the clock, the phases and the
 * result. Pure (no DOM, no Node, no three.js), so the server and the client step it with the same code.
 */
import { botInput, collideKarts, finishRemaining, gridKart, rescue, standings, stepKart, type Input, type Kart } from './kart';
import { CIRCUIT, SNOW, type Track } from './track';
import { drivers as driverColours } from './looks';
import { cupTable, type Round } from './cup';

/** Physics step (s). The server and the page both drive at 60 steps a second. */
export const STEP = 1 / 60;
/** Seconds from the start of the countdown to the green light. */
export const COUNTDOWN = 3;
/** A race that runs this long after the start ends anyway (s). */
export const MAX_RACE = 360;
/** Bots keep to lanes so they spread across the road (by kart index). */
export const LANES = [0, 3, -3, 1.5, -1.5, 2.4, -2.4, 0.6, 4, -4, 2, -2];
export const BOT_NAMES = ['Pip', 'Nova', 'Bolt', 'Mochi', 'Rex', 'Luna', 'Taro', 'Ash', 'Mint', 'Sunny', 'Rio', 'Kiwi'];
export const COLOURS = [0xe2433b, 0xf2b134, 0x8e5cf0, 0x2fb3e0, 0xf28cc0, 0x4cbf5a, 0xd9dde6, 0xf07a2f, 0x5268f1, 0x32dbad, 0xffe23a, 0xeb5273];

export const COURSES = { circuit: CIRCUIT, snow: SNOW } as const;
export type CourseId = keyof typeof COURSES;
export const isCourse = (id: unknown): id is CourseId => typeof id === 'string' && Object.hasOwn(COURSES, id);
/** Karts on the grid: 12 on a wide road (slotRoad: both courses now), otherwise 8. */
export const gridSize = (course: CourseId) => (COURSES[course].slotRoad ? 12 : 8);

/** Draw uniformly from the distinct courses voted for, or from all eligible courses when nobody voted. */
export function drawCourse(votes: (CourseId | null)[], people: number, random: (n: number) => number): CourseId {
  const eligible = (Object.keys(COURSES) as CourseId[]).filter(course => people <= gridSize(course));
  const voted = eligible.filter(course => votes.includes(course));
  const choices = voted.length ? voted : eligible;
  return choices[random(choices.length)];
}
/** The most people in one race. */
export const MAX_HUMANS = driverColours.length;

/** Who drives a kart. `vehicle` and `driver` pick the model (see client/race/garage.ts). */
export type Driver = { name: string; colour: number; vehicle: number; driver: number; human: boolean };
export type Phase = 'waiting' | 'countdown' | 'racing' | 'ended';
export type Race = {
  course: CourseId;
  track: Track;
  drivers: Driver[];
  karts: Kart[];
  /** The input each person's kart is driven with this step (bots: null, they drive themselves). */
  inputs: (Input | null)[];
  /** Karts of people who are not connected: they stop and nothing touches them. */
  ghost: boolean[];
  /** Seconds of racing in which nobody played (see `playing`); NOBODY_PLAYS of them and the match is called off. */
  quiet: number;
  /** Nobody played for NOBODY_PLAYS: the race ended with no result (the server cancels the match). */
  abandoned: boolean;
  phase: Phase;
  /** Race clock (s): 0 when the countdown starts, COUNTDOWN at the green light. */
  time: number;
};

/**
 * One kart for each person (kart n is seat n), on the grid in an order `random(n)` shuffles. With `bots`, bots fill the
 * rest of the grid (`gridSize`); matches have none, only people race.
 */
export function createRace(course: CourseId, humans: { name: string; vehicle: number; driver: number }[], random: (n: number) => number, bots = false): Race {
  const track = COURSES[course];
  if (humans.length < 1 || humans.length > Math.min(gridSize(course), MAX_HUMANS)) throw new RangeError('A race has 1-' + Math.min(gridSize(course), MAX_HUMANS) + ' people.');
  const size = bots ? gridSize(course) : humans.length;
  const drivers: Driver[] = [];
  for (let i = 0; i < size; i++) {
    const h = humans[i];
    drivers.push(h
      ? { name: h.name, colour: COLOURS[i], vehicle: h.vehicle, driver: h.driver, human: true }
      : { name: BOT_NAMES[i - humans.length], colour: COLOURS[i], vehicle: 0, driver: i % 4, human: false });
  }
  const back = Array.from({ length: humans.length }, (_, i) => size - humans.length + i);
  for (let i = back.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [back[i], back[j]] = [back[j], back[i]];
  }
  const karts = drivers.map((d, i) => d.human ? gridKart(track, back[i], 1) : gridKart(track, i - humans.length, 0.86 + (i % 4) * 0.035));
  return {
    course, track, drivers, karts,
    inputs: drivers.map(d => (d.human ? { throttle: 0, steer: 0 } : null)),
    ghost: drivers.map(d => d.human),
    quiet: 0, abandoned: false,
    phase: 'waiting', time: 0,
  };
}

/** A match is this many races, one on each course, back to back; the result counts them all. */
export const LEGS = 2;
/** The other course, for the second race. */
export const otherCourse = (course: CourseId): CourseId => (course === 'circuit' ? 'snow' : 'circuit');

/**
 * The next race of the match: the same drivers in the same karts (people keep their pick, bots stay bots), on `course`, waiting for the start. People start at the back again, in a new random order.
 */
export function nextLeg(prev: Race, course: CourseId, random: (n: number) => number): Race {
  const track = COURSES[course];
  const people = prev.drivers.filter(d => d.human).length;
  const size = prev.drivers.length;
  const back = Array.from({ length: people }, (_, i) => size - people + i);
  for (let i = back.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [back[i], back[j]] = [back[j], back[i]];
  }
  let person = 0, bot = 0;
  const karts = prev.drivers.map((d, i) => d.human ? gridKart(track, back[person++], 1) : gridKart(track, bot++, 0.86 + (i % 4) * 0.035));
  return {
    course, track, drivers: prev.drivers.map(d => ({ ...d })), karts,
    inputs: prev.drivers.map(d => (d.human ? { throttle: 0, steer: 0 } : null)),
    ghost: prev.drivers.map(d => d.human),
    quiet: 0, abandoned: false,
    phase: 'waiting', time: 0,
  };
}

/** A finished race as the match keeps it: the course, the finishing order and each kart's time (ms from the green light, null: did not finish). */
export function legOf(race: Race): Round {
  return {
    id: race.course,
    order: standings(race.karts),
    times: race.karts.map(k => (k.finished === null ? null : Math.round((k.finished - COUNTDOWN) * 1000))),
  };
}

/**
 * The whole match's result for the people: the order over both races (more races finished first, then the lower total
 * time, then the last race's order; see shared/cup.ts), ranked 1..n among the people only. `score`: race points added
 * over both races (first of n karts gets n, last 1, did not finish 0). By seat.
 */
export function matchResults(first: Round, last: Round, drivers: Driver[]): { seat: number; rank: number; score: number }[] {
  const points = (round: Round, id: number) => (round.times[id] === null ? 0 : round.order.length - round.order.indexOf(id));
  const order = cupTable(first, last).map(row => row.id).filter(id => drivers[id].human);
  return order.map((seat, n) => ({ seat, rank: n + 1, score: points(first, seat) + points(last, seat) })).sort((a, b) => a.seat - b.seat);
}

/** One step for every kart: people with their input (a bot drives a null one), then bumps between the karts that touch. */
export function advance(track: Track, karts: Kart[], inputs: (Input | null)[], ghost: boolean[], time: number): void {
  karts.forEach((k, i) => {
    const input = inputs[i];
    if (input?.reset && k.finished === null) rescue(k, track);
    stepKart(k, input ?? botInput(k, track, LANES[i % LANES.length]), STEP, track, time);
  });
  collideKarts(karts.filter((_, i) => !ghost[i]));
}

/** The countdown starts now. */
export function startRace(race: Race): void {
  if (race.phase === 'waiting') race.phase = 'countdown';
}

/**
 * When nobody in the race plays for this long, the race stops and the match is called off: no result, no coins, and
 * the players start a new match from the lobby. One person playing is enough to keep it going; anyone idle (AFK) just
 * stays where they are, and the race still ends 30 s after the first kart over the line.
 */
export const NOBODY_PLAYS = 180;

/**
 * Whether an input shows someone playing: steering, drifting, boosting, braking or a reset. Holding the accelerator alone
 * does not count (on a phone the kart accelerates by itself), and nobody gets round a lap for 30 s without steering.
 */
export const playing = (input: Input | null): boolean =>
  !!input && (input.steer !== 0 || input.throttle < 0 || !!input.drift || !!input.boost || !!input.reset);

/**
 * One server step. The race ends when everyone has finished, 30 s after the winner, or after MAX_RACE; or, with no
 * result (`abandoned`), when nobody has played for NOBODY_PLAYS.
 */
export function stepRace(race: Race): void {
  if (race.phase === 'waiting' || race.phase === 'ended') return;
  race.time += STEP;
  if (race.phase === 'countdown' && race.time >= COUNTDOWN) race.phase = 'racing';
  if (race.phase !== 'racing') return;
  advance(race.track, race.karts, race.inputs, race.ghost, race.time);
  race.quiet = race.drivers.some((d, i) => d.human && playing(race.inputs[i])) ? 0 : race.quiet + STEP;
  if (race.quiet >= NOBODY_PLAYS) race.abandoned = true;
  if (race.abandoned || finishRemaining(race.karts, race.time) === 0 || race.time >= COUNTDOWN + MAX_RACE) race.phase = 'ended';
}

/**
 * The people's result: rank among the people by the race order (finishers by time, then the rest by distance), and
 * a score of race points (first of n karts gets n, last 1; did not finish 0). By seat.
 */
export function results(race: Race): { seat: number; rank: number; score: number; place: number }[] {
  const order = standings(race.karts).filter(i => race.drivers[i].human);
  const places = standings(race.karts);
  return order.map((seat, n) => {
    const place = places.indexOf(seat) + 1;
    return { seat, rank: n + 1, place, score: race.karts[seat].finished === null ? 0 : race.karts.length - place + 1 };
  }).sort((a, b) => a.seat - b.seat);
}

// ---- on the wire ----

/** Kart fields in a fixed order, so a kart travels as an array of numbers. */
export const KART_KEYS = Object.keys(gridKart(CIRCUIT, 0)) as (keyof Kart)[];
const round = (v: number) => Math.round(v * 1e4) / 1e4;

export function packKart(k: Kart): number[] {
  return KART_KEYS.map(key => {
    const v = k[key];
    return v === null ? -1 : typeof v === 'boolean' ? +v : round(v);
  });
}

export function unpackKart(values: number[], into: Kart): Kart {
  const target = into as Record<keyof Kart, number | boolean | null>;
  KART_KEYS.forEach((key, i) => {
    const v = values[i];
    target[key] = key === 'finished' ? (v < 0 ? null : v) : key === 'air' || key === 'offroad' ? v === 1 : v;
  });
  return into;
}

/** An input as [throttle, steer, flags]: 1 drift, 2 boost, 4 reset. */
export type PackedInput = [number, number, number];
export const packInput = (i: Input): PackedInput => [round(i.throttle), round(i.steer), (i.drift ? 1 : 0) | (i.boost ? 2 : 0) | (i.reset ? 4 : 0)];

/** Reads an input from a player; anything malformed is null. */
export function unpackInput(value: unknown): Input | null {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) return null;
  const [throttle, steer, flags] = value as number[];
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  return { throttle: clamp(throttle), steer: clamp(steer), drift: !!(flags & 1), boost: !!(flags & 2), reset: !!(flags & 4) };
}
