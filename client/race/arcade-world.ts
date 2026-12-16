// The "Arcade Room" world (design from Gemini): a glossy black slot-car track on a solid plastic deck, red
// guardrails, a figure 8 with a bridge on pillars, golden boost pads, coloured playmats, toy trees and street
// lamps, giant toy blocks in the dark and coloured arcade lights. Everything is built from the shared track.
import * as THREE from 'three';
import { KART } from '../../shared/kart';
import { heightAt, type Track } from '../../shared/track';

/** Thickness of the plastic deck under the road. */
const DECK = 0.9;
/** The room's floor: the playmats' top face. */
const MAT_Y = -0.95;
const RAIL_HEIGHT = 1.05;

// ---- canvas textures ----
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

/** Glossy charcoal plastic with two slot-car lanes (metal strips either side of a black slot), seams and red edges. */
const slotRoad = () => canvasTexture(512, 512, ctx => {
  ctx.fillStyle = '#171922';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = 'rgba(255,255,255,0.02)';
  for (let i = 0; i < 512; i += 16) ctx.fillRect(i, 0, 8, 512);
  ctx.fillStyle = '#0c0d12';
  ctx.fillRect(0, 0, 512, 5);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(0, 5, 512, 2);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, 0, 14, 512);
  ctx.fillRect(498, 0, 14, 512);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillRect(20, 0, 6, 512);
  ctx.fillRect(486, 0, 6, 512);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  for (let y = 20; y < 512; y += 64) ctx.fillRect(253, y, 6, 32);
  for (const cx of [148, 364]) {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(cx - 12, 0, 5, 512);
    ctx.fillRect(cx + 7, 0, 5, 512);
    ctx.fillStyle = '#050608';
    ctx.fillRect(cx - 4, 0, 8, 512);
  }
});

const checker = (cols: number, rows: number) => canvasTexture(256, 64, ctx => {
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    ctx.fillStyle = (r + c) % 2 ? '#11131a' : '#ffffff';
    ctx.fillRect(c * 256 / cols, r * 64 / rows, 256 / cols, 64 / rows);
  }
});

/** Golden pad with white chevrons pointing forward (up the texture). */
const boostPad = () => canvasTexture(256, 512, ctx => {
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#f59e0b');
  grad.addColorStop(0.5, '#fde047');
  grad.addColorStop(1, '#f59e0b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, 242, 498);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 26;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const y of [130, 260, 390]) {
    ctx.beginPath();
    ctx.moveTo(48, y + 48);
    ctx.lineTo(128, y - 32);
    ctx.lineTo(208, y + 48);
    ctx.stroke();
  }
});

export function buildArcadeWorld(track: Track): { scene: THREE.Scene; update(time: number): void } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c0e17);
  scene.fog = new THREE.FogExp2(0x0c0e17, 0.0042);
  const { samples, length } = track;
  const n = samples.length;
  const step = length / n;
  const half = track.halfWidth;

  /** A strip along the whole lap between two offsets from the centre line (+ = right), `lift` above the road. */
  const strip = (from: number, to: number, lift: number, vPerMetre = 0): THREE.BufferGeometry => {
    const position: number[] = [], uv: number[] = [], index: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = samples[i % n], rx = -p.tz, rz = p.tx;
      position.push(p.x + rx * from, p.y + lift, p.z + rz * from, p.x + rx * to, p.y + lift, p.z + rz * to);
      uv.push(0, i * step * vPerMetre, 1, i * step * vPerMetre);
      if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  /** A vertical wall along the lap at one offset, from `top` down to `bottom` (relative to the road). */
  const wall = (offset: number, top: number, bottom: number): THREE.BufferGeometry => {
    const position: number[] = [], index: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = samples[i % n], x = p.x - p.tz * offset, z = p.z + p.tx * offset;
      position.push(x, p.y + top, z, x, p.y + bottom, z);
      if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  const add = <T extends THREE.Object3D>(object: T, cast = false, receive = false): T => {
    object.traverse(o => { o.castShadow = cast; o.receiveShadow = receive; });
    scene.add(object);
    return object;
  };
  /** Is (x, z) at least `clear` metres from the centre line everywhere (ignoring samples near `skip`)? */
  const clearOfTrack = (x: number, z: number, clear: number, skip = -1) => {
    for (let i = 0; i < n; i += 2) {
      if (skip >= 0) {
        const d = Math.abs(i - skip);
        if (Math.min(d, n - d) < n * 0.085) continue;
      }
      if (Math.hypot(x - samples[i].x, z - samples[i].z) < clear) return false;
    }
    return true;
  };
  /** A group standing on the road at distance `s`, facing along it and tilted with the slope. */
  const onRoad = (s: number, lateral: number, lift: number) => {
    const i = Math.round(s / step) % n, p = samples[i];
    const g = new THREE.Group();
    g.position.set(p.x - p.tz * lateral, heightAt(track, s) + lift, p.z + p.tx * lateral);
    g.rotation.order = 'YXZ';
    g.rotation.y = Math.atan2(p.tx, p.tz);
    g.rotation.x = -Math.atan((heightAt(track, s + 1) - heightAt(track, s - 1)) / 2);
    return g;
  };

  // ---- road, deck, metal strips ----
  const road = new THREE.MeshStandardMaterial({ map: slotRoad(), roughness: 0.22, metalness: 0.18 });
  road.map!.wrapS = road.map!.wrapT = THREE.RepeatWrapping;
  add(new THREE.Mesh(strip(-half, half, 0, 1 / 8), road), false, true);
  const deck = new THREE.MeshStandardMaterial({ color: 0x1e2230, roughness: 0.5, metalness: 0.1, side: THREE.DoubleSide });
  add(new THREE.Mesh(wall(-half, 0, -DECK), deck), true, true);
  add(new THREE.Mesh(wall(half, 0, -DECK), deck), true, true);
  add(new THREE.Mesh(strip(-half, half, -DECK), deck), true, false);
  const metal = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.85 });
  for (const lateral of [-3.15, -2.65, 2.65, 3.15]) add(new THREE.Mesh(strip(lateral - 0.045, lateral + 0.045, 0.035), metal));

  // ---- red guardrails: two rails on posts either side ----
  const red = new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.28, metalness: 0.1 });
  const postEvery = 9;
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, RAIL_HEIGHT, 0.24), red, 2 * Math.ceil(n / postEvery));
  let postCount = 0;
  const m = new THREE.Matrix4();
  for (const side of [-1, 1]) {
    const offset = side * (half + 0.35);
    const at = (i: number, h: number) => {
      const p = samples[i % n];
      return new THREE.Vector3(p.x - p.tz * offset, p.y + h, p.z + p.tx * offset);
    };
    for (const h of [RAIL_HEIGHT, RAIL_HEIGHT * 0.52]) {
      const points: THREE.Vector3[] = [];
      for (let i = 0; i < n; i += 2) points.push(at(i, h));
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), points.length, 0.14, 6, true), red), true);
    }
    for (let i = 0; i < n; i += postEvery) posts.setMatrixAt(postCount++, m.makeTranslation(at(i, RAIL_HEIGHT / 2)));
  }
  posts.count = postCount;
  add(posts, true);

  // ---- pillars under the raised parts, kept clear of the road below ----
  const pillar = new THREE.MeshStandardMaterial({ color: 0x2b3040, roughness: 0.6, metalness: 0.25 });
  const foot = new THREE.MeshStandardMaterial({ color: 0x1a1d28, roughness: 0.7 });
  const footGeometry = new THREE.CylinderGeometry(1.15, 1.35, 0.45, 12);
  for (let i = 0; i < n; i += 16) {
    const p = samples[i];
    if (p.y <= 2) continue;
    const h = p.y - DECK - MAT_Y;
    for (const lateral of [-half * 0.62, half * 0.62]) {
      const x = p.x - p.tz * lateral, z = p.z + p.tx * lateral;
      if (!clearOfTrack(x, z, half * 2 * 0.95 + 2.5, i)) continue;
      const column = add(new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.8, h, 12), pillar), true, true);
      column.position.set(x, MAT_Y + h / 2, z);
      add(new THREE.Mesh(footGeometry, foot), false, true).position.set(x, MAT_Y + 0.22, z);
    }
  }

  // ---- start line and gantry ----
  const start = onRoad(0, 0, 0.05);
  const line = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 - 0.8, 3.4), new THREE.MeshStandardMaterial({ map: checker(10, 2), roughness: 0.3 }));
  line.rotation.x = -Math.PI / 2;
  line.receiveShadow = true;
  start.add(line);
  const yellow = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 });
  for (const x of [-half - 0.8, half + 0.8]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.85, 8.2, 0.85), yellow);
    leg.position.set(x, 3.6, 0);
    leg.castShadow = true;
    start.add(leg);
  }
  const banner = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 2.6, 1.7, 0.75), new THREE.MeshStandardMaterial({ map: checker(12, 2), roughness: 0.3 }));
  banner.position.set(0, 7.2, 0);
  banner.castShadow = true;
  start.add(banner);
  scene.add(start);

  // ---- boost pads ----
  const padMaterial = new THREE.MeshStandardMaterial({ map: boostPad(), emissive: 0xf59e0b, emissiveIntensity: 0.75, roughness: 0.2 });
  const padGeometry = new THREE.PlaneGeometry(KART.padHalfWidth * 1.55, KART.padHalfLength * 2);
  for (const b of track.boosts) {
    const pad = onRoad(b.s, b.lateral, 0.07);
    const plane = new THREE.Mesh(padGeometry, padMaterial);
    // Flat on the road with the chevrons pointing along the direction of travel.
    plane.rotation.set(-Math.PI / 2, 0, Math.PI);
    plane.receiveShadow = true;
    pad.add(plane);
    scene.add(pad);
  }

  // ---- the room: floor, playmats ----
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ color: 0x161925, roughness: 0.85, metalness: 0.05 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.12;
  add(floor, false, true);
  for (const [x, z, colour] of [[-55, -55, 0x38bdf8], [55, 55, 0x4ade80], [-55, 55, 0xc084fc], [55, -55, 0xfde047]]) {
    const mat = add(new THREE.Mesh(new THREE.BoxGeometry(108, 0.16, 108), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.84 })), false, true);
    mat.position.set(x, MAT_Y - 0.08, z);
  }

  // ---- toy trees, hedges and boulders, clear of the road and of each other ----
  const trunk = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
  const leaves = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.75 });
  const darkLeaves = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.75 });
  const rock = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 });
  const placed: { x: number; z: number; r: number }[] = [];
  const canPlace = (x: number, z: number, r: number) =>
    clearOfTrack(x, z, half + r + 4.5) && placed.every(p => Math.hypot(x - p.x, z - p.z) >= r + p.r + 2.5);
  const trees: [number, number, number][] = [
    [-42, -38, 1.3], [-52, -48, 1.1], [-32, -52, 1.0], [42, 36, 1.35], [54, 44, 1.1], [30, 46, 1.05],
    [-55, 32, 1.4], [-42, 48, 1.2], [-66, 46, 1.15], [54, -44, 1.35], [42, -58, 1.15], [66, -34, 1.1],
    [-96, -10, 1.5], [98, 25, 1.5], [12, -88, 1.35], [-18, 86, 1.35],
  ];
  for (const [x, z, scale] of trees) {
    if (!canPlace(x, z, 2.6 * scale)) continue;
    placed.push({ x, z, r: 2.6 * scale });
    const tree = new THREE.Group();
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.65, 3.2, 7), trunk);
    stem.position.y = 1.6;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(2.3, 0), leaves);
    crown.position.y = 4.2;
    const top = new THREE.Mesh(new THREE.DodecahedronGeometry(1.6, 0), darkLeaves);
    top.position.set(0.8, 5.5, 0.4);
    tree.add(stem, crown, top);
    tree.position.set(x, MAT_Y, z);
    tree.scale.setScalar(scale);
    add(tree, true, true);
  }
  for (const [x, z, len, h] of [[-44, 28, 9, 2.6], [44, -36, 9, 2.5], [-46, -26, 8, 2.4], [46, 24, 8, 2.4]]) {
    if (!canPlace(x, z, len * 0.55)) continue;
    placed.push({ x, z, r: len * 0.55 });
    add(new THREE.Mesh(new THREE.BoxGeometry(len, h, 2.4), darkLeaves), true, true).position.set(x, MAT_Y + h / 2, z);
    add(new THREE.Mesh(new THREE.DodecahedronGeometry(1.8, 0), rock), true, true).position.set(x + len * 0.52, MAT_Y + 1.2, z + 1.2);
  }

  // ---- yellow street lamps beside the low parts of the road ----
  const bulb = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  for (let k = 0; k < 16; k++) {
    const i = Math.floor(k * n / 16), p = samples[i];
    if (p.y > 2.2) continue;
    const side = k % 2 ? -1 : 1, offset = side * (half + 1.5);
    const x = p.x - p.tz * offset, z = p.z + p.tx * offset;
    if (!clearOfTrack(x, z, half * 2 * 0.85, i)) continue;
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 6.8, 6), yellow), true).position.set(x, MAT_Y + 3.4, z);
    add(new THREE.Mesh(new THREE.SphereGeometry(0.48, 8, 8), bulb)).position.set(x, MAT_Y + 6.8, z);
  }

  // ---- giant toy blocks in the dark ----
  const blocks: [number, number, number, number, number, number][] = [
    [-135, -110, 24, 38, 24, 0xef4444], [135, -105, 28, 44, 22, 0x3b82f6], [135, 110, 26, 34, 26, 0xa855f7], [-130, 115, 28, 40, 24, 0xf59e0b],
  ];
  for (const [x, z, w, h, d, colour] of blocks) {
    add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.7 }))).position.set(x, -1.12 + h / 2, z);
  }

  // ---- lights: dim blue room, a warm key light with shadows, coloured arcade lights over the track ----
  scene.add(new THREE.HemisphereLight(0x818cf8, 0x1e1b4b, 2.0));
  const sun = new THREE.DirectionalLight(0xfffbeb, 2.8);
  sun.position.set(45, 75, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -105, right: 105, top: 105, bottom: -105, near: 1, far: 260 });
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  for (const [colour, x, y, z, power, reach] of [
    [0xa855f7, 0, 18, 0, 2.4, 95], [0x38bdf8, 55, 16, 20, 2.0, 85], [0xec4899, -55, 16, -15, 2.0, 85], [0xfacc15, 0, 14, 46, 1.8, 70],
  ]) {
    const light = new THREE.PointLight(colour, power * 60, reach, 1);
    light.position.set(x, y, z);
    scene.add(light);
  }

  return {
    scene,
    update(time: number) {
      padMaterial.emissiveIntensity = 0.6 + 0.35 * Math.sin(time * 6);
    },
  };
}
