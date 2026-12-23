import assert from 'node:assert/strict';
import test from 'node:test';
import { availableDrivers, drivers, isDriver, VEHICLES } from './looks';
import { pressKey, driftPressed } from '../client/race/keyboard';
import { correction, easePose, reconcile } from '../client/race/correction';
import { CIRCUIT } from './track';
import { botInput, gridKart, KART, rescue } from './kart';
import { advance, COUNTDOWN, NOBODY_PLAYS, playing, createRace, drawCourse, gridSize, legOf, matchResults, MAX_RACE, nextLeg, otherCourse, packKart, results, startRace, STEP, stepRace, unpackInput, unpackKart, type Race } from './race';

const fixed = (n: number) => n - 1; // no shuffle
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ name: 'P' + i, vehicle: 0, driver: 0 }));

test('the first circuit comes from the distinct votes or all circuits when nobody voted', () => {
  assert.equal(drawCourse(['snow', 'snow', null], 3, () => 0), 'snow');
  assert.equal(drawCourse(['circuit', null], 2, fixed), 'circuit');
  assert.equal(drawCourse(['snow', 'snow', 'circuit'], 3, n => {
    assert.equal(n, 2);
    return 0;
  }), 'circuit');
  assert.equal(drawCourse(['snow', 'circuit'], 2, fixed), 'snow');
  assert.notEqual(drawCourse([null, null], 2, () => 0), drawCourse([null, null], 2, fixed));
});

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

test('a race has only the people, one kart each, in a shuffled grid order', () => {
  for (const course of ['circuit', 'snow'] as const) {
    const race = createRace(course, people(3), fixed);
    assert.equal(race.karts.length, 3);
    assert.ok(race.drivers.every(d => d.human), 'no bots');
    assert.deepEqual(race.drivers.map(d => d.name), people(3).map(p => p.name));
    assert.equal(new Set(race.karts.map(k => k.progress)).size, 3, 'each on its own grid slot');
  }
  assert.throws(() => createRace('snow', people(7), fixed));
  assert.throws(() => createRace('circuit', [], fixed));
});

test('with bots asked for, bots fill the grid and the people start at the back', () => {
  for (const course of ['circuit', 'snow'] as const) {
    const race = createRace(course, people(3), fixed, true);
    assert.equal(race.karts.length, gridSize(course));
    assert.deepEqual(race.drivers.map(d => d.human), race.drivers.map((_, i) => i < 3));
    const lastBot = Math.min(...race.karts.slice(3).map(k => k.progress));
    for (let i = 0; i < 3; i++) assert.ok(race.karts[i].progress < lastBot, 'person ' + i + ' starts behind every bot');
  }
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

test('A match is two races: the second keeps the drivers on the other course, people at the back again', () => {
  const first = createRace('circuit', [{ name: 'A', vehicle: 1, driver: 2 }, { name: 'B', vehicle: 0, driver: 3 }], n => n - 1);
  const second = nextLeg(first, otherCourse(first.course), () => 0);
  assert.equal(second.course, 'snow');
  assert.equal(second.phase, 'waiting');
  assert.deepEqual(second.drivers.map(d => [d.name, d.vehicle, d.driver, d.human]), first.drivers.map(d => [d.name, d.vehicle, d.driver, d.human]));
  assert.notEqual(second.drivers[0], first.drivers[0], 'a copy, not the same objects');
  assert.equal(second.karts.length, 2, 'still only the people');
  assert.deepEqual(second.ghost, [true, true]);
});

test('The match result ranks people over both races by total time, finishers of both first', () => {
  const race = createRace('circuit', [{ name: 'A', vehicle: 0, driver: 0 }, { name: 'B', vehicle: 0, driver: 0 }, { name: 'C', vehicle: 0, driver: 0 }], () => 0);
  const n = race.karts.length;
  const order = (...front: number[]) => [...front, ...Array.from({ length: n }, (_, i) => i).filter(i => !front.includes(i))];
  const times = (t: Record<number, number | null>) => Array.from({ length: n }, (_, i) => (i in t ? t[i] : 300_000 + i));
  // A wins race 1 by a lot, B wins race 2 by a little: A is ahead on total time. C did not finish race 2.
  const first = { id: 'circuit', order: order(0, 1, 2), times: times({ 0: 200_000, 1: 220_000, 2: 210_000 }) };
  const last = { id: 'snow', order: order(1, 0, 2), times: times({ 0: 215_000, 1: 210_000, 2: null }) };
  const result = matchResults(first, last, race.drivers);
  assert.deepEqual(result.map(r => [r.seat, r.rank]), [[0, 1], [1, 2], [2, 3]]);
  // Race points over both (3 karts): A 3 + 2, B 2 + 3, C 1 + 0.
  assert.deepEqual(result.map(r => r.score), [5, 5, 1]);
});

test('A finished race is kept as its order and times from the green light', () => {
  const race = createRace('circuit', [{ name: 'A', vehicle: 0, driver: 0 }, { name: 'B', vehicle: 0, driver: 0 }], () => 0);
  race.karts[0].finished = COUNTDOWN + 200.5;
  const leg = legOf(race);
  assert.equal(leg.id, 'circuit');
  assert.equal(leg.times[0], 200_500);
  assert.equal(leg.times[1], null);
  assert.equal(leg.order[0], 0);
});

test('Someone AFK stays in the race: it ends 30 s after the first kart over the line, by that order', () => {
  const race = createRace('circuit', people(2), fixed);
  race.ghost = [false, false];
  startRace(race);
  for (let n = 0; n < (COUNTDOWN + MAX_RACE + 5) / STEP && race.phase !== 'ended'; n++) {
    // Seat 0 races; seat 1 holds nothing the whole time.
    race.inputs[0] = botInput(race.karts[0], race.track, 0);
    race.inputs[1] = { throttle: 0, steer: 0 };
    stepRace(race);
  }
  assert.equal(race.phase, 'ended');
  assert.equal(race.abandoned, false);
  assert.equal(race.ghost[1], false, 'still in the race, not a ghost');
  const winner = race.karts[0].finished;
  assert.ok(winner !== null && race.karts[1].finished === null);
  assert.ok(race.time <= winner + 30 + STEP, 'ended at ' + race.time + ', winner at ' + winner);
  assert.deepEqual(legOf(race).order, [0, 1]);
});

test('When nobody plays for NOBODY_PLAYS seconds the race stops with no result (abandoned)', () => {
  const race = createRace('snow', people(2), fixed);
  startRace(race);
  let steps = 0;
  while (race.phase !== 'ended' && steps < (COUNTDOWN + MAX_RACE) / STEP) {
    // Throttle alone (a phone left alone drives forward by itself) is not playing.
    race.inputs[0] = race.inputs[1] = { throttle: 1, steer: 0 };
    stepRace(race);
    steps++;
  }
  assert.equal(race.phase, 'ended');
  assert.equal(race.abandoned, true);
  assert.ok(Math.abs(race.time - (COUNTDOWN + NOBODY_PLAYS)) < 0.1, 'ended at ' + race.time);
});

test('One person playing now and then keeps the race going', () => {
  const race = createRace('snow', people(2), fixed);
  startRace(race);
  for (let n = 0; n < (COUNTDOWN + NOBODY_PLAYS + 30) / STEP && race.phase !== 'ended'; n++) {
    race.inputs[0] = { throttle: 0, steer: n % 3000 === 0 ? 1 : 0 }; // a tap every 50 s
    race.inputs[1] = { throttle: 0, steer: 0 };
    stepRace(race);
  }
  assert.equal(race.abandoned, false);
  assert.equal(race.phase, 'racing');
});

test('Holding the accelerator alone is not playing; steering, braking or drifting is', () => {
  assert.equal(playing({ throttle: 1, steer: 0 }), false);
  assert.equal(playing(null), false);
  assert.equal(playing({ throttle: 1, steer: -1 }), true);
  assert.equal(playing({ throttle: -1, steer: 0 }), true);
  assert.equal(playing({ throttle: 0, steer: 0, drift: true }), true);
});

test('Garage colours exclude claims but allow previews, changes and a full grid', () => {
  const roster = drivers.map((_, driver) => ({ driver }));
  const chosen = roster.map(() => true);
  assert.deepEqual(VEHICLES, [0, 4, 5, 6, 8, 9]);
  assert.ok(isDriver(5) && !isDriver(6) && !isDriver(7));
  assert.deepEqual(availableDrivers(roster, chosen), []);
  chosen[3] = false;
  assert.deepEqual(availableDrivers(roster, chosen), [3]);
  roster[5].driver = 3;
  assert.deepEqual(availableDrivers(roster, chosen), [5]);
  chosen[5] = false;
  assert.deepEqual(availableDrivers(roster, chosen), [3, 5]);
});

test('Both circuits allow six human drivers and reject a seventh', () => {
  for (const course of ['circuit', 'snow'] as const) {
    assert.equal(createRace(course, people(6), fixed).drivers.length, 6);
    assert.throws(() => createRace(course, people(7), fixed), RangeError);
  }
});

test('delayed drift updates preserve both render endpoints and converge without a jump', () => {
  const before = { ...gridKart(CIRCUIT, 0), x: 0, slip: .34, heading: 3.13 };
  const previous = { ...before, x: -.4, slip: .32 };
  const offset = correction();
  const current = { ...before, x: 6.1, slip: 0, heading: -3.13 };
  reconcile(previous, before, current, offset);
  assert.ok(Math.abs(previous.x + offset.x + .4) < 1e-8);
  assert.ok(Math.abs(previous.slip + offset.slip - .32) < 1e-8);
  assert.ok(Math.abs(offset.heading) < .03);
  let x = 0;
  for (let i = 0; i < 120; i++) {
    const pose = { ...current };
    easePose(pose, offset, STEP);
    if (!i) assert.ok(pose.slip > .28);
    assert.ok(pose.x >= x && pose.x - x <= .250001);
    x = pose.x;
  }
  assert.ok(Math.abs(x - current.x) < .001);
  assert.equal(current.slip, 0);
});

test('a large relocation clears pending drift corrections', () => {
  const before = gridKart(CIRCUIT, 0);
  const previous = { ...before }, offset = { ...correction(), slip: .2 };
  const current = { ...before, x: before.x + 50 };
  reconcile(previous, before, current, offset);
  assert.deepEqual(previous, current);
  assert.deepEqual(offset, correction());
});

test('steering alone cannot restart drift after focus loss or a new leg', () => {
  for (const code of ['Space', 'ShiftLeft', 'ShiftRight']) for (const steer of ['KeyA', 'KeyD']) {
    const keys = new Set<string>();
    const shiftKey = code !== 'Space';
    pressKey(keys, { code, repeat: false, shiftKey });
    assert.ok(driftPressed(keys));
    keys.clear();
    pressKey(keys, { code, repeat: true, shiftKey });
    pressKey(keys, { code: steer, repeat: false, shiftKey });
    assert.ok(keys.has(steer));
    assert.equal(driftPressed(keys), false);
    pressKey(keys, { code, repeat: false, shiftKey });
    assert.ok(driftPressed(keys));
    if (shiftKey) {
      pressKey(keys, { code: steer, repeat: true, shiftKey: false });
      assert.equal(driftPressed(keys), false);
    }
  }
});
