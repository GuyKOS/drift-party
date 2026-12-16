/**
 * The race track: a closed loop through control points, sampled into a smooth centre line.
 * Pure maths (no three.js, no DOM): the server and the client use the same track.
 * Metres; x to the east, z to the south, y up. Headings are radians, 0 = +z, turning toward +x.
 */

/** A control point; y is the height of the road (0 = ground level, more on a bridge). */
export type Point = { x: number; z: number; y?: number };
/** A boost pad: where along the lap, and its offset from the centre line. */
export type Boost = { s: number; lateral: number };
export type Sample = {
  x: number; z: number;
  /** Height of the road surface. */
  y: number;
  /** A raised part with railings (a bridge): you can't drive off its sides. */
  rail?: boolean;
  /** Unit direction of travel. */
  tx: number; tz: number;
  /** Distance along the centre line from the start line. */
  s: number;
};
export type Track = {
  name: string;
  samples: Sample[];
  /** Length of one lap (metres). */
  length: number;
  /** Half the width of the asphalt. */
  halfWidth: number;
  /** From the centre line out to the barrier on either side (grass beyond the curb slows you). */
  barrier: number;
  /** Boost pads on the road (may be none). */
  boosts: Boost[];
  /** Continuous slot road with no launch ramps or open edges. */
  slotRoad?: boolean;
  jumps?: { from:number; up:number; height:number }[];
  engine?: { speed: number; acceleration: number };
};

/** A centripetal Catmull-Rom point between p1 and p2 (t in 0..1). */
function catmullRom(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Required<Point> {
  const knot = (a: Point, b: Point) => Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.z - a.z)));
  const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const lerp = (a: Point, b: Point, ta: number, tb: number) => {
    const w = (u - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * w, z: a.z + (b.z - a.z) * w, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * w };
  };
  const a1 = lerp(p0, p1, t0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2), b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/**
 * Builds a track from a closed loop of control points (the first is on the start line), about one sample per metre.
 * Distances along the lap are measured on the ground (the height does not add to them).
 */
export function buildTrack(name: string, points: Point[], halfWidth: number, barrier: number, step = 1): Track {
  const dense: Required<Point>[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n], p1 = points[i], p2 = points[(i + 1) % n], p3 = points[(i + 2) % n];
    const pieces = Math.max(8, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) * 2));
    for (let k = 0; k < pieces; k++) dense.push(catmullRom(p0, p1, p2, p3, k / pieces));
  }
  // Even spacing: walk the dense line and drop a sample every `step` metres.
  const even: Required<Point>[] = [dense[0]];
  let carry = 0;
  for (let i = 0; i < dense.length; i++) {
    const a = dense[i], b = dense[(i + 1) % dense.length];
    const seg = Math.hypot(b.x - a.x, b.z - a.z);
    let d = step - carry;
    while (d <= seg) {
      const w = d / seg;
      even.push({ x: a.x + (b.x - a.x) * w, z: a.z + (b.z - a.z) * w, y: a.y + (b.y - a.y) * w });
      d += step;
    }
    carry = seg - (d - step);
  }
  // The last sample may sit on top of the first: drop it.
  const last = even[even.length - 1];
  if (Math.hypot(last.x - even[0].x, last.z - even[0].z) < step * 0.5) even.pop();
  const samples: Sample[] = even.map((p, i) => {
    const prev = even[(i - 1 + even.length) % even.length], next = even[(i + 1) % even.length];
    const dx = next.x - prev.x, dz = next.z - prev.z, len = Math.hypot(dx, dz) || 1;
    return { x: p.x, z: p.z, y: p.y, tx: dx / len, tz: dz / len, s: i * step };
  });
  return { name, samples, length: samples.length * step, halfWidth, barrier, boosts: [] };
}

export type Where = {
  /** Index of the nearest sample. */
  index: number;
  /** Distance along the lap (0..length). */
  s: number;
  /** Signed distance from the centre line: + to the right of the direction of travel. */
  lateral: number;
};

/**
 * Where a point is on the track. Pass the last known index as a hint: only nearby samples are searched
 * (so a lap that passes close to itself never jumps to the other side); -1 searches everything.
 */
export function locate(track: Track, x: number, z: number, hint = -1): Where {
  const { samples } = track;
  const n = samples.length;
  let best = 0, bestD = Infinity;
  const check = (i: number) => {
    const p = samples[(i + n) % n];
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bestD) { bestD = d; best = (i + n) % n; }
  };
  if (hint < 0) for (let i = 0; i < n; i++) check(i);
  else for (let k = -40; k <= 40; k++) check(hint + k);
  const p = samples[best];
  // Right of travel: the direction (tx, tz) turned a quarter to the right is (-tz, tx).
  const lateral = (x - p.x) * -p.tz + (z - p.z) * p.tx;
  const along = (x - p.x) * p.tx + (z - p.z) * p.tz;
  let offset = along;
  if (track.slotRoad) {
    // Interpolate between the same cross-sections used by the road mesh.
    // A single tangent overestimates distance on the inside of a bend.
    const dir = along < 0 ? -1 : 1;
    const q = samples[(best + dir + n) % n];
    const next = (x - q.x) * q.tx + (z - q.z) * q.tz;
    if (dir * next <= 0 && next !== along)
      offset = dir * (track.length / n) * along / (along - next);
  }
  const s = (p.s + offset + track.length) % track.length;
  return { index: best, s, lateral };
}

/** The sample at a distance along the lap (wraps). */
export function sampleAt(track: Track, s: number): Sample {
  const n = track.samples.length;
  const i = Math.floor((((s % track.length) + track.length) % track.length) / (track.length / n));
  return track.samples[Math.min(n - 1, i)];
}

/** Height of the road at a distance along the lap, smoothly between samples. */
export function heightAt(track: Track, s: number): number {
  const n = track.samples.length, step = track.length / n;
  const f = ((((s % track.length) + track.length) % track.length) / step);
  const i = Math.floor(f) % n, w = f - Math.floor(f), j = (i + 1) % n;
  // A smooth curve through the samples (monotone cubic), not straight pieces: with straight pieces the slope changed
  // at every sample, a metre apart, and karts on a climb shook up and down and nodded with it.
  const m = slopesOf(track);
  const y0 = track.samples[i].y, y1 = track.samples[j].y, w2 = w * w, w3 = w2 * w;
  return (2 * w3 - 3 * w2 + 1) * y0 + (w3 - 2 * w2 + w) * step * m[i] + (-2 * w3 + 3 * w2) * y1 + (w3 - w2) * step * m[j];
}

/**
 * The road's slope at each sample for heightAt: the harmonic mean of the slopes either side (Fritsch-Carlson), and 0 at
 * a top, a bottom or a step (a jump's lip), so the curve never overshoots the samples. Worked out once per track, after
 * its rises are in (they are raised when the track is made).
 */
const slopeCache = new WeakMap<Track, Float64Array>();
/** A rise or fall steeper than this (per metre) is a drop, not a slope: no road climbs at more than 45 degrees. */
const CLIFF = 1;
function slopesOf(track: Track): Float64Array {
  let m = slopeCache.get(track);
  if (m) return m;
  const { samples } = track, n = samples.length, step = track.length / n;
  m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const before = (samples[i].y - samples[(i - 1 + n) % n].y) / step;
    const after = (samples[(i + 1) % n].y - samples[i].y) / step;
    // Beside a drop (a jump's lip, steeper than CLIFF), keep the slope of the road on the other side: the ramp rises
    // straight to its lip and launches you there, instead of rounding off over its last metre.
    if (Math.abs(after) > CLIFF) m[i] = Math.abs(before) > CLIFF ? 0 : before;
    else if (Math.abs(before) > CLIFF) m[i] = after;
    else m[i] = before * after > 0 ? 2 * before * after / (before + after) : 0;
  }
  slopeCache.set(track, m);
  return m;
}

/**
 * A raised part of the road, from `from` metres along the lap: a ramp `up` metres long to `height`, `flat` metres
 * level, then a ramp `down` metres long back to the ground. `down: 0` is a kicker: the road ends in a drop and you fly.
 * Ramps are eased (S-shaped), so the bottoms are smooth and fast crests throw you into the air.
 */
export type Rise = { from: number; up: number; flat: number; down: number; height: number; rail?: boolean; eased?: boolean };

/** Heights from rises onto the samples. */
export function raise(track: Track, rises: Rise[]): void {
  const ease = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;
  for (const p of track.samples) {
    for (const r of rises) {
      const d = (p.s - r.from + track.length) % track.length;
      let y = 0;
      const eased = r.eased ?? true;
      if (d < r.up) y = r.height * (eased ? ease(d / r.up) : (d / r.up) ** 1.5);
      else if (d <= r.up + r.flat) y = r.height;
      else if (r.down > 0 && d < r.up + r.flat + r.down) y = r.height * (1 - ease((d - r.up - r.flat) / r.down));
      if (y > p.y) {
        p.y = y;
        p.rail = r.rail;
      }
    }
  }
}

/** How far out from the centre line a raised road (bridge deck, ramp) is solid. */
export const deckHalf = (track: Track) => track.halfWidth + 0.5;

/** Height of whatever is under a point: the road (raised or not) or, off the side of a raised part, the floor. */
export function groundAt(track: Track, s: number, lateral: number): number {
  return Math.abs(lateral) <= deckHalf(track) ? heightAt(track, s) : 0;
}

/** Heading (radians, 0 = +z) of a direction. */
export const headingOf = (dx: number, dz: number) => Math.atan2(dx, dz);

/**
 * "Wizard's Desk": a loop round a giant desk. Long front straight past the start, a sweeping right-hander,
 * a hairpin, an S through the books, and back along the far side.
 */
export const DESK_POINTS: Point[] = [
  { x: 0, z: 0 }, { x: 70, z: 0 }, { x: 130, z: -6 }, { x: 168, z: -40 }, { x: 170, z: -88 },
  { x: 140, z: -118 }, { x: 105, z: -112 }, { x: 88, z: -84 }, { x: 62, z: -70 }, { x: 30, z: -84 },
  { x: -2, z: -114 }, { x: -50, z: -116 }, { x: -96, z: -94 }, { x: -116, z: -50 }, { x: -100, z: -12 }, { x: -55, z: 2 },
];
export const DESK = buildTrack('Wizard\'s Desk', DESK_POINTS, 7, 13);

/**
 * "Arcade Room": a figure 8 on a plastic slot-car track across a toy room floor (map design from Gemini).
 * The east and west sweepers climb to a bridge at 11.5 m that crosses over the start straight at (0, 0).
 */
export const ARCADE_POINTS: Point[] = [
  { x: 0, z: 36 }, { x: 14, z: 68 }, { x: 52, z: 72 }, { x: 84, z: 46 }, { x: 82, z: 8 },
  { x: 52, z: -4 }, { x: 22, z: 0 }, { x: 0, z: 0 }, { x: -22, z: 0 }, { x: -52, z: -4 },
  { x: -82, z: -26 }, { x: -76, z: -64 }, { x: -38, z: -76 }, { x: -6, z: -56 }, { x: 0, z: -26 },
  { x: 0, z: 0 }, { x: 0, z: 18 },
];
/** Road 14 m wide; the red guardrail stops a kart's centre about 6 m out, so there is no grass to run onto. */
export const ARCADE = buildTrack('Arcade Room', ARCADE_POINTS, 7, 6.1);
ARCADE.slotRoad = true;
// A level crossing and two long ramps with zero grade at both ends.
raise(ARCADE, [{ from: 60, up: 148, flat: 60, down: 148, height: 11.5 }]);
/** Four golden boost pads on flat parts of the lap (fractions of the lap, offset across the road). */
ARCADE.boosts = [[0.04, 0], [0.16, -0.25], [0.68, 0.25], [0.86, 0]].map(([at, lane]) => ({ s: at * ARCADE.length, lateral: lane * 7 * 0.55 }));

/**
 * "Toy Town": a road across a jigsaw foam playmat, round book-stack towers. A bridge of books over the east side,
 * kicker ramps to jump on the west straight and the middle chicane.
 */
export const TOWN_POINTS: Point[] = [
  { x: -30, z: 62 }, { x: 30, z: 62 }, { x: 64, z: 60 }, { x: 82, z: 40 }, { x: 82, z: -30 }, { x: 72, z: -54 },
  { x: 48, z: -62 }, { x: 22, z: -60 }, { x: 4, z: -46 }, { x: 0, z: -26 }, { x: 0, z: -6 }, { x: -10, z: 12 },
  { x: -30, z: 20 }, { x: -48, z: 12 }, { x: -56, z: -8 }, { x: -56, z: -38 }, { x: -60, z: -60 }, { x: -72, z: -73 }, { x: -86, z: -73 },
  { x: -95, z: -58 }, { x: -96, z: -36 }, { x: -96, z: 36 }, { x: -86, z: 56 }, { x: -64, z: 63 },
];
export const TOWN = buildTrack('Toy Town', TOWN_POINTS, 5.5, 11);
raise(TOWN, [
  // A little hump just after the start: a hop at full speed.
  { from: 34, up: 7, flat: 0, down: 7, height: 0.9 },
  // The book bridge along the east side, with railings; its far end throws you off the top when you're fast.
  { from: 128, up: 16, flat: 44, down: 16, height: 4.5, rail: true },
  // Kickers: a ramp that ends in a drop.
  { from: 410, up: 9, flat: 0, down: 0, height: 1.3, eased: false },
  { from: 548, up: 10, flat: 0, down: 0, height: 1.6, eased: false },
]);

// Harbor Grand Prix. Two loops cross on separate levels, with the river between districts.
export const CIRCUIT = buildTrack('Harbor Grand Prix', [
  [-154,65],[-105,65],[-52,65],[-23,52],[-17,19],[-34,-5],[-68,-7],
  [-93,10],[-97,43],[-97,90],[-78,120],[-35,130],[24,130],[62,119],
  [91,87],[120,68],[165,67],[205,63],[238,38],[246,0],[246,-56],
  [225,-96],[187,-103],[158,-78],[154,-32],[155,23],[155,93],
  [171,119],[203,124],[220,105],[212,82],[184,45],[137,14],
  [96,-7],[71,-32],[79,-62],[112,-91],[110,-124],[79,-143],
  [30,-143],[0,-125],[-14,-87],[-48,-65],[-90,-78],[-128,-123],
  [-172,-137],[-212,-114],[-222,-75],[-204,-48],[-164,-37],
  [-146,-12],[-157,11],[-195,15],[-215,34],[-203,58],
].map(([x,z])=>({x,z})),8,7);
CIRCUIT.slotRoad=true;
CIRCUIT.engine={speed:31.7,acceleration:12};
export const tunnels = [[790,904],[1829,1966]] as const;
export const underpasses = [55,1097,1260,1054];
raise(CIRCUIT, [
  {from:225,up:69,flat:54,down:69,height:11,rail:true},
  {from:541,up:68,flat:103,down:68,height:11,rail:true},
  {from:1276,up:36,flat:54,down:65,height:10,rail:true},
]);
CIRCUIT.jumps = [68,465,992,1597].map((from,i)=>({from,up:12,height:[1.65,1.95,2.15,1.55][i]}));
raise(CIRCUIT,CIRCUIT.jumps.map(r=>({...r,flat:0,down:0,eased:false})));
CIRCUIT.boosts=[48,287,455,641,803,983,1153,1352,1588,1730,1901,2118]
  .map((s,i)=>({s,lateral:[0,-2,2][i%3]}));

// Downtown Rush: west avenue, waterfront esses and a long boulevard home.
export const CITY = buildTrack('Downtown Rush', [
  [-94,-20],[-94,22],[-92,51],[-79,68],[-51,73],[-30,64],[-14,40],
  [6,32],[27,39],[47,62],[70,65],[93,54],[100,28],[95,8],[75,-4],
  [48,-10],[39,-25],[48,-41],[66,-55],[64,-73],[47,-84],[8,-85],
  [-18,-79],[-41,-56],[-72,-54],[-89,-44],
].map(([x,z]) => ({x,z})), 7.5, 6.75);
CITY.boosts = [0.04, .31, .54, .79].map((f,i) => ({s:Math.round(CITY.length*f), lateral:[0,2,-2,0][i]}));

// Snowbell Circuit: two long return straights, a western hairpin and stacked flyovers.
export const SNOW = buildTrack('Snowbell Circuit', [
  [0,121],[64,121],[86,116],[91,96],[91,45],[91,-22],[91,-85],
  [98,-105],[119,-111],[146,-103],[164,-82],[165,-57],[156,-22],[163,17],
  [162,41],[146,54],[95,55],[10,55],[-68,55],[-128,55],[-144,48],
  [-146,28],[-146,-24],[-153,-42],[-170,-41],[-180,-24],[-180,-3],
  [-169,10],[-143,12],[-65,10],[12,6],[49,0],[63,-15],[63,-54],
  [60,-92],[44,-112],[13,-121],[-30,-120],[-54,-109],[-64,-88],
  [-65,-35],[-65,21],[-65,73],[-73,89],[-108,92],[-155,92],
  [-173,98],[-177,113],[-165,124],[-130,125],[-64,121],
].map(([x,z])=>({x:x*1.25,z:z*1.25})),8,7);
SNOW.slotRoad=true;
SNOW.engine={speed:30.5,acceleration:12};
export const snowUnderpasses=[186,1081,1956,2013];
raise(SNOW,[
  {from:651,up:64,flat:47,down:64,height:10,rail:true},
  {from:846,up:64,flat:47,down:64,height:10,rail:true},
  {from:1182,up:68,flat:155,down:68,height:11,rail:true},
]);
SNOW.jumps=[35,254,536,1577,1867,2308].map(from=>({from,up:12,height:1.8}));
raise(SNOW,SNOW.jumps.map(r=>({...r,flat:0,down:0,eased:false})));
SNOW.boosts=[15,234,516,741,931,1110,1325,1559,1846,2110,2288]
  .map((s,i)=>({s,lateral:[0,2,-2][i%3]}));
