// The race world: a giant wizard's desk at night, lit by a lamp. The track is a dark mat with red-and-white curbs,
// green felt either side and a low barrier; giant books, candles, mugs and potions (Quaternius Fantasy Props
// MegaKit, CC0) stand round it.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { KART } from '../../shared/kart';
import { sampleAt, type Track } from '../../shared/track';
import propsUrl from '../assets/desk-props.glb?url';

/** Desk props are real-size models (a mug is 19 cm); this makes them giant next to the karts. */
const PROP_SCALE = 40;

const flat = (color: number, options: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...options });

/** A ribbon along the track between two lateral offsets (metres, + is right of travel), at height y. */
function ribbon(track: Track, from: number, to: number, y: number, colours?: (s: number) => THREE.Color): THREE.BufferGeometry {
  const { samples } = track;
  const n = samples.length;
  const positions: number[] = [], colourData: number[] = [], index: number[] = [];
  // Separate vertices per quad when coloured (so each quad has a flat colour), shared otherwise.
  if (colours) {
    for (let i = 0; i < n; i++) {
      const a = samples[i], b = samples[(i + 1) % n];
      const c = colours(a.s);
      const base = positions.length / 3;
      for (const [p, off] of [[a, from], [a, to], [b, from], [b, to]] as const) {
        positions.push(p.x + -p.tz * off, y, p.z + p.tx * off);
        colourData.push(c.r, c.g, c.b);
      }
      index.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  } else {
    for (const p of samples) positions.push(p.x + -p.tz * from, y, p.z + p.tx * from, p.x + -p.tz * to, y, p.z + p.tx * to);
    for (let i = 0; i < n; i++) {
      const a = i * 2, b = ((i + 1) % n) * 2;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (colours) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colourData, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // Winding depends on which side is "from": make the normals point up.
  const normals = geometry.getAttribute('normal');
  if (normals.getY(0) < 0) {
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    geometry.setIndex(index);
    geometry.computeVertexNormals();
  }
  return geometry;
}

/** A low wall along the track at a lateral offset. */
function wall(track: Track, offset: number, height: number, thickness: number): THREE.BufferGeometry {
  const { samples } = track;
  const n = samples.length;
  const positions: number[] = [], index: number[] = [];
  for (const p of samples) {
    const rx = -p.tz, rz = p.tx;
    for (const [off, y] of [[offset - thickness / 2, 0], [offset - thickness / 2, height], [offset + thickness / 2, height], [offset + thickness / 2, 0]] as const) {
      positions.push(p.x + rx * off, y, p.z + rz * off);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = i * 4, b = ((i + 1) % n) * 4;
    for (let f = 0; f < 3; f++) index.push(a + f, b + f, a + f + 1, a + f + 1, b + f, b + f + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Wood planks for the desk top, drawn once on a canvas. */
function deskTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const g = canvas.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    const shade = 120 + ((i * 37) % 30);
    g.fillStyle = `rgb(${shade}, ${Math.round(shade * 0.62)}, ${Math.round(shade * 0.36)})`;
    g.fillRect(0, i * 64, 512, 64);
    g.strokeStyle = 'rgba(40, 22, 10, 0.55)';
    g.lineWidth = 3;
    g.strokeRect(0, i * 64, 512, 64);
    g.strokeStyle = 'rgba(60, 34, 16, 0.18)';
    g.lineWidth = 1.5;
    for (let k = 0; k < 6; k++) {
      g.beginPath();
      const y = i * 64 + 8 + k * 9;
      g.moveTo(0, y);
      for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x * 0.02 + i + k) * 3);
      g.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(14, 14);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export async function buildWorld(track: Track): Promise<{ scene: THREE.Scene; update(time: number): void }> {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1d1b33);
  scene.fog = new THREE.Fog(0x1d1b33, 120, 420);

  // ---- light: a warm desk lamp from above, cool moonlight from the window ----
  scene.add(new THREE.HemisphereLight(0xb8c0ff, 0x6a4a30, 2));
  // Soft fill from the other side, so the faces the lamp misses (the books' spines) are not black.
  const fill = new THREE.DirectionalLight(0x9fb4ff, 1.1);
  fill.position.set(-80, 60, -120);
  scene.add(fill);
  const lamp = new THREE.DirectionalLight(0xffd9a0, 2.6);
  lamp.position.set(60, 140, 40);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  Object.assign(lamp.shadow.camera, { left: -200, right: 200, top: 160, bottom: -160, near: 10, far: 400 });
  lamp.shadow.bias = -0.0008;
  lamp.target.position.set(30, 0, -55);
  scene.add(lamp, lamp.target);

  // ---- the desk ----
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshStandardMaterial({ map: deskTexture(), roughness: 0.7 }));
  desk.rotation.x = -Math.PI / 2;
  desk.position.y = -0.05;
  desk.receiveShadow = true;
  scene.add(desk);

  // ---- the track: felt, curbs, asphalt, dashes, start line, barrier ----
  const felt = new THREE.MeshStandardMaterial({ color: 0x3f8a4c, roughness: 1 });
  const curbFrom = track.halfWidth, curbTo = track.halfWidth + KART.curb;
  for (const side of [1, -1]) {
    const grass = new THREE.Mesh(ribbon(track, side * curbTo, side * (track.barrier + 0.4), 0.01), felt);
    grass.receiveShadow = true;
    scene.add(grass);
    const red = new THREE.Color(0xd8333b), white = new THREE.Color(0xf2ece2);
    const curb = new THREE.Mesh(ribbon(track, side * curbFrom, side * curbTo, 0.03, s => (Math.floor(s / 3) % 2 ? red : white)),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
    curb.receiveShadow = true;
    scene.add(curb);
    const barrier = new THREE.Mesh(wall(track, side * (track.barrier + 0.4), 0.9, 0.6), flat(0xe9dcc4));
    barrier.castShadow = barrier.receiveShadow = true;
    const stripe = new THREE.Mesh(wall(track, side * (track.barrier + 0.4), 1.05, 0.66), flat(0xd8333b));
    stripe.scale.y = 1;
    stripe.position.y = -0.85;
    scene.add(barrier, stripe);
  }
  const asphalt = new THREE.Mesh(ribbon(track, -track.halfWidth, track.halfWidth, 0.02), new THREE.MeshStandardMaterial({ color: 0x2c2f45, roughness: 0.92 }));
  asphalt.receiveShadow = true;
  scene.add(asphalt);
  // Centre dashes: 3 m on, 3 m off.
  const dash = new THREE.PlaneGeometry(0.28, 3).rotateX(-Math.PI / 2);
  const dashes = new THREE.InstancedMesh(dash, new THREE.MeshBasicMaterial({ color: 0xe8e4d8 }), Math.ceil(track.length / 6));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i * 6 < track.length; i++) {
    const p = sampleAt(track, i * 6 + 1.5);
    m.compose(new THREE.Vector3(p.x, 0.035, p.z), q.setFromAxisAngle(up, Math.atan2(p.tx, p.tz)), one);
    dashes.setMatrixAt(i, m);
  }
  scene.add(dashes);
  // Chequered start line.
  const start = track.samples[0];
  const checks = new THREE.Group();
  const cell = 0.9, cols = Math.ceil((track.halfWidth * 2) / cell);
  const black = new THREE.MeshBasicMaterial({ color: 0x15151a }), whiteM = new THREE.MeshBasicMaterial({ color: 0xf4f4f4 });
  const tile = new THREE.PlaneGeometry(cell, cell).rotateX(-Math.PI / 2);
  for (let r = 0; r < 2; r++) for (let c = 0; c < cols; c++) {
    const mesh = new THREE.Mesh(tile, (r + c) % 2 ? black : whiteM);
    mesh.position.set(-track.halfWidth + (c + 0.5) * cell, 0.04, (r - 0.5) * cell);
    checks.add(mesh);
  }
  checks.position.set(start.x, 0, start.z);
  checks.rotation.y = Math.atan2(start.tx, start.tz);
  scene.add(checks);
  // A banner over the start: two posts and a bar.
  const banner = new THREE.Group();
  const post = new THREE.BoxGeometry(0.5, 7, 0.5);
  for (const side of [1, -1]) {
    const p = new THREE.Mesh(post, flat(0x3a3a4a));
    p.position.set(side * (track.halfWidth + 2.2), 3.5, 0);
    banner.add(p);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(track.halfWidth * 2 + 4.9, 1.4, 0.4), flat(0xd8333b, { emissive: 0x401010 }));
  bar.position.y = 6.6;
  banner.add(bar);
  banner.position.set(start.x, 0, start.z);
  banner.rotation.y = Math.atan2(start.tx, start.tz);
  banner.traverse(o => { o.castShadow = true; });
  scene.add(banner);

  // ---- giant desk clutter, outside the barrier (anything that would land on the track is skipped) ----
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const kit = (await loader.loadAsync(propsUrl)).scene;
  const flames: THREE.Mesh[] = [];
  const clear = (x: number, z: number, radius: number) =>
    track.samples.every(p => Math.hypot(p.x - x, p.z - z) > track.barrier + 1 + radius);
  /** Places a prop `away` metres beyond the barrier at distance `s` along the lap, on `side` (+1 right, -1 left). */
  const place = (name: string, s: number, side: number, away: number, turn = 0, scale = PROP_SCALE) => {
    const source = kit.getObjectByName(name);
    if (!source) throw new Error('No prop ' + name);
    const prop = source.clone(true);
    prop.scale.setScalar(scale);
    const size = new THREE.Box3().setFromObject(prop).getSize(new THREE.Vector3());
    const radius = Math.max(size.x, size.z) / 2;
    const p = sampleAt(track, s);
    const off = side * (track.barrier + 1 + away + radius);
    const x = p.x + -p.tz * off, z = p.z + p.tx * off;
    if (!clear(x, z, radius)) return null;
    prop.position.set(x, 0, z);
    prop.rotation.y = Math.atan2(p.tx, p.tz) + turn;
    prop.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
    scene.add(prop);
    return prop;
  };
  const candle = (s: number, side: number, away: number) => {
    const prop = place('Candle_2', s, side, away);
    if (!prop) return;
    const flame = new THREE.Mesh(new THREE.ConeGeometry(1.1, 3.2, 7), new THREE.MeshBasicMaterial({ color: 0xffc15a }));
    flame.position.set(prop.position.x, 10.6, prop.position.z);
    const glow = new THREE.PointLight(0xffa64a, 60, 60, 1.6);
    glow.position.set(prop.position.x, 12, prop.position.z);
    scene.add(flame, glow);
    flames.push(flame);
  };
  // Walls of books along the front straight and the far side, landmarks in the bends.
  place('BookGroup_Medium_1', 40, -1, 2, Math.PI / 2);
  place('BookGroup_Medium_2', 95, 1, 3, 0.2);
  place('Book_Stack_1', 150, -1, 2, 0.4);
  place('Cauldron', 205, 1, 6);
  place('Mug', 260, -1, 3, 1.2);
  place('BookGroup_Medium_3', 300, 1, 2, -0.3);
  place('Potion_2', 350, -1, 4, 0.5);
  place('Coin_Pile_2', 395, 1, 2, 0.8);
  place('Book_Stack_2', 440, -1, 3, -0.5);
  place('Chalice', 490, 1, 3);
  place('Bottle_1', 520, -1, 3);
  place('Vase_2', 570, 1, 4, 0.3);
  place('CandleStick_Triple', 610, -1, 3, Math.PI / 2);
  place('Scroll_2', 650, 1, 2, 1.1);
  place('Book_7', 700, -1, 2, 0.6);
  place('Potion_4', 725, 1, 3);
  place('Pot_1', 180, -1, 4);
  place('SmallBottles_1', 330, -1, 10, 0.2);
  place('Key_Gold', 470, 1, 8, 2.1);
  place('Coin_Pile', 590, -1, 10, 0.4);
  place('Book_5', 120, 1, 14, -0.7);
  place('BookStand', 545, -1, 8);
  candle(20, 1, 4);
  candle(230, -1, 3);
  candle(420, 1, 5);
  candle(630, 1, 3);

  const update = (time: number) => {
    for (const [i, flame] of flames.entries()) flame.scale.set(1, 0.85 + Math.abs(Math.sin(time * 8 + i * 1.7)) * 0.3, 1);
  };
  return { scene, update };
}
