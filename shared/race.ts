/**
 * One race as the server runs it, and as the page predicts it: who drives which kart, the clock, the phases and the
 * result. Pure (no DOM, no Node, no three.js), so the server and the client step it with the same code.
 */
import { botInput, collideKarts, finishRemaining, gridKart, rescue, standings, stepKart, type Input, type Kart } from './kart';
import { CIRCUIT, SNOW, type Track } from './track';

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
/** The most people in one race. */
export const MAX_HUMANS = 8;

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
  phase: Phase;
  /** Race clock (s): 0 when the countdown starts, COUNTDOWN at the green light. */
  time: number;
};

/** Humans first (kart 0..n-1, by seat), then bots. People start at the back, in an order `random(n)` shuffles. */
export function createRace(course: CourseId, humans: { name: string; vehicle: number; driver: number }[], random: (n: number) => number): Race {
  const track = COURSES[course], size = gridSize(course);
  if (humans.length < 1 || humans.length > Math.min(size, MAX_HUMANS)) throw new RangeError('A race has 1-' + Math.min(size, MAX_HUMANS) + ' people.');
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
    phase: 'waiting', time: 0,
  };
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

/** One server step. The race ends when everyone has finished, 30 s after the winner, or after MAX_RACE. */
export function stepRace(race: Race): void {
  if (race.phase === 'waiting' || race.phase === 'ended') return;
  race.time += STEP;
  if (race.phase === 'countdown' && race.time >= COUNTDOWN) race.phase = 'racing';
  if (race.phase !== 'racing') return;
  advance(race.track, race.karts, race.inputs, race.ghost, race.time);
  if (finishRemaining(race.karts, race.time) === 0 || race.time >= COUNTDOWN + MAX_RACE) race.phase = 'ended';
}

/**
 * The people's result: rank among the people by the race order (finishers by time, then the rest by distance), and
 * a score of race points (first of 12 karts gets 12, last 1; did not finish 0). By seat.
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
