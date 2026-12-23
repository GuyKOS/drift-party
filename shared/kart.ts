import { challenges, gateLane } from './gates';
/**
 * Kart driving: arcade physics, laps, places and bots. Pure functions over plain data, so the server can run the
 * race and the client can predict it with the same code. Metres, seconds, radians (heading 0 = +z; a higher
 * heading turns left, toward +x).
 */
import { deckHalf, groundAt, heightAt, locate, sampleAt, type Track } from './track';

export const KART = {
  /** Top speed on asphalt (m/s, about 108 km/h). */
  maxSpeed: 30,
  accel: 15,
  brake: 32,
  /** Slowing down with no throttle (m/s²). */
  coast: 5,
  reverseMax: 8,
  /** Turn rate at full lock (rad/s); less at top speed, nothing when stopped. */
  steerRate: 2.3,
  /** On the grass past the curb: top speed and how hard it drags you down to it. */
  grassMax: 12,
  grassDrag: 22,
  /** The curb past the asphalt still counts as track (metres). */
  curb: 1.2,
  wallPause: 0.24,
  /** Karts are circles of this radius when they touch. */
  radius: 1.15,
  laps: 2,
  /** Boost pads: how long the boost lasts (s), top speed while it does (× normal), and the pad's size. */
  boostTime: 1.25,
  boostSpeed: 1.35,
  padHalfLength: 3.6,
  padHalfWidth: 2.2,
  /** Karts further apart in height than this (one on the bridge, one under it) don't touch. */
  levels: 3,
  /** Falling (m/s², more than real so jumps stay snappy). */
  gravity: 28,
  /** In the air you can only turn this much (× normal). */
  airSteer: 0.3,
  /** The highest step you can drive up; anything higher is a wall (the side of a ramp or a bridge). */
  climb: 0.7,
  /** Drifting: the least speed to start, how far the nose points into the corner
   *  past the way you travel, and the speed it costs (m/s²). */
  driftMin: 12,
  slip: 0.34,
  driftDrag: 2,
  /** Grounded drift charge carries across corners until the driver spends it. */
  fullCharge: 1.7,
  turboTime: 2,
};

export type Kart = {
  x: number; z: number; heading: number;
  /** Height of the kart (on the road, or in the air), and how fast it is rising; in the air after a jump. */
  y: number; vy: number; air: boolean;
  /** Drifting: -1 left, 1 right, 0 not. `slip` is the angle between the nose and the way it travels;
   *  `charge` is stored drift energy in weighted seconds. */
  drift: number; slip: number; charge: number;
  /** Seconds of boost left from a boost pad or manual turbo. */
  boost: number;
  lastGate: number; streak: number; rewardAt: number;
  /** Forward speed (m/s); negative when reversing. */
  speed: number;
  /** Wall pause, exit angle, impact strength and direction toward the wall. */
  impact: number; recoveryHeading: number; force: number; hitX: number; hitZ: number;
  /** Sideways recoil (m/s) and seconds before another contact can jolt this kart. */
  recoil: number; contactDelay: number;
  /** Steering actually applied (-1 left .. 1 right), eased toward the input. */
  steer: number;
  /** Bots drive a little slower than the top speed (1 = full power). */
  power: number;
  /** Track position: nearest sample (search hint), distance along the lap, and offset from the centre line. */
  index: number; s: number; lateral: number;
  /** Distance driven along the course since the start line; a lap is track.length. Negative on the grid. */
  progress: number;
  /** Race time (s) when it crossed the line for the last time, or null. */
  finished: number | null;
  /** On grass this step (for dust and the sound). */
  offroad: boolean;
};

/** `drift`: the drift button is held (start a drift by holding it while you steer). `boost` spends a full drift
 *  charge; `reset` puts the kart back on the road (both are taps: true for one step). */
export type Input = { throttle: number; steer: number; drift?: boolean; boost?: boolean; reset?: boolean };

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Grid slot `i` (0 = pole): two columns, behind the start line, facing along the track. */
export function gridKart(track: Track, i: number, power = 1): Kart {
  const back = 7 + Math.floor(i / 2) * 6.5 + (i % 2) * 2;
  const p = sampleAt(track, track.length - back);
  const lateral = i % 2 ? 2.6 : -2.6;
  const x = p.x + -p.tz * lateral, z = p.z + p.tx * lateral;
  const where = locate(track, x, z, track.samples.indexOf(p));
  return {
    x, z, y: groundAt(track, where.s, where.lateral), vy: 0, air: false, drift: 0, slip: 0, charge: 0, boost: 0, lastGate: -1, streak: 0, rewardAt: -100, heading: Math.atan2(p.tx, p.tz), speed: 0, impact: 0, recoveryHeading: 0, force: 0, hitX: 0, hitZ: 0, recoil: 0, contactDelay: 0, steer: 0, power,
    index: where.index, s: where.s, lateral: where.lateral, progress: where.s - track.length,
    finished: null, offroad: false,
  };
}

/** Back on the centre line where the kart is, facing the right way, stopped. It never moves the kart along the lap. */
export function rescue(k: Kart, track: Track): void {
  const p = track.samples[k.index];
  const where = locate(track, p.x, p.z, k.index);
  Object.assign(k, {
    x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz), speed: 0, lateral: where.lateral, y: heightAt(track, where.s),
    vy: 0, air: false, drift: 0, slip: 0, impact: 0, recoil: 0, contactDelay: 0,
  });
}

/** One step of driving. `time` is the race clock (for the finish time). */
export function stepKart(k: Kart, input: Input, dt: number, track: Track, time: number, raceOver = false): void {
  if (k.impact > 0) {
    k.heading = wrap(k.heading + wrap(k.recoveryHeading - k.heading) * Math.min(1, dt / k.impact));
    k.impact = Math.max(0, k.impact - dt);
  }
  const racing = !raceOver && k.finished === null;
  // Finished drivers coast around the circuit under AI control.
  const controls = racing ? input : botInput(k, track, 0);
  const throttle = clamp(controls.throttle, -1, 1);
  const steerIn = clamp(controls.steer, -1, 1);
  const driftHeld = racing && !!input.drift;
  if (!k.impact && racing && input.boost && k.charge >= KART.fullCharge && k.boost <= 0 && k.speed >= 0) {
    k.charge = 0;
    k.boost = KART.turboTime;
  }
  const boosting = k.boost > 0;
  k.boost = Math.max(0, k.boost - dt);
  const acceleration = track.engine?.acceleration ?? KART.accel;
  const top = (track.engine?.speed ?? KART.maxSpeed) * k.power * (boosting ? KART.boostSpeed : 1);
  // Speed: only the wheels on the ground can change it.
  if (!k.air && !k.impact) {
    if (boosting && k.speed >= 0) k.speed = Math.min(top, k.speed + acceleration * 2.5 * dt);
    else if (throttle > 0) k.speed = k.speed < 0 ? k.speed + KART.brake * dt : k.speed > top ? k.speed : Math.min(top, k.speed + acceleration * throttle * dt * (1 - 0.5 * k.speed / top));
    else if (throttle < 0) k.speed = k.speed > 0 ? Math.max(0, k.speed - KART.brake * -throttle * dt) : Math.max(-KART.reverseMax, k.speed - acceleration * 0.6 * dt);
    else k.speed -= Math.sign(k.speed) * Math.min(Math.abs(k.speed), KART.coast * dt);
  }
  k.offroad = !k.air && Math.abs(k.lateral) > track.halfWidth + KART.curb;
  if (k.offroad && k.speed > KART.grassMax) k.speed = Math.max(KART.grassMax, k.speed - KART.grassDrag * dt);
  // After a boost, ease back down to the normal top speed.
  if (!boosting && k.speed > top) k.speed = Math.max(top, k.speed - KART.coast * 2 * dt);
  if (k.drift === 0) {
    if (driftHeld && !k.air && Math.abs(steerIn) > 0.3 && k.speed > KART.driftMin) {
      k.drift = Math.sign(steerIn);
    }
  } else if (!driftHeld || k.speed < KART.driftMin * 0.6) {
    k.drift = 0;
  } else if (!k.air) {
    // Steering into the drift charges it faster.
    if (!boosting) k.charge = Math.min(KART.fullCharge, k.charge + dt * (0.7 + 0.5 * Math.max(0, steerIn * k.drift)));
    k.speed = Math.max(0, k.speed - KART.driftDrag * dt);
  }
  // Steering: eased, weaker at top speed, none when stopped; reversing turns the other way. Drifting always
  // turns into the drift: the stick only makes it wider (0.5×) or tighter (1.5×).
  k.steer += (steerIn - k.steer) * Math.min(1, dt * 10);
  const grip = clamp(Math.abs(k.speed) / 6, 0, 1) * (1 - 0.4 * Math.abs(k.speed) / KART.maxSpeed);
  const turn = k.drift !== 0
    ? k.drift * (1 + 0.5 * k.steer * k.drift) * KART.steerRate * grip
    : k.steer * KART.steerRate * grip * (k.air ? KART.airSteer : 1);
  k.heading = wrap(k.heading - turn * Math.sign(k.speed) * dt);
  // Sliding: in a drift the nose points further into the corner than the kart travels.
  k.slip += ((k.drift ? k.drift * KART.slip : 0) - k.slip) * Math.min(1, dt * 5);
  const travel = k.heading + k.slip;
  const fx = Math.sin(travel), fz = Math.cos(travel);
  k.x += (fx * k.speed - fz * k.recoil) * dt;
  k.z += (fz * k.speed + fx * k.recoil) * dt;
  k.recoil *= Math.exp(-9 * dt);
  k.contactDelay = Math.max(0, k.contactDelay - dt);
  // Resolve penetration even during a pause, without restarting the impact.
  function stopAtWall(tx: number, tz: number, side: number) {
    if (!k.impact) {
      k.force = clamp(Math.hypot(k.speed, k.recoil) / KART.maxSpeed, 0.2, 1);
      k.impact = KART.wallPause;
      k.hitX = -tz * side;
      k.hitZ = tx * side;
      // Leave the nose slightly clear of the wall so held throttle can recover.
      const direction = Math.sin(k.heading) * tx + Math.cos(k.heading) * tz < -0.05 ? -1 : 1;
      k.recoveryHeading = Math.atan2(tx * direction - 0.12 * k.hitX, tz * direction - 0.12 * k.hitZ);
    }
    k.speed = k.recoil = k.boost = k.slip = k.drift = 0;
  }
  // Where on the track; the barrier (or a bridge's railing) pushes you back and costs speed.
  let where = locate(track, k.x, k.z, k.index);
  // Slot roads draw one continuous rail at the same width on and off bridges.
  const onBridge = !track.slotRoad && k.y > 0.5 && track.samples[where.index].rail;
  const limit = onBridge ? deckHalf(track) - 0.9 : track.barrier;
  if (Math.abs(where.lateral) > limit) {
    const p = track.samples[where.index];
    const side = Math.sign(where.lateral);
    const outward = side * (fz * p.tx - fx * p.tz) * Math.sign(k.speed);
    // A glancing contact slides along the rail. Only a steep hit triggers the crash pause.
    const scrape = track.slotRoad && !k.impact && outward < Math.sin(Math.PI / 12);
    const over = where.lateral - side * (limit - (scrape ? .01 : .18));
    k.x -= -p.tz * over;
    k.z -= p.tx * over;
    if (scrape) {
      // Rail friction also applies when another kart pushes us against the wall.
      k.speed *= Math.exp(-dt);
      if (outward > 0) {
        const angle = Math.min(Math.asin(outward), 3 * dt);
        k.heading = wrap(k.heading + side * Math.sign(fx * p.tx + fz * p.tz) * angle);
        k.speed *= Math.sqrt(1 - outward * outward);
      }
      k.recoil = 0;
    } else stopAtWall(p.tx, p.tz, side);
    where = locate(track, k.x, k.z, where.index);
  }
  // The side of a ramp or a raised road is a wall: stop outside it.
  let ground = groundAt(track, where.s, where.lateral);
  if (ground > k.y + KART.climb) {
    const p = track.samples[where.index];
    const out = Math.sign(where.lateral || 1) * (deckHalf(track) + 0.18) - where.lateral;
    k.x += -p.tz * out;
    k.z += p.tx * out;
    stopAtWall(p.tx, p.tz, -Math.sign(where.lateral || 1));
    where = locate(track, k.x, k.z, where.index);
    ground = groundAt(track, where.s, where.lateral);
  }
  // Launch at the lip even if a step would sample halfway down the vertical face.
  if (track.jumps && !k.air && k.speed > 0 && !k.impact) {
    for (const ramp of track.jumps) {
      const lip = ramp.from + ramp.up;
      if (k.s < lip && where.s >= lip && where.s - k.s < 5) {
        k.air = true;
        k.y = ramp.height;
        k.vy = Math.min(10, k.speed * 1.5 * ramp.height / ramp.up);
        break;
      }
    }
  }
  // Up and down: stick to the road unless it drops away faster than you fall, then fly until you land.
  if (k.air) {
    k.vy -= KART.gravity * dt;
    k.y += k.vy * dt;
    if (k.y <= ground) {
      k.y = ground;
      k.vy = 0;
      k.air = false;
    }
  } else {
    const vy = k.vy - KART.gravity * dt, fly = k.y + vy * dt;
    if (fly > ground + 0.02) {
      k.air = true;
      k.vy = vy;
      k.y = fly;
    } else {
      k.vy = clamp((ground - k.y) / dt, -30, 30);
      k.y = ground;
    }
  }
  // Progress along the course: the change in s, wrapped, so crossing the line adds up instead of jumping.
  let ds = where.s - k.s;
  if (ds > track.length / 2) ds -= track.length;
  if (ds < -track.length / 2) ds += track.length;
  const challenge = challenges.get(track);
  if (challenge && racing && ds > 0 && k.speed > 0 && !k.impact) {
    for (const gate of challenge.gates) {
      if (k.s >= gate.s || where.s < gate.s) continue;
      // Progress is unwrapped, so reversing across a gate cannot farm it.
      const serial = Math.round((k.progress - k.s) / track.length) * track.length + gate.s;
      if (serial <= k.lastGate) continue;
      k.lastGate = serial;
      const hit = Math.abs(where.lateral - gateLane(challenge, gate, time)) <= gate.radius
        && (challenge.mode !== 'jump' || k.air);
      if (!hit) { k.streak = 0; continue; }
      k.streak++;
      k.rewardAt = time;
      if (challenge.mode === 'magic') k.charge = KART.fullCharge;
      else if (challenge.mode === 'moving') k.charge = Math.min(KART.fullCharge, k.charge + KART.fullCharge / 2);
      else {
        const duration = challenge.mode === 'chain' ? Math.min(1.6, .45 + .25 * k.streak) : 1.1;
        k.boost = Math.max(k.boost, duration);
      }
    }
  }
  if (racing) k.progress += ds;
  k.index = where.index;
  k.s = where.s;
  k.lateral = where.lateral;
  for (const pad of track.boosts) {
    let along = Math.abs(where.s - pad.s);
    along = Math.min(along, track.length - along);
    if (!k.impact && !k.air && along < KART.padHalfLength && Math.abs(where.lateral - pad.lateral) < KART.padHalfWidth) k.boost = Math.max(k.boost, KART.boostTime);
  }
  if (racing && k.progress >= KART.laps * track.length) k.finished = time;
}

/** Apply a short, capped impulse. A scrape costs a little speed even at a shallow angle. */
function bumpKart(k: Kart, forward: number, side: number, impulse: number) {
  if (k.impact || k.contactDelay > 0) return;
  const drag = Math.min(Math.abs(k.speed) * 0.06, impulse * 0.45);
  k.speed += forward * impulse - Math.sign(k.speed) * drag;
  k.recoil = clamp(k.recoil + side * impulse, -3.5, 3.5);
  k.contactDelay = 0.22;
}

/** Always resolve overlap, but only kick when the karts are moving together. */
export function collideKarts(karts: Kart[]): void {
  const r2 = (KART.radius * 2) ** 2;
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      if (a.finished !== null || b.finished !== null) continue;
      const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
      if (d2 >= r2 || Math.abs(a.y - b.y) > KART.levels) continue;
      const d = Math.sqrt(d2), push = (KART.radius * 2 - d) / 2, nx = d ? dx / d : 1, nz = d ? dz / d : 0;
      a.x -= nx * push; a.z -= nz * push;
      b.x += nx * push; b.z += nz * push;
      const ax = Math.sin(a.heading + a.slip), az = Math.cos(a.heading + a.slip);
      const bx = Math.sin(b.heading + b.slip), bz = Math.cos(b.heading + b.slip);
      const af = ax * nx + az * nz, ar = ax * nz - az * nx;
      const bf = bx * nx + bz * nz, br = bx * nz - bz * nx;
      const closing = a.speed * af + a.recoil * ar - b.speed * bf - b.recoil * br;
      if (closing < 0.35) continue;
      const impulse = Math.min(3.5, 0.65 + closing * 0.35);
      bumpKart(a, -af, -ar, impulse);
      bumpKart(b, bf, br, impulse);
    }
  }
}

/** Seconds until results. The first finisher starts the final countdown. */
export function finishRemaining(karts: Kart[], now: number): number {
  let first = Infinity, pending = false;
  for (const k of karts) {
    if (k.finished === null) pending = true;
    else first = Math.min(first, k.finished);
  }
  return pending ? Math.max(0, first + 30 - now) : 0;
}

/** The lap a kart is on (1..laps), for the display. */
export const lapOf = (k: Kart, track: Track) => clamp(Math.floor(k.progress / track.length) + 1, 1, KART.laps);

/** Places: finishers by finish time, then everyone else by how far along they are. Returns kart indices, first place first. */
export function standings(karts: Kart[]): number[] {
  return karts.map((_, i) => i).sort((i, j) => {
    const a = karts[i], b = karts[j];
    if (a.finished !== null || b.finished !== null) return (a.finished ?? Infinity) - (b.finished ?? Infinity);
    return b.progress - a.progress;
  });
}

/**
 * A bot's input: aim at a point down the track (further ahead the faster it goes), keeping to its lane,
 * and lift off for sharp bends.
 */
export function botInput(k: Kart, track: Track, lane: number): Input {
  const ahead = sampleAt(track, k.s + 9 + Math.max(0, k.speed) * 0.45);
  const tx = ahead.x + -ahead.tz * lane, tz = ahead.z + ahead.tx * lane;
  const diff = wrap(Math.atan2(tx - k.x, tz - k.z) - k.heading);
  // A higher heading is a left turn, so a target to the left (positive diff) needs negative (left) steer.
  const steer = clamp(-diff * 2.6, -1, 1);
  const throttle = Math.abs(diff) > 0.5 && k.speed > 16 ? 0.2 : 1;
  return { throttle, steer };
}
