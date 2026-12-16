// The "Toy Town" world: a road of black tape with white lines across a jigsaw foam playmat (bright tiles with big
// numbers), round towers of stacked books, a book bridge on book pillars, kicker ramps made of books, toy trees,
// bushes and rocks, in a warm daylit room. Everything follows the shared track, so what you see is what you drive on.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { KART } from '../../shared/kart';
import { SNOW, CIRCUIT, deckHalf, heightAt, type Track } from '../../shared/track';

/** Foam tiles: size, how many across and down, thickness (the top is at y = 0). */
const FOAM = 1.2;
const FOAM_COLOURS = [0xe8433f, 0xf6c529, 0x4cbf4a, 0x2f8de4, 0x9b59d0, 0xf28a2e];
const BOOK_COLOURS = [0xc0392b, 0x2e86c1, 0x27ae60, 0x8e44ad, 0xd68910, 0x34495e, 0x16a085, 0xb03a2e, 0x6c3483, 0x1f618d];

/** A repeatable random sequence, so the town looks the same every time. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
const css = (c: number) => '#' + c.toString(16).padStart(6, '0');

/** Dark tape with white edge lines and white centre dashes; repeats along the road. */
const roadTexture = (slot: boolean) => {
  const texture = canvasTexture(256, 256, ctx => {
    ctx.fillStyle = slot ? '#475265' : '#2f3138';
    ctx.fillRect(0, 0, 256, 256);
    const random = seeded(7);
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(random() * 256, random() * 256, 2, 2);
    }
    if (slot) {
      ctx.fillStyle = '#f9f1d6';
      ctx.fillRect(7,0,4,256); ctx.fillRect(245,0,4,256);
      ctx.fillRect(126,26,4,112);
      return;
    }
    ctx.fillStyle = '#f4f4f0';
    ctx.fillRect(9, 0, 7, 256);
    ctx.fillRect(240, 0, 7, 256);
    ctx.fillRect(123, 40, 10, 110);
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
};

/** The top of one foam tile: its colour with a big number in another colour. */
const tileTexture = (colour: number, digitColour: number, digit: number, TILE: number) => {
  const texture = canvasTexture(256, 256, ctx => {
    ctx.fillStyle = css(colour);
    ctx.fillRect(0, 0, 256, 256);
    ctx.font = '900 210px "Arial Rounded MT Bold", "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillText(String(digit), 134, 142);
    ctx.fillStyle = css(digitColour);
    ctx.fillText(String(digit), 128, 136);
  });
  // The cap's UVs are the shape's own coordinates (metres from the tile centre): map one tile to the picture.
  texture.repeat.set(1 / TILE, 1 / TILE);
  texture.offset.set(0.5, 0.5);
  return texture;
};

/**
 * The outline of a jigsaw foam tile centred on (0, 0), in shape coordinates (x east, y north). Each edge has three
 * dovetail teeth, alternately out and in; `signs` (east, north, west, south) flips them so neighbours interlock.
 */
function tileShape(TILE: number, signs: [number, number, number, number]): THREE.Shape {
  const h = TILE / 2, neck = 1.1, head = 1.6, depth = 1.4;
  const corners = [[-h, -h], [h, -h], [h, h], [-h, h]];
  // Edge order going round anticlockwise: south, east, north, west.
  const edgeSign = [signs[3], signs[0], signs[1], signs[2]];
  const shape = new THREE.Shape();
  shape.moveTo(-h, -h);
  for (let e = 0; e < 4; e++) {
    const [ax, ay] = corners[e], [bx, by] = corners[(e + 1) % 4];
    const dx = (bx - ax) / TILE, dy = (by - ay) / TILE, nx = dy, ny = -dx;
    [0.25, 0.5, 0.75].forEach((t, k) => {
      const out = edgeSign[e] * (k % 2 ? -1 : 1) * depth;
      const cx = ax + (bx - ax) * t, cy = ay + (by - ay) * t;
      shape.lineTo(cx - dx * neck, cy - dy * neck);
      shape.lineTo(cx - dx * head + nx * out, cy - dy * head + ny * out);
      shape.lineTo(cx + dx * head + nx * out, cy + dy * head + ny * out);
      shape.lineTo(cx + dx * neck, cy + dy * neck);
    });
    shape.lineTo(bx, by);
  }
  return shape;
}

export function buildTownWorld(track: Track): { scene: THREE.Scene; update(time: number): void } {
  const winter = track === SNOW;
  const slot = track === CIRCUIT || winter;
  const TILE = slot ? 50 : 30, COLS = 8, ROWS = slot ? 5 : 6;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x4a4250);
  scene.fog = new THREE.Fog(0x4a4250, 260, 650);
  const { samples, length } = track;
  const n = samples.length, step = length / n, half = track.halfWidth, deck = deckHalf(track);
  const add = <T extends THREE.Object3D>(object: T, cast = false, receive = false): T => {
    object.traverse(o => { o.castShadow = cast; o.receiveShadow = receive; });
    scene.add(object);
    return object;
  };
  const raised = (i: number) => samples[(i + n) % n].y > 0.02;
  /** Points either side of sample i at a lateral offset and height. */
  const side = (i: number, lateral: number, y: number) => {
    const p = samples[(i + n) % n];
    return [p.x - p.tz * lateral, y, p.z + p.tx * lateral];
  };
  /**
   * A band of quads along the lap, from edge `a(i)` to edge `b(i)`, only where `keep(i)` holds for the quad from i to
   * i + 1. Breaks where the road drops (a kicker's edge) so it doesn't draw a slope there.
   */
  const band = (a: (i: number) => number[], b: (i: number) => number[], keep: (i: number) => boolean, vPerMetre = 0) => {
    const position: number[] = [], uv: number[] = [], index: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!keep(i)) continue;
      const base = position.length / 3;
      position.push(...a(i), ...b(i), ...a(i + 1), ...b(i + 1));
      const v0 = i * step * vPerMetre, v1 = (i + 1) * step * vPerMetre;
      uv.push(0, v0, 1, v0, 0, v1, 1, v1);
      index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    // Pieces share their edges, so the light runs smoothly along a climb instead of changing at every metre.
    const smooth = mergeVertices(g);
    smooth.computeVertexNormals();
    return smooth;
  };
  const drop = (i: number) => samples[i].y - samples[(i + 1) % n].y > 0.4;
  /** Clear of the road everywhere by at least `clear` metres? */
  const clearOfTrack = (x: number, z: number, clear: number) => {
    for (let i = 0; i < n; i += 2) if (Math.hypot(x - samples[i].x, z - samples[i].z) < clear) return false;
    return true;
  };

  // ---- the jigsaw foam playmat ----
  const vertical = (cb: number, r: number) => ((cb + r) % 2 ? 1 : -1);
  const horizontal = (c: number, rb: number) => ((c + rb) % 2 ? -1 : 1);
  const foamSides = new Map<number, THREE.MeshStandardMaterial>();
  if (!slot) for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const colour = FOAM_COLOURS[(c + 2 * r) % 6];
      const digit = (c * 7 + r * 3) % 10;
      const shape = tileShape(TILE, [vertical(c + 1, r), -horizontal(c, r), -vertical(c, r), horizontal(c, r + 1)]);
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: FOAM, bevelEnabled: false });
      geometry.rotateX(-Math.PI / 2);
      if (!foamSides.has(colour)) foamSides.set(colour, new THREE.MeshStandardMaterial({ color: new THREE.Color(colour).multiplyScalar(0.8), roughness: 0.95 }));
      const top = new THREE.MeshStandardMaterial({ map: tileTexture(colour, FOAM_COLOURS[(c + 2 * r + 3) % 6], digit, TILE), roughness: 0.92 });
      const tile = new THREE.Mesh(geometry, [top, foamSides.get(colour)!]);
      tile.position.set((c - COLS / 2 + 0.5) * TILE, -FOAM, (r - ROWS / 2 + 0.5) * TILE);
      add(tile, false, true);
    }
  }
  // The room's carpet under the mat.
  const carpet = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), new THREE.MeshStandardMaterial({ color: winter ? 0xdceeff : slot ? 0x34394d : 0x5b5f73, roughness: 1 }));
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.y = slot ? -0.04 : -FOAM - 0.01;
  add(carpet, false, true);

  // ---- the road, and what holds up its raised parts ----
  const road = new THREE.MeshStandardMaterial({ map: roadTexture(slot), roughness: slot ? 0.42 : 0.8 });
  // Project overlapping pools of light along the road UVs, including the elevated decks.
  if(track===CIRCUIT) road.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      float s = vMapUv.y * 9.;
      float lateral = abs(vMapUv.x-.5)*16.;
      float d = mod(s+8.,16.)-8.;
      float edge = lateral-7.7;
      vec3 sodium = vec3(.195,.105,.041);
      vec3 glow = sodium*exp(-.023*d*d-.047*edge*edge);
      if(s>=790. && s<=904.) glow = vec3(.01,.115,.19)*(.52+.48*pow(abs(cos((s-790.)*.6283)),2.));
      if(s>=1829. && s<=1966.) glow = sodium*(.52+.48*pow(abs(cos((s-1829.)*.6283)),2.));
      totalEmissiveRadiance += glow;
    `);
  };
  add(new THREE.Mesh(band(i => side(i, -half, samples[i % n].y + 0.03), i => side(i, half, samples[(i) % n].y + 0.03), i => !drop(i), 1 / 9), road), false, true);
  const board = new THREE.MeshStandardMaterial({ color: slot ? 0x657083 : 0xd9b382, roughness: 0.75 });
  if (track.jumps) {
    const jumpPaint = canvasTexture(512,512,ctx=>{
      ctx.fillStyle='#034c81';ctx.fillRect(0,0,512,512);
      ctx.fillStyle='#32f5ff';
      for(const x of [0,488])ctx.fillRect(x,0,24,512);
      ctx.strokeStyle='#8affff';ctx.lineWidth=21;
      for(const y of [65,155,245]){
        ctx.beginPath();ctx.moveTo(54,y-40);ctx.lineTo(256,y+36);ctx.lineTo(458,y-40);ctx.stroke();
      }
      // Flipped upside down only: the pad's UVs flip it back, so it reads the right way round to the driver.
      ctx.translate(256,398);ctx.scale(1,-1);
      ctx.fillStyle='#ffffff';ctx.font='italic 950 105px Arial';ctx.textAlign='center';ctx.fillText('JUMP',0,0);
    });
    const paint = new THREE.MeshBasicMaterial({map:jumpPaint,toneMapped:false});
    const marker = new THREE.MeshBasicMaterial({map:canvasTexture(384,128,c=>{
      c.fillStyle='#052350';c.fillRect(0,0,384,128);
      c.strokeStyle='#3ffaff';c.lineWidth=10;c.strokeRect(5,5,374,118);
      c.fillStyle='#8affff';c.font='italic 950 90px Arial';c.textAlign='center';c.fillText('JUMP',192,96);
    }),toneMapped:false});
    for(const ramp of track.jumps){
      const lip=ramp.from+ramp.up;
      const geometry=band(i=>side(i,-half,samples[i].y+.075),i=>side(i,half,samples[i].y+.075),
        i=>i>=ramp.from && i<lip,1/ramp.up);
      const uv=geometry.getAttribute('uv');
      for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i),1-uv.getY(i)+ramp.from/ramp.up);
      add(new THREE.Mesh(geometry,paint));
      const approach=samples[ramp.from];
      for(const side of [-1,1]){
        const label=new THREE.Mesh(new THREE.PlaneGeometry(3.9,1.3),marker);
        const x=approach.x-approach.tz*side*10.2,z=approach.z+approach.tx*side*10.2;
        label.position.set(x,2.85,z);
        label.rotation.y=Math.atan2(-approach.tx,-approach.tz)-side*.28;
        add(label);
        const pole=new THREE.Mesh(new THREE.CylinderGeometry(.09,.09,2.25,8),board);
        pole.position.set(x,1.125,z);add(pole);
      }
      // Continue the lower street underneath the drop.
      add(new THREE.Mesh(band(i=>side(i,-half,.03),i=>side(i,half,.03),i=>i===lip,1/9),road));
    }
  }
  // Bridge deck: a thick board under the road with railings; ramps and kickers are solid wedges down to the mat.
  const cover = new THREE.MeshStandardMaterial({ color: 0x2e86c1, roughness: 0.6 });
  const pages = new THREE.MeshStandardMaterial({ color: 0xf4ecd8, roughness: 0.9 });
  const rail = (i: number) => !!samples[i].rail && !!samples[(i + 1) % n].rail;
  const solid = (i: number) => (raised(i) || raised(i + 1)) && !drop(i);
  const bottom = (i: number) => (samples[(i + n) % n].rail ? Math.max(0, samples[(i + n) % n].y - 0.6) : 0);
  add(new THREE.Mesh(band(i => side(i, -deck, samples[(i + n) % n].y), i => side(i, deck, samples[(i + n) % n].y), solid), board), true, true);
  for (const lateral of [-deck, deck]) {
    add(new THREE.Mesh(band(i => side(i, lateral, samples[(i + n) % n].y), i => side(i, lateral, bottom(i)), solid), new THREE.MeshStandardMaterial({ color: slot ? 0x657083 : 0xd9b382, roughness: 0.75, side: THREE.DoubleSide })), true, true);
  }
  add(new THREE.Mesh(band(i => side(i, deck, bottom(i)), i => side(i, -deck, bottom(i)), i => rail(i)), board), true);
  // A kicker's end: the pages of the book it is made of.
  for (let i = 0; i < n; i++) {
    if (!drop(i)) continue;
    const p = samples[i], h = p.y;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(deck * 2, h), new THREE.MeshStandardMaterial({ color: 0xf4ecd8, roughness: 0.9, side: THREE.DoubleSide }));
    face.position.set(p.x, h / 2, p.z);
    face.rotation.y = Math.atan2(p.tx, p.tz);
    add(face, true, true);
    // The book's cover peeking out under the ramp's top.
    const spine = new THREE.Mesh(new THREE.BoxGeometry(deck * 2 + 0.3, 0.25, 0.3), cover);
    spine.position.set(p.x, h - 0.12, p.z);
    spine.rotation.y = face.rotation.y;
    add(spine, true);
  }
  if (slot) {
    const arrows = canvasTexture(128, 256, ctx => {
      ctx.fillStyle = winter ? '#079559' : '#ff740e';
      ctx.fillRect(0, 0, 128, 256);
      ctx.strokeStyle = '#fffac3';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, 118, 246);
      for (const y of [53, 128, 203]) {
        ctx.beginPath();
        ctx.moveTo(20, y + 18);
        ctx.lineTo(64, y - 18);
        ctx.lineTo(108, y + 18);
        ctx.stroke();
      }
    });
    const pad = new THREE.MeshBasicMaterial({ map: arrows, toneMapped: false });
    for (const boost of track.boosts) {
      const p = samples[Math.round(boost.s / step)];
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(KART.padHalfWidth * 2, KART.padHalfLength * 2), pad);
      mesh.rotation.set(-Math.PI / 2, Math.atan2(-p.tx, -p.tz), 0, 'YXZ');
      mesh.rotation.x += Math.atan((heightAt(track,p.s+1)-heightAt(track,p.s-1))/2);
      mesh.position.set(p.x - p.tz * boost.lateral, p.y + 0.13, p.z + p.tx * boost.lateral);
      add(mesh);
    }
    const red = new THREE.MeshStandardMaterial({ color: 0xef1237, emissive: 0x510925, roughness: 0.32, side: THREE.DoubleSide });
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.19, 1, 0.19), red, 2 * Math.ceil(n / 4));
    let j = 0;
    for (const edge of [-half, half]) {
      for (const h of [0.42, 0.91]) {
        add(new THREE.Mesh(band(i => side(i, edge, samples[i % n].y + h - 0.13),
          i => side(i, edge, samples[i % n].y + h + 0.09), () => true), red), true);
      }
      for (let i = 0; i < n; i += 4) {
        const [x,y,z] = side(i, edge, samples[i].y + 0.5);
        posts.setMatrixAt(j++, new THREE.Matrix4().makeTranslation(x,y,z));
      }
    }
    add(posts, true);
  }
  // Railings along the bridge: white posts and a yellow rail.
  const white = new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.4 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xffc93c, roughness: 0.35 });
  if (!slot) for (const lateral of [-(deck - 0.3), deck - 0.3]) {
    let run: THREE.Vector3[] = [];
    const flush = () => {
      if (run.length > 3) add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(run), run.length * 2, 0.12, 6), yellow), true);
      run = [];
    };
    for (let i = 0; i < n; i++) {
      if (!samples[i].rail || samples[i].y < 0.6) { flush(); continue; }
      const [x, y, z] = side(i, lateral, samples[i].y);
      run.push(new THREE.Vector3(x, y + 0.95, z));
      if (i % 4 === 0) add(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.95, 0.18), white), true).position.set(x, y + 0.47, z);
    }
    flush();
  }

  // ---- books: a stack is books of random size and colour, a little twisted ----
  const random = seeded(42);
  const bookMaterials = BOOK_COLOURS.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }));
  const bookGeometry = new THREE.BoxGeometry(1, 1, 1);
  /** Pages along one long side, the cover everywhere else; turned either way round so a stack shows both. */
  const book = (w: number, h: number, d: number) => {
    const m = bookMaterials[Math.floor(random() * bookMaterials.length)];
    const mesh = new THREE.Mesh(bookGeometry, [pages, m, m, m, m, m]);
    mesh.scale.set(w, h, d);
    return mesh;
  };
  const stack = (x: number, z: number, height: number, w: number, d: number, turn: number, twist = 0.12) => {
    const g = new THREE.Group();
    let y = 0;
    while (y < height - 0.2) {
      const h = Math.min(height - y, 0.7 + random() * 0.8);
      const b = book(w * (0.85 + random() * 0.2), h, d * (0.85 + random() * 0.2));
      b.position.set((random() - 0.5) * 0.5, y + h / 2, (random() - 0.5) * 0.5);
      b.rotation.y = (random() - 0.5) * twist + (random() < 0.5 ? Math.PI : 0);
      g.add(b);
      y += h;
    }
    g.position.set(x, 0, z);
    g.rotation.y = turn;
    return add(g, true, true);
  };
  // Pillars under the bridge.
  for (let i = 0; i < n; i += 9) {
    const p = samples[i];
    if (!p.rail || p.y < 1.6) continue;
    if (slot && samples.some(q => q.y === 0 && Math.hypot(p.x - q.x, p.z - q.z) < 17)) continue;
    // Keep the wide book axis across the road. Allow for twist, jitter and
    // curvature when finding the lowest underside over the whole footprint.
    const yaw = Math.atan2(p.tx, p.tz);
    if (slot) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(deck, p.y - .5, 1.6), board);
      pier.rotation.y = yaw;
      pier.position.set(p.x, (p.y - .5)/2, p.z);
      add(pier, true, true);
      continue;
    }
    let base = p.y - 0.6;
    for (let offset = -6; offset <= 6; offset++) {
      base = Math.min(base, heightAt(track, p.s + offset) - 0.6);
    }
    const pile = stack(p.x, p.z, Math.max(0, base), deck * 1.35, 4, yaw, 0.06);
    const top = pile.children.length ? new THREE.Box3().setFromObject(pile).max.y : 0;
    // A narrow crossbeam meets the deck without punching through the slope.
    const h = p.y - 0.35 - top;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(deck, h, 0.6), board);
    beam.rotation.y = yaw;
    beam.position.set(p.x, top + h / 2, p.z);
    add(beam, true, true);
  }
  // Book towers round the town, where they are well clear of the road.
  const towers: [number, number, number][] = [
    [45, 8, 16], [28, 34, 9], [52, -28, 12], [-28, -32, 18], [-76, -18, 11], [-76, 26, 14], [-28, 46, 8],
    [108, 10, 20], [-112, 70, 16], [104, -76, 13], [-110, -70, 9], [20, 82, 10], [-60, 84, 12],
  ];
  if (!slot) for (const [x, z, height] of towers) {
    if (!clearOfTrack(x, z, track.barrier + 9)) continue;
    stack(x, z, height, 9, 7, random() * Math.PI);
  }

  // ---- toy trees, bushes and rocks ----
  const trunk = new THREE.MeshStandardMaterial({ color: 0x7a4a26, roughness: 0.9 });
  const leaves = [0x3f9b3a, 0x2f7d32, 0x5bb04a].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, flatShading: true }));
  const rock = new THREE.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.9, flatShading: true });
  const crownGeometry = new THREE.DodecahedronGeometry(1, 0);
  const stemGeometry = new THREE.CylinderGeometry(0.35, 0.5, 1, 7);
  const tree = (x: number, z: number, scale: number) => {
    const g = new THREE.Group();
    const stem = new THREE.Mesh(stemGeometry, trunk);
    stem.scale.set(1, 3, 1);
    stem.position.y = 1.5;
    g.add(stem);
    for (let k = 0; k < 3; k++) {
      const crown = new THREE.Mesh(crownGeometry, leaves[Math.floor(random() * leaves.length)]);
      crown.scale.setScalar(2.2 - k * 0.45);
      crown.position.set((random() - 0.5) * 1.2, 3.8 + k * 1.2, (random() - 0.5) * 1.2);
      g.add(crown);
    }
    g.position.set(x, 0, z);
    g.scale.setScalar(scale);
    add(g, true, true);
  };
  const bush = (x: number, z: number) => {
    for (let k = 0; k < 3; k++) {
      const b = new THREE.Mesh(crownGeometry, leaves[Math.floor(random() * leaves.length)]);
      b.scale.setScalar(1 + random() * 0.8);
      b.position.set(x + (random() - 0.5) * 3, 0.6, z + (random() - 0.5) * 3);
      add(b, true, true);
    }
  };
  const rocks = (x: number, z: number) => {
    for (let k = 0; k < 3; k++) {
      const r = new THREE.Mesh(crownGeometry, rock);
      r.scale.set(1 + random(), 0.7 + random() * 0.6, 1 + random());
      r.position.set(x + (random() - 0.5) * 3.5, 0.3, z + (random() - 0.5) * 3.5);
      r.rotation.y = random() * 3;
      add(r, true, true);
    }
  };
  const decor: { x: number; z: number }[] = towers.map(([x, z]) => ({ x, z }));
  if (!slot) for (let tries = 0; tries < 400 && decor.length < 90; tries++) {
    const x = (random() - 0.5) * (COLS * TILE - 12), z = (random() - 0.5) * (ROWS * TILE - 12);
    if (!clearOfTrack(x, z, track.barrier + 3) || decor.some(d => Math.hypot(d.x - x, d.z - z) < 9)) continue;
    decor.push({ x, z });
    const kind = random();
    if (kind < 0.55) tree(x, z, 0.8 + random() * 0.6);
    else if (kind < 0.85) bush(x, z);
    else rocks(x, z);
  }

  // ---- start line: a chequered strip and a banner on two posts ----
  const checker = canvasTexture(256, 64, ctx => {
    for (let r = 0; r < 2; r++) for (let c = 0; c < 10; c++) {
      ctx.fillStyle = (r + c) % 2 ? '#15161b' : '#ffffff';
      ctx.fillRect(c * 25.6, r * 32, 25.6, 32);
    }
  });
  const start = new THREE.Group();
  const p0 = samples[0];
  start.position.set(p0.x, heightAt(track, 0) + 0.05, p0.z);
  start.rotation.y = Math.atan2(p0.tx, p0.tz);
  const line = new THREE.Mesh(new THREE.PlaneGeometry(half * 2, 2.6), new THREE.MeshStandardMaterial({ map: checker, roughness: 0.6 }));
  line.rotation.x = -Math.PI / 2;
  line.receiveShadow = true;
  start.add(line);
  for (const x of [-half - 1.2, half + 1.2]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 7, 8), white);
    post.position.set(x, 3.5, 0);
    post.castShadow = true;
    start.add(post);
  }
  const banner = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 3, 1.4, 0.3), new THREE.MeshStandardMaterial({ map: checker, roughness: 0.5 }));
  banner.position.y = 6.6;
  banner.castShadow = true;
  start.add(banner);
  scene.add(start);

  // ---- light: a bright room with a warm window light ----
  scene.add(new THREE.HemisphereLight(slot ? 0xb0c6ff : 0xfff6e8, slot ? 0x695588 : 0x6b5a48, slot ? 1.34 : 2.1));
  const sun = new THREE.DirectionalLight(0xfff1d6, 3.2);
  sun.position.set(-70, 110, 60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -135, right: 135, top: 110, bottom: -110, near: 1, far: 320 });
  sun.shadow.bias = -0.0006;
  scene.add(sun);

  if (slot) {
    scene.background = new THREE.Color(0x090e27);
    scene.fog = new THREE.FogExp2(0x222855, 0.0052);
    sun.position.set(-160,310,130);
    sun.color.setHex(0xb2caff);
    sun.intensity = 1.37;
    Object.assign(sun.shadow.camera, { left: -325, right: 325, top: 280, bottom: -280, far: 750 });
    sun.shadow.camera.updateProjectionMatrix();
    if(!winter) for (const [x,z,color] of [[-45,46,0x728aff],[82,81,0xff466d],[115,-58,0x806aff],[-123,-30,0x50bdff]]) {
      add(new THREE.PointLight(color, 900, 90)).position.set(x, 13, z);
    }
  }
  if(winter){
    scene.background=new THREE.Color(0x182b57);
    scene.fog=new THREE.FogExp2(0x677db1,.006);
    sun.color.setHex(0xe3efff);
    sun.intensity=1.87;
  }
  return { scene, update() {} };
}
