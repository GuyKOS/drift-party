import { challenges, gateLane } from './gates';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SNOW, snowUnderpasses, tunnels, underpasses, CITY, CIRCUIT, ARCADE, DESK, deckHalf, groundAt, heightAt, locate, sampleAt, TOWN } from './track';
import { finishRemaining, botInput, collideKarts, gridKart, KART, lapOf, standings, stepKart, type Input, type Kart } from './kart';

for (const track of [DESK, ARCADE, TOWN, CIRCUIT, CITY, SNOW]) {
const name = (what: string) => track.name + ': ' + what;

test(name('the track is a closed loop of evenly spaced samples'), () => {
  const { samples } = track;
  assert.ok(track.length > 400 && track.length < (track===CIRCUIT || track===SNOW ? 2500 : 1200), 'lap length ' + track.length);
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i], b = samples[(i + 1) % samples.length];
    const gap = Math.hypot(b.x - a.x, b.z - a.z);
    assert.ok(gap > 0.5 && gap < 1.5, 'gap ' + gap + ' at ' + i);
  }
});

test(name('no part of the track comes so close to another that the barriers would overlap, and no bend is tighter than the barrier'), () => {
  const { samples } = track;
  const n = samples.length;
  for (let i = 0; i < n; i += 3) {
    for (let j = i + 3; j < n; j += 3) {
      const along = Math.min(j - i, n - (j - i));
      // A bridge may cross over the road below.
      if (along < 80 || Math.abs(samples[i].y - samples[j].y) > 5) continue;
      const d = Math.hypot(samples[i].x - samples[j].x, samples[i].z - samples[j].z);
      assert.ok(d > track.barrier * 2 + 4, `samples ${i} and ${j} are ${d.toFixed(1)} m apart`);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = samples[(i - 6 + n) % n], b = samples[i], c = samples[(i + 6) % n];
    // Radius of the circle through three points.
    const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ca = Math.hypot(a.x - c.x, a.z - c.z);
    const area = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2;
    const radius = area < 1e-6 ? Infinity : (ab * bc * ca) / (4 * area);
    assert.ok(radius > track.barrier, `bend at ${i} has radius ${radius.toFixed(1)}`);
  }
});

test(name('locate finds the distance along the lap and the side of the road'), () => {
  const p = sampleAt(track, 200);
  const right = locate(track, p.x + -p.tz * 3, p.z + p.tx * 3);
  assert.ok(Math.abs(right.s - 200) < 1.5);
  assert.ok(Math.abs(right.lateral - 3) < 0.2);
  const left = locate(track, p.x - -p.tz * 3, p.z - p.tx * 3, right.index);
  assert.ok(Math.abs(left.lateral + 3) < 0.2);
});

test(name('the grid lines up behind the start line, two by two, nobody overlapping'), () => {
  const karts = Array.from({ length: 8 }, (_, i) => gridKart(track, i));
  for (const k of karts) assert.ok(k.progress < 0 && k.progress > -40);
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    assert.ok(Math.hypot(karts[i].x - karts[j].x, karts[i].z - karts[j].z) > KART.radius * 2);
  }
  assert.deepEqual(standings(karts), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test(name('bots race two laps: everyone finishes, laps count up, places follow the finish'), () => {
  const lanes = [-3, 3, -1.5, 1.5, 0, -2.5, 2.5, 0.8];
  if (track === CIRCUIT || track === SNOW) lanes.push(-4, 4, -2, 2);
  const karts: Kart[] = lanes.map((_, i) => gridKart(track, i, 0.88 + (i % 4) * 0.03));
  const dt = 1 / 30;
  let time = 0, maxLap = 1;
  while (time < (track===CIRCUIT || track===SNOW ? 480 : 240) && karts.some(k => k.finished === null)) {
    for (const [i, k] of karts.entries()) stepKart(k, botInput(k, track, lanes[i]), dt, track, time);
    collideKarts(karts);
    maxLap = Math.max(maxLap, lapOf(karts[0], track));
    time += dt;
  }
  const finishTimes = karts.map(k => k.finished);
  assert.ok(finishTimes.every(t => t !== null), 'unfinished after ' + time.toFixed(0) + ' s: ' + JSON.stringify(finishTimes));
  assert.equal(maxLap, KART.laps);
  const order = standings(karts);
  for (let i = 1; i < order.length; i++) assert.ok(karts[order[i - 1]].finished! <= karts[order[i]].finished!);
  // The winner averages somewhere between 36 and 115 km/h (the top speed is 108, more on boost pads).
  const winner = karts[order[0]].finished!;
  const distance = KART.laps * track.length;
  assert.ok(winner > distance / 32 && winner < distance / 10, 'winner time ' + winner.toFixed(1));
});

test(name('driving straight into the barrier stops the kart, cancels boost and allows recovery'), () => {
  const k = gridKart(track, 0);
  const p = track.samples[k.index];
  // Point straight at the right-hand barrier at full speed.
  k.heading = Math.atan2(-p.tz, p.tx);
  k.speed = KART.maxSpeed;
  k.boost = 3;
  for (let i = 0; i < 120 && !k.impact; i++) stepKart(k, { throttle: 1, steer: 0 }, 1 / 60, track, 0);
  assert.equal(k.impact, KART.wallPause);
  assert.equal(k.speed, 0);
  assert.equal(k.boost, 0);
  for (let i = 0; i < 10; i++) stepKart(k, { throttle: 1, steer: 0 }, 1 / 60, track, 0);
  assert.equal(k.speed, 0);
  for (let i = 0; i < 10; i++) stepKart(k, { throttle: -1, steer: 0 }, 1 / 60, track, 0);
  assert.ok(k.speed < 0);
  assert.ok(Math.abs(k.lateral) <= track.barrier + 0.01);
  assert.ok(k.speed < KART.grassMax + 1);
});
}

test('Arcade Room: both ramps keep the kart grounded across lanes, including downhill boost', () => {
  for (const lane of [-4, -2, 0, 2, 4]) for (const turbo of [false, true]) {
    const k = gridKart(ARCADE, 0);
    for (let frame = 0; frame < 3600 && k.progress < ARCADE.length; frame++) {
      if (turbo && k.s > 270 && k.s < 400) k.boost = 1;
      stepKart(k, botInput(k, ARCADE, lane), 1 / 60, ARCADE, frame / 60);
      assert.ok(!k.air, 'airborne in lane ' + lane + ' at ' + k.s);
    }
    assert.ok(k.progress >= ARCADE.length);
  }
});

test('Arcade Room: a boost pad lifts you past the normal top speed for a moment', () => {
  const k = gridKart(ARCADE, 0);
  k.speed = KART.maxSpeed;
  let fastest = 0, boosted = false;
  for (let i = 0; i < 30 * 6; i++) {
    stepKart(k, botInput(k, ARCADE, ARCADE.boosts[0].lateral), 1 / 30, ARCADE, 0);
    boosted ||= k.boost > 0;
    fastest = Math.max(fastest, k.speed);
  }
  assert.ok(boosted, 'never touched the pad');
  assert.ok(fastest > KART.maxSpeed * 1.15, 'fastest ' + fastest.toFixed(1));
  assert.ok(k.speed <= KART.maxSpeed + 0.01, 'still boosting long after the pad');
});

test('Arcade Room: the bridge is high over the road it crosses, and karts on it do not touch karts under it', () => {
  const below = ARCADE.samples.reduce((best, p) => p.y < 1 && Math.hypot(p.x, p.z) < Math.hypot(best.x, best.z) ? p : best);
  const above = ARCADE.samples.reduce((best, p) => p.y > 5 && Math.hypot(p.x, p.z) < Math.hypot(best.x, best.z) ? p : best);
  assert.ok(Math.hypot(below.x - above.x, below.z - above.z) < 2);
  assert.ok(above.y - below.y > 10);
  const a = gridKart(ARCADE, 0), b = gridKart(ARCADE, 1);
  Object.assign(a, { x: 0, z: 0, y: below.y });
  Object.assign(b, { x: 0.5, z: 0.2, y: above.y });
  collideKarts([a, b]);
  assert.deepEqual([a.x, a.z, b.x, b.z], [0, 0, 0.5, 0.2]);
});

/** A kart on the centre line at `s`, facing along the track, at `speed`. */
function kartAt(s: number, speed: number, lateral = 0): Kart {
  const p = sampleAt(TOWN, s);
  const k = gridKart(TOWN, 0);
  const where = locate(TOWN, p.x - p.tz * lateral, p.z + p.tx * lateral, TOWN.samples.indexOf(p));
  Object.assign(k, { x: p.x - p.tz * lateral, z: p.z + p.tx * lateral, heading: Math.atan2(p.tx, p.tz), speed, index: where.index, s: where.s, lateral: where.lateral, progress: where.s, y: groundAt(TOWN, where.s, where.lateral) });
  return k;
}
const drive = (k: Kart, seconds: number, input: Input, each?: (k: Kart) => void) => {
  for (let i = 0; i < seconds * 60; i++) { stepKart(k, input, 1 / 60, TOWN, 0); each?.(k); }
};

test('Toy Town: a kicker ramp throws you into the air and you land further on', () => {
  const k = kartAt(530, KART.maxSpeed);
  let flew = 0, highest = 0, takeoff = 0, landing = 0;
  drive(k, 3, { throttle: 1, steer: 0 }, k => {
    if (k.air) { flew += 1 / 60; highest = Math.max(highest, k.y - heightAt(TOWN, k.s)); takeoff ||= k.s; }
    else if (takeoff && !landing) landing = k.s;
  });
  assert.ok(flew > 0.5, 'in the air for ' + flew.toFixed(2) + ' s');
  assert.ok(highest > 1.5, 'highest ' + highest.toFixed(2));
  assert.ok(landing - takeoff > 15, 'flew ' + (landing - takeoff).toFixed(1) + ' m');
  assert.equal(k.air, false);
});

test('Toy Town: you can drive over the bridge, its railings keep you on, and its side is a wall from below', () => {
  const k = kartAt(100, 20);
  while (k.s < 150) stepKart(k, botInput(k, TOWN, 0), 1 / 60, TOWN, 0);
  assert.ok(k.y > 4.4, 'on the bridge at ' + k.y.toFixed(1));
  // Steer hard into the railing: still on the deck.
  drive(k, 1, { throttle: 1, steer: 1 }, k => {
    if (k.s < 185) assert.ok(k.y > 4.4 && Math.abs(k.lateral) < deckHalf(TOWN), `y ${k.y.toFixed(2)} lateral ${k.lateral.toFixed(2)}`);
  });
  // Beside the bridge on the floor, steering into it: you stay on the floor, outside the deck.
  const side = kartAt(160, 15, -9);
  drive(side, 2, { throttle: 0.5, steer: 1 }, k => {
    assert.ok(k.y < 0.1 && Math.abs(k.lateral) > deckHalf(TOWN) - 0.01, `y ${k.y.toFixed(2)} lateral ${k.lateral.toFixed(2)}`);
  });
});

test('drifting turns tighter than steering, and a full meter waits for manual boost', () => {
  const turned = (input: Input) => {
    const k = gridKart(DESK, 0);
    k.speed = 26;
    const start = k.heading;
    for (let i = 0; i < 60; i++) stepKart(k, input, 1 / 60, { ...DESK, barrier: 999 }, 0);
    return { k, angle: Math.abs(Math.atan2(Math.sin(k.heading - start), Math.cos(k.heading - start))) };
  };
  const plain = turned({ throttle: 1, steer: 1 });
  const drifted = turned({ throttle: 1, steer: 1, drift: true });
  assert.ok(drifted.angle > plain.angle * 1.2, `drift ${drifted.angle.toFixed(2)} vs ${plain.angle.toFixed(2)}`);
  assert.equal(drifted.k.drift, 1);
  // Hold it for 2 s, then let go.
  const k = gridKart(DESK, 0);
  k.speed = 26;
  const open = { ...DESK, barrier: 999 };
  for (let i = 0; i < 120; i++) stepKart(k, { throttle: 1, steer: 1, drift: true }, 1 / 60, open, 0);
  assert.equal(k.charge, KART.fullCharge);
  stepKart(k, { throttle: 1, steer: 0 }, 1 / 60, open, 0);
  assert.equal(k.drift, 0);
  assert.equal(k.boost, 0);
  assert.equal(k.charge, KART.fullCharge);
  const speed = k.speed;
  stepKart(k, { throttle: 1, steer: 0, boost: true }, 1 / 60, open, 0);
  assert.equal(k.charge, 0);
  assert.ok(k.boost > KART.turboTime - 0.02 && k.speed > speed);
  for (let i = 0; i < 130; i++) stepKart(k, { throttle: 1, steer: 0 }, 1 / 60, open, 0);
  assert.equal(k.boost, 0);
});

test('partial drift energy survives release, early presses and subsequent corners', () => {
  const k = gridKart(DESK, 0);
  const open = { ...DESK, barrier: 999 };
  k.speed = 24;
  const slide = () => {
    for (let i = 0; i < 52; i++) stepKart(k, { throttle: 1, steer: 1, drift: true }, 1 / 60, open, 0);
  };
  slide();
  const saved = k.charge;
  assert.ok(saved > 0 && saved < KART.fullCharge);
  stepKart(k, { throttle: 1, steer: 0, boost: true }, 1 / 60, open, 0);
  assert.equal(k.boost, 0);
  assert.equal(k.charge, saved);
  slide();
  assert.ok(k.charge > saved);
  k.charge = KART.fullCharge;
  k.boost = 0.6;
  stepKart(k, { throttle: 1, steer: 0, boost: true }, 1 / 60, open, 0);
  assert.equal(k.charge, KART.fullCharge);
});

test('Harbor Grand Prix: launch reaches about 72 km/h at two seconds and the first pad boosts the kart', () => {
  const k = gridKart(CIRCUIT, 11);
  for (let i = 0; i < 120; i++) stepKart(k, { throttle: 1, steer: 0 }, 1 / 60, CIRCUIT, i / 60);
  assert.ok(Math.abs(k.speed * 3.6 - 72) < 3);
  for (let i = 120; i < 360 && !k.boost; i++) stepKart(k, botInput(k, CIRCUIT, 0), 1 / 60, CIRCUIT, i / 60);
  assert.ok(k.boost > 0);
});

test('A rear tap slows the trailing kart briefly without repeated penalties', () => {
  const a = gridKart(CIRCUIT, 0), b = gridKart(CIRCUIT, 1);
  Object.assign(a, { x: 0, z: 0, heading: 0, speed: 25 });
  Object.assign(b, { x: 0, z: 2, heading: 0, speed: 19 });
  collideKarts([a, b]);
  assert.ok(a.speed < 25 && a.speed > 20 && b.speed > 19);
  const after = [a.speed, b.speed];
  b.z = a.z + 2;
  collideKarts([a, b]);
  assert.deepEqual([a.speed, b.speed], after);
});

test('A side impact nudges both karts apart and the recoil fades', () => {
  const a = gridKart(CIRCUIT, 0), b = gridKart(CIRCUIT, 1);
  Object.assign(a, { heading: Math.PI / 2 - 0.15, speed: 22 });
  Object.assign(b, { x: a.x, z: a.z + 2, heading: Math.PI / 2, speed: 22 });
  collideKarts([a, b]);
  assert.ok(a.recoil < 0 && b.recoil > 0 && b.speed < 22);
  for (let i = 0; i < 30; i++) stepKart(b, { steer: 0, throttle: 1 }, 1 / 60, CIRCUIT, i / 60);
  assert.ok(b.contactDelay === 0 && Math.abs(b.recoil) < 0.05);
});

test('Separating karts resolve overlap without a second hit', () => {
  const a = gridKart(CIRCUIT, 0), b = gridKart(CIRCUIT, 1);
  Object.assign(a, { x: 0, z: 0, heading: 0, speed: 10 });
  Object.assign(b, { x: 0, z: 2, heading: 0, speed: 20 });
  collideKarts([a, b]);
  assert.deepEqual([a.speed, b.speed], [10, 20]);
  assert.ok(b.z - a.z >= KART.radius * 2 - 1e-6);
});

test('drift stays grounded on a flat road and charges without a hop', () => {
  const k = gridKart(DESK, 0);
  k.speed = 23;
  const open = { ...DESK, barrier: 999 };
  for (let i = 0; i < 40; i++) {
    stepKart(k, { throttle: 1, steer: i < 5 ? 0 : 1, drift: true }, 1 / 60, open, i / 60);
    assert.equal(k.drift, i < 5 ? 0 : 1);
    assert.equal(k.air, false);
    assert.equal(k.vy, 0);
    assert.equal(k.y, 0);
    if (i > 5) assert.ok(k.charge > 0);
  }
});

test('finishers keep driving independently of input and do not affect active racers', () => {
  const k = gridKart(CIRCUIT, 0);
  Object.assign(k, { finished: 123, progress: CIRCUIT.length * KART.laps, speed: 25 });
  const result = k.progress;
  const other = { ...k, finished: null, x: k.x + 0.3 };
  const before = { ...other };
  collideKarts([k, other]);
  assert.deepEqual(other, before);
  const copy = { ...k };
  for (let i = 0; i < 900; i++) {
    stepKart(k, { steer: -1, throttle: -1, drift: true, boost: true }, 1 / 60, CIRCUIT, 124 + i / 60);
    stepKart(copy, { steer: 1, throttle: 1 }, 1 / 60, CIRCUIT, 124 + i / 60);
  }
  assert.deepEqual(k, copy);
  assert.ok(k.s > 250 && k.speed > 5);
  assert.equal(k.finished, 123);
  assert.equal(k.progress, result);
});

test('results wait for the last kart or 30 seconds from the winner', () => {
  const field = [gridKart(TOWN, 0), gridKart(TOWN, 1)];
  assert.equal(finishRemaining(field, 50), Infinity);
  field[1].finished = 60;
  assert.equal(finishRemaining(field, 72), 18);
  assert.equal(finishRemaining(field, 90), 0);
  field[0].finished = 78;
  assert.equal(finishRemaining(field, 78), 0);
});

test('autopilot after timeout moves the kart without changing a DNF into a finish', () => {
  const k = gridKart(DESK, 0);
  const progress = k.progress = DESK.length * KART.laps - 1;
  const start = k.x;
  k.speed = 20;
  for (let i = 0; i < 150; i++) stepKart(k, { throttle: -1, steer: -1 }, 1 / 60, DESK, 140, true);
  assert.ok(k.x - start > 40);
  assert.equal(k.finished, null);
  assert.equal(k.progress, progress);
});

for (const [track,c] of challenges) {
  test(track.name + ' gate eligibility, reward and replay protection', () => {
    const gate = c.gates[0];
    const p = sampleAt(track, gate.s);
    function cross(enabled: boolean, lastGate = -1, streak = 0) {
      const k = gridKart(track, 0);
      const lane = gateLane(c,gate,1) + (!enabled && c.mode !== 'jump' ? gate.radius + .6 : 0);
      Object.assign(k, {
        x:p.x-p.tz*lane-p.tx*.12,z:p.z+p.tx*lane-p.tz*.12,
        s:p.s-.12, progress:p.s-.12,index:track.samples.indexOf(p), lateral:lane,
        y:p.y, speed:20, heading:Math.atan2(p.tx,p.tz), lastGate, streak,
      });
      if (enabled && c.mode === 'jump') { k.y = 2; k.air = true; }
      stepKart(k,{throttle:1,steer:enabled ? 1 : 0},1/60,track,1);
      return k;
    }
    const hit = cross(true);
    assert.equal(hit.rewardAt,1);
    assert.equal(cross(false).streak,0);
    assert.equal(cross(true,hit.lastGate).rewardAt,-100);
    if (c.mode==='chain') assert.ok(cross(true,-1,2).boost > hit.boost);
    else if (c.mode==='jump') assert.ok(hit.boost>0);
    else assert.equal(hit.charge, c.mode==='moving'?KART.fullCharge/2:KART.fullCharge);
  });
}

test('Harbor: every underpass has an overhead road and both tunnels have level floors', () => {
  for (const s of underpasses) {
    const low=sampleAt(CIRCUIT,s);
    assert.equal(low.y,0);
    assert.ok(CIRCUIT.samples.some(p=>Math.hypot(p.x-low.x,p.z-low.z)<1.6 && p.y>=9));
  }
  for(const [start,end] of tunnels){
    assert.ok(end-start>=100);
    for(let s=start;s<=end;s++) assert.equal(heightAt(CIRCUIT,s),0);
  }
});
test('Harbor: three racing lines jump only at the four marked lips and stay grounded on bridges', () => {
  for(const lane of [-4,0,4]){
    const k=gridKart(CIRCUIT,0);
    const launches:number[]=[];
    for(let frame=0;frame<11000 && k.progress<CIRCUIT.length;frame++){
      const airborne=k.air;
      stepKart(k,botInput(k,CIRCUIT,lane),1/60,CIRCUIT,frame/60);
      if(k.air && !airborne) launches.push(Math.floor(k.s));
      if(k.air) assert.ok(CIRCUIT.jumps!.some(r=>k.s>=r.from+r.up && k.s<r.from+r.up+43));
    }
    assert.ok(k.progress>=CIRCUIT.length);
    assert.deepEqual(launches,[80,477,1004,1609]);
  }
});

test('Harbor has no bonus gates and still charges turbo through steering drifts',()=>{
  assert.equal(challenges.has(CIRCUIT),false);
  const k=gridKart(CIRCUIT,0);
  k.speed=24;
  for(let i=0;i<15;i++)stepKart(k,{throttle:1,steer:1,drift:true},1/60,CIRCUIT,i/60);
  assert.ok(k.charge>0 && k.charge<KART.fullCharge);
});

test('Harbor: each jump launches and lands at cruising and turbo speeds',()=>{
  for(const ramp of CIRCUIT.jumps!) for(const turbo of [false,true]){
    const k=gridKart(CIRCUIT,0),p=sampleAt(CIRCUIT,ramp.from);
    Object.assign(k,{x:p.x,z:p.z,s:p.s,index:p.s,progress:p.s,heading:Math.atan2(p.tx,p.tz),speed:turbo?42:24,boost:turbo?2:0});
    let frames=0,peak=0;
    for(let i=0;i<120;i++){
      stepKart(k,botInput(k,CIRCUIT,0),1/60,CIRCUIT,i/60);
      if(k.air){frames++;peak=Math.max(peak,k.y)}
      else if(frames)break;
    }
    assert.ok(frames>=20 && peak>ramp.height+.25);
    assert.ok(!k.air && k.y===0 && !k.impact);
  }
});

test('Snowbell: all four crossings have an elevated road above a flat underpass', () => {
  assert.equal(snowUnderpasses.length,4);
  for (const s of snowUnderpasses) {
    const low=sampleAt(SNOW,s);
    assert.equal(low.y,0);
    assert.ok(SNOW.samples.some(p=>Math.hypot(p.x-low.x,p.z-low.z)<2 && p.y>=9));
  }
});

import { cupTable } from './cup';
test('Grand Prix ranks by total time over both courses, finishers of both first, ties by the final race',()=>{
  const first={id:'snow',order:[0,1,2],times:[100,120,null]};
  const last={id:'circuit',order:[1,0,2],times:[110,100,90]};
  // 0: 210, 1: 220, 2: one race only (DNF on the first course), so last despite the best single time.
  assert.deepEqual(cupTable(first,last).map(r=>[r.id,r.total]),[[0,210],[1,220],[2,90]]);
  last.times[0]=120;
  // 0 and 1 both at 220: the final race's order (1 ahead) decides.
  assert.deepEqual(cupTable(first,last).map(r=>r.id),[1,0,2]);
});

test('Both circuits keep bridge grades gentle and continuous in both directions', () => {
  for (const track of [CIRCUIT, SNOW]) {
    for (const p of track.samples) {
      if (!p.rail) continue;
      for (let s = p.s; s < p.s + 1; s += 0.25) {
        const grade = (heightAt(track, s + 0.25) - heightAt(track, s - 0.25)) / 0.5;
        assert.ok(Math.abs(grade) < 0.32, track.name + ' slope at ' + s);
      }
    }
  }
});

for (const track of [CIRCUIT, SNOW]) {
  test(track.name + ': shallow impacts stop the kart on either rail, including bridges and drifts', () => {
    const bridge = track.samples.findIndex(p => p.rail && p.y > 5);
    for (const index of [0, bridge]) for (const side of [-1, 1]) for (const drifting of [false, true]) {
      const p = track.samples[index], lateral = side * (track.barrier - .01);
      const x = p.x - p.tz * lateral, z = p.z + p.tx * lateral;
      const k = gridKart(track, 0);
      const slip = drifting ? side * .2 : 0;
      Object.assign(k, { index, x, z, y: p.y, lateral, s: p.s, speed: 39, boost: .6,
        heading: Math.atan2(p.tx, p.tz) - side * .18 - slip, slip, drift: drifting ? side : 0 });
      stepKart(k, { throttle: 1, steer: 0, drift: drifting }, 1 / 60, track, 0);
      assert.equal(k.impact, KART.wallPause);
      assert.equal(k.speed, 0);
      assert.equal(k.boost, 0);
      assert.equal(k.drift, 0);
      assert.ok(Math.abs(k.lateral) <= track.barrier + .01);
      const stopped = [k.x, k.z];
      stepKart(k, { throttle: 1, steer: side, drift: true }, 1 / 60, track, 1 / 60);
      assert.deepEqual([k.x, k.z], stopped);
    }
  });

  test(track.name + ': driving close to a rail without touching it does not stop the kart', () => {
    const p = track.samples[0];
    for (const side of [-1, 1]) {
      const k = gridKart(track, 0);
      const lateral = side * (track.barrier - .1);
      Object.assign(k, { index: 0, x: p.x - p.tz * lateral, z: p.z + p.tx * lateral,
        y: p.y, lateral, s: p.s, speed: 30, heading: Math.atan2(p.tx, p.tz) });
      stepKart(k, { throttle: 1, steer: 0 }, 1 / 60, track, 0);
      assert.equal(k.impact, 0);
      assert.ok(k.speed >= 30);
    }
  });
}
