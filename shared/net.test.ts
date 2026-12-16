import assert from 'node:assert/strict';
import test from 'node:test';
import { botInput, KART, rescue } from './kart';
import { advance, COUNTDOWN, createRace, gridSize, MAX_RACE, packKart, results, startRace, STEP, stepRace, unpackInput, unpackKart, type Race } from './race';

const fixed = (n: number) => n - 1; // no shuffle
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ name: 'P' + i, vehicle: 0, driver: 0 }));

/** Drive every person like a bot (they are present), until the race ends. */
function runRace(race: Race, present = race.drivers.map(d => d.human)) {
  race.ghost = race.drivers.map((d, i) => d.human && !present[i]);
  startRace(race);
  for (let n = 0; n < (COUNTDOWN + MAX_RACE + 5) / STEP && race.phase !== 'ended'; n++) {
    race.drivers.forEach((d, i) => {
      if (d.human) race.inputs[i] = present[i] ? botInput(race.karts[i], race.track, 0) : { throttle: 0, steer: 0 };
    });
    stepRace(race);
  }
}

test('a race fills the grid with bots and starts the people at the back', () => {
  for (const course of ['circuit', 'snow'] as const) {
    const race = createRace(course, people(3), fixed);
    assert.equal(race.karts.length, gridSize(course));
    assert.deepEqual(race.drivers.map(d => d.human), race.drivers.map((_, i) => i < 3));
    const behind = (i: number) => race.karts[i].progress;
    const lastBot = Math.min(...race.karts.slice(3).map(k => k.progress));
    for (let i = 0; i < 3; i++) assert.ok(behind(i) < lastBot, 'person ' + i + ' starts behind every bot');
  }
  assert.throws(() => createRace('snow', people(9), fixed));
  assert.throws(() => createRace('circuit', [], fixed));
});

test('nothing moves before the countdown or during it', () => {
  const race = createRace('circuit', people(2), fixed);
  const start = race.karts.map(packKart);
  stepRace(race);
  assert.equal(race.time, 0);
  startRace(race);
  for (let n = 0; n < (COUNTDOWN - 0.1) / STEP; n++) stepRace(race);
  assert.equal(race.phase, 'countdown');
  assert.deepEqual(race.karts.map(packKart), start);
});

test('a server race ends, and every person gets one rank and a score', () => {
  const race = createRace('circuit', people(4), fixed);
  runRace(race);
  assert.equal(race.phase, 'ended');
  const result = results(race);
  assert.deepEqual(result.map(r => r.seat), [0, 1, 2, 3]);
  assert.deepEqual(result.map(r => r.rank).sort(), [1, 2, 3, 4]);
  for (const r of result) {
    assert.ok(race.karts[r.seat].finished !== null);
    assert.equal(r.score, race.karts.length - r.place + 1);
  }
  // Ranks follow the race order.
  const byRank = [...result].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) assert.ok(byRank[i].place > byRank[i - 1].place);
});

test('someone who never came does not finish, ranks last, scores 0, and nothing bumps into their kart', () => {
  const race = createRace('snow', people(2), fixed);
  runRace(race, [true, false]);
  assert.equal(race.phase, 'ended');
  const [here, away] = results(race);
  assert.equal(away.rank, 2);
  assert.equal(away.score, 0);
  assert.equal(race.karts[1].finished, null);
  assert.ok(here.score > 0);
  assert.ok(race.karts[1].progress < 0, 'the absent kart stays on the grid');
});

test('the page predicts the server exactly from a packed state and the same inputs', () => {
  const server = createRace('circuit', people(2), fixed);
  startRace(server);
  const drive = () => server.drivers.map((d, i) => (d.human ? botInput(server.karts[i], server.track, i ? 2 : -2) : null));
  for (let n = 0; n < 9 / STEP; n++) {
    server.inputs = drive();
    stepRace(server);
  }
  // The page gets the state, then drives the same 30 steps the server drives next.
  const page = server.karts.map(k => unpackKart(packKart(k), { ...k }));
  let time = server.time;
  for (let n = 0; n < 30; n++) {
    server.inputs = drive();
    const inputs = [...server.inputs];
    stepRace(server);
    time += STEP;
    advance(server.track, page, inputs, server.ghost, time);
  }
  page.forEach((k, i) => {
    const s = server.karts[i];
    assert.ok(Math.hypot(k.x - s.x, k.z - s.z) < 0.05, 'kart ' + i + ' is ' + Math.hypot(k.x - s.x, k.z - s.z).toFixed(3) + ' m off');
    assert.ok(Math.abs(k.progress - s.progress) < 0.05);
  });
});

test('a kart packs and unpacks to the same state', () => {
  const race = createRace('circuit', people(1), fixed);
  const k = { ...race.karts[0], finished: 123.5, air: true, speed: 12.345678 };
  const back = unpackKart(packKart(k), { ...race.karts[1] });
  assert.equal(back.finished, 123.5);
  assert.equal(back.air, true);
  assert.equal(back.offroad, false);
  assert.ok(Math.abs(back.speed - k.speed) < 1e-4);
  assert.equal(unpackKart(packKart(race.karts[0]), { ...k }).finished, null);
});

test('inputs from a player are checked and clamped', () => {
  assert.deepEqual(unpackInput([5, -3, 7]), { throttle: 1, steer: -1, drift: true, boost: true, reset: true });
  assert.deepEqual(unpackInput([0.5, 0, 0]), { throttle: 0.5, steer: 0, drift: false, boost: false, reset: false });
  for (const junk of [null, 'x', [1, 2], [1, 2, 'a'], [NaN, 0, 0], [Infinity, 0, 0], { 0: 1, 1: 1, 2: 1 }]) assert.equal(unpackInput(junk), null);
});

test('back on track never moves a kart along the lap', () => {
  const race = createRace('circuit', people(1), fixed);
  runRace(race);
  const k = race.karts[0];
  k.finished = null;
  k.x += 9;
  const progress = k.progress, index = k.index;
  rescue(k, race.track);
  assert.equal(k.progress, progress);
  assert.equal(k.index, index);
  assert.equal(k.speed, 0);
  assert.ok(Math.abs(k.lateral) < 0.5);
  assert.ok(KART.laps > 0);
});
