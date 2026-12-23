// The racing kart: the Meshy "Crimson Speed Kart", repainted per driver. Its red body panels take the
// driver's colour; the black, grey and yellow parts stay as they are. The kart faces +z.
// Separate the four wheel assemblies once and share the resulting geometry across drivers.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import kartUrl from '../assets/kart.glb?url';

export type KartModel = {
  group: THREE.Group;
  boostKick?: number;
  /** Per frame: smooth the lean into turns. */
  animate(dt: number, steer: number, speed: number, drift?: number, boosting?: boolean): void;
};

/** Length of the kart in metres (the physics radius is 1.15). */
const LENGTH = 2.4;
/** Turns the model's nose (-x in the file) to +z. */
const YAW = Math.PI / 2;

// Split by connected surfaces so axle triangles stay attached to the chassis.
// Mesh seams duplicate positions where UVs or normals differ.
function splitWheels(geometry: THREE.BufferGeometry) {
  const pos = geometry.getAttribute('position'), index = geometry.getIndex()!;
  const ids = new Map<string, number>();
  const parent = Array.from({ length: pos.count }, (_, i) => {
    const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].join(',');
    if (!ids.has(key)) ids.set(key, i);
    return ids.get(key)!;
  });
  const root = (i: number): number => parent[i] === i ? i : (parent[i] = root(parent[i]));
  for (let i = 0; i < index.count; i += 3) {
    const a = root(index.getX(i));
    parent[root(index.getX(i + 1))] = a;
    parent[root(index.getX(i + 2))] = a;
  }
  const bounds = new Map<number, THREE.Box3>();
  const point = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const id = root(i);
    if (!bounds.has(id)) bounds.set(id, new THREE.Box3());
    bounds.get(id)!.expandByPoint(point.fromBufferAttribute(pos, i));
  }
  const parts: number[][] = [[], [], [], [], []];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), box = bounds.get(root(a))!;
    const { min, max } = box;
    const wheel = (min.x > 0.44 || max.x < -0.44) && (min.z > 0.34 || max.z < -0.34)
      && max.z < 0.84 && min.z > -0.84 && max.y < 0.5;
    const part = wheel ? 1 + Number(min.x > 0) + 2 * Number(min.z > 0) : 0;
    parts[part].push(a, index.getX(i + 1), index.getX(i + 2));
  }
  const wheels = parts.slice(1).map(indices => {
    const g = geometry.clone();
    g.setIndex(indices);
    const box = new THREE.Box3();
    for (const i of indices) box.expandByPoint(point.fromBufferAttribute(pos, i));
    const center = box.getCenter(new THREE.Vector3());
    const radius = (box.max.y - box.min.y) / 2;
    if (radius < 0.2 || radius > 0.26) throw new Error('Unexpected kart wheel bounds');
    g.translate(-center.x, -center.y, -center.z);
    return { geometry: g, center, radius, halfWidth: (box.max.x - box.min.x) / 2 };
  });
  geometry.setIndex(parts[0]);
  return wheels;
}

let source: { wheels: ReturnType<typeof splitWheels>; mesh: THREE.Mesh; texture: THREE.Texture } | null = null;

/** Load the kart once before building any. */
export async function loadKart(): Promise<void> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(kartUrl);
  let mesh: THREE.Mesh | undefined;
  gltf.scene.traverse(o => { if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; });
  if (!mesh) throw new Error('kart.glb has no mesh');
  const material = mesh.material as THREE.MeshStandardMaterial;
  if (!material.map) throw new Error('kart.glb has no base colour texture');
  // Centre it, sit it on the ground and scale it to LENGTH, once, in the geometry.
  const geometry = mesh.geometry;
  // Meshopt positions are normalized int16. Baking a 2.4 m length into
  // that buffer wraps coordinates outside [-1, 1] across the kart.
  const position = geometry.getAttribute('position');
  if (position.normalized) {
    const unpacked = new THREE.Float32BufferAttribute(new Float32Array(position.count * 3), 3);
    for (let i = 0; i < position.count; i++) {
      unpacked.setXYZ(i, position.getX(i), position.getY(i), position.getZ(i));
    }
    geometry.setAttribute('position', unpacked);
  }
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const size = box.getSize(new THREE.Vector3());
  const scale = LENGTH / Math.max(size.x, size.z);
  geometry.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  geometry.scale(scale, scale, scale);
  geometry.rotateY(YAW);
  source = { mesh, wheels: splitWheels(geometry), texture: material.map };
}

const toHsv = (r: number, g: number, b: number): [number, number, number] => {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return [((h * 60) + 360) % 360, max === 0 ? 0 : d / max, max];
};
const fromHsv = (h: number, s: number, v: number): [number, number, number] => {
  const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
};
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** The kart texture with its red paint changed to `colour`. */
function repaint(colour: number): THREE.Texture {
  const base = source!.texture;
  const image = base.image as CanvasImageSource & { width: number; height: number };
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  const c = new THREE.Color(colour);
  const [th, ts, tv] = toHsv(c.r, c.g, c.b);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const [h, s, v] = toHsv(r, g, b);
    // Only the red paint: hue within ~25° of red, clearly saturated. Soft edges so seams don't show.
    const hueOff = Math.min(h, 360 - h);
    const w = clamp01((28 - hueOff) / 10) * clamp01((s - 0.35) / 0.2);
    if (w <= 0) continue;
    const [nr, ng, nb] = fromHsv(th, ts * Math.min(1, s / 0.85), Math.min(1, v * tv / 0.92));
    data[i] = (r + (nr - r) * w) * 255;
    data[i + 1] = (g + (ng - g) * w) * 255;
    data[i + 2] = (b + (nb - b) * w) * 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = base.flipY;
  texture.colorSpace = base.colorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Omit the colour to keep the original paint. Call loadKart() first. */
export function buildKart(colour?: number): KartModel {
  if (!source) throw new Error('loadKart() first');
  const group = new THREE.Group();
  const material = (source.mesh.material as THREE.MeshStandardMaterial).clone();
  // Keep the original Crimson Speed paint for the player.
  if (colour !== undefined) material.map = repaint(colour);
  const body = new THREE.Mesh(source.mesh.geometry, material);
  body.castShadow = true;
  group.add(body);
  const rubber = material.clone();
  // Contrasting tread grooves on the outside of the rolling tyre.
  rubber.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vTyre;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvTyre = position;');
    shader.fragmentShader = 'varying vec3 vTyre;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>', [
        '#include <map_fragment>',
        'float tread = cos(12.0 * atan(vTyre.y, vTyre.z) + abs(vTyre.x) * 24.0);',
        'float mask = smoothstep(0.205, 0.22, length(vTyre.yz)) * smoothstep(0.67, 0.93, tread);',
        'diffuseColor.rgb += vec3(0.048) * mask;',
      ].join('\n'));
  };
  const wheels = source.wheels.map(({ geometry, center, radius, halfWidth }) => {
    const wheel = new THREE.Mesh(geometry, rubber);
    wheel.rotation.order = 'YXZ';
    wheel.position.copy(center);
    wheel.userData.rim = { radius, offset: Math.sign(center.x) * halfWidth };
    wheel.castShadow = true;
    group.add(wheel);
    return { wheel, radius };
  });
  const animate = (dt: number, steer: number, speed: number) => {
    for (const { wheel, radius } of wheels) {
      wheel.rotation.x = (wheel.rotation.x + speed * dt / radius) % (2 * Math.PI);
      if (wheel.position.z > 0) wheel.rotation.y = -steer * 0.32;
    }
    const lean = steer * Math.min(1, Math.abs(speed) / 25) * 0.07;
    body.rotation.z = THREE.MathUtils.damp(body.rotation.z, lean, 12, dt);
  };
  return { group, animate };
}
