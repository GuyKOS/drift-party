import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildKart, type KartModel } from './kart-model';
import './garage.css';
import { controls, rigDriver, skinArms, fitCuffs } from './driver-rig';
import { rollingWheels } from './rolling-wheels';

// IDs 2 and 3 are retired; a saved selection of either falls back to 0.
const vehicles: Record<number,string> = {0:'Crimson', 1:'Flame Rider', 4:'1913', 5:'Dragon Warlord', 6:'Viper GT'};
const vehicleIds = Object.keys(vehicles).map(Number);
export const drivers = ['Raccoon', 'Bella', 'Hoodie', 'Sunny'];
const files = [
  new URL('../assets/garage/flame.glb', import.meta.url), null,
  null,
  new URL('../assets/garage/raccoon.glb', import.meta.url),
  new URL('../assets/garage/bella.glb', import.meta.url),
  new URL('../assets/garage/hoodie.glb', import.meta.url),
  new URL('../assets/garage/boy.glb', import.meta.url)
];
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const assets: THREE.Mesh[] = [];
/**
 * Vehicle 4, the 1913 kart: a rigged model with its own wheels (Wheel_*, front ones under Steer_*), a steering wheel
 * (Steering_Wheel) and a seat, built to the Crimson's size, so the Crimson's seated driver fits it.
 */
let kart1913: THREE.Group | undefined;
/**
 * The model comes about 15% longer and 25% wider than the Crimson (2.75 x 1.91 m against 2.40 x 1.52): shrink it to
 * the others' size. The driver keeps their size, so the seat and the hands move to fit (RIDER_1913, controls[4]).
 */
const SCALE_1913 = 0.82;
/**
 * The road is drawn 3 cm above the karts' ground (town-world.ts). Rounded tyres hide that; the 1913's flat racing
 * tyres would look sunk into it, so it rides this much higher.
 */
const LIFT_1913 = 0.03;
/**
 * Where the Crimson's seated driver goes in the smaller 1913: down into its seat, a little back. The kart's steering
 * wheel then moves to the Crimson's hub in front of them (controls[4]), so the hands hold it as they do in the Crimson.
 */
const RIDER_1913 = [0, -0.05, -0.02] as const;
async function load1913() {
  const { scene } = await loader.loadAsync(new URL('../assets/garage/kart-1913.glb', import.meta.url).href);
  scene.scale.setScalar(SCALE_1913);
  scene.updateMatrixWorld(true);
  // Precise (by vertex): the rear wheels are turned in the file, and their rough box reaches 9 cm below the tyre,
  // which would lift the kart off the road.
  const box = new THREE.Box3().setFromObject(scene, true);
  scene.position.y += LIFT_1913 - box.min.y;
  // Its steering wheel goes where the driver's hands are (the Crimson's hub, tilt and rim size, controls[4]), a couple
  // of centimetres from where the model has it: the seated arms are shaped for that wheel.
  const [hubY, hubZ, tilt] = controls[4];
  const steeringWheel = scene.getObjectByName('Steering_Wheel')!;
  steeringWheel.position.set(0, (hubY + dragonSeat[1] - scene.position.y) / SCALE_1913, (hubZ + dragonSeat[2]) / SCALE_1913);
  steeringWheel.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), tilt);
  steeringWheel.scale.setScalar(1 / SCALE_1913);
  // 148 small meshes: merge the parts that move together (the body, each wheel, the steering wheel) by material, so a
  // grid of these karts stays a few hundred draw calls instead of thousands.
  for (const name of ['Chassis_Meshes', 'Steering_Wheel_Group', 'Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR']) {
    const node = scene.getObjectByName(name)!;
    mergeParts(name.startsWith('Wheel_') ? node.children[0] : node);
  }
  scene.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  const group = new THREE.Group();
  group.add(scene);
  kart1913 = group;
}
// The original body spans 2 m. Match the 1.5 m grid width and keep the driver full size.
const DRAGON_SCALE = .75;
const dragonY = (y: number) => LIFT_1913 + y * DRAGON_SCALE;
const dragonSeat = [0, dragonY(.38) - .39, -.02] as const;
const dragonOutlet = [0, dragonY(.48), -1.04 * DRAGON_SCALE] as const;
let dragon: THREE.Group;
async function loadDragon() {
  const { scene } = await loader.loadAsync(new URL('../assets/garage/dragon.glb', import.meta.url).href);
  scene.scale.setScalar(DRAGON_SCALE);
  scene.position.y = LIFT_1913;
  const get = (name: string) => scene.getObjectByName(name)!;
  // Normalize the supplied pivots to the same rig used by the 1913.
  get('Wheel_FL_Pivot').name = 'Steer_FL';
  get('Wheel_FR_Pivot').name = 'Steer_FR';
  const wheel = get('Steering');
  wheel.name = 'Steering_Wheel';
  const [hubY, hubZ, tilt] = controls[4];
  wheel.position.set(0, (hubY + RIDER_1913[1] - scene.position.y) / DRAGON_SCALE, (hubZ + RIDER_1913[2]) / DRAGON_SCALE);
  // The rim lies in the local XZ plane with its centre 2 cm above the pivot.
  wheel.rotation.x = tilt - Math.PI / 2;
  wheel.scale.setScalar(1.16 / DRAGON_SCALE);
  for (const child of wheel.children) child.position.y -= 0.02;
  for (const name of ['Chassis', 'Steering_Wheel', 'Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR']) mergeParts(get(name));
  scene.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  dragon = new THREE.Group();
  dragon.add(scene);
}
// The Viper's meshes share a skeleton. Clone the bones together with their skin bindings.
// Match the kart footprint while keeping the wheel cross-section circular in Y/Z.
const VIPER_SIZE = .95;
const VIPER_SCALE = .73 * VIPER_SIZE;
const VIPER_WIDTH_SCALE = .86 * VIPER_SIZE;
const viperSeat = [0, .26 * VIPER_SIZE - .36, .103 * VIPER_SIZE - .16] as const;
let viper: THREE.Group;
async function loadViper() {
  const { scene } = await loader.loadAsync(new URL('../assets/garage/viper-gt.glb', import.meta.url).href);
  const wheel = scene.getObjectByName('SteeringWheel')!;
  wheel.name = 'Steering_Wheel';
  const [hubY, hubZ, tilt] = controls[4];
  wheel.position.set(0, (hubY + viperSeat[1] - LIFT_1913) / VIPER_SCALE - wheel.parent!.position.y,
    (hubZ + viperSeat[2]) / VIPER_SCALE);
  wheel.rotation.x = tilt;
  wheel.scale.set(1 / VIPER_WIDTH_SCALE, 1 / VIPER_SCALE, 1 / VIPER_SCALE);
  scene.traverse(node => {
    if ((node as THREE.SkinnedMesh).isSkinnedMesh) {
      node.castShadow = true;
      node.frustumCulled = false;
    }
  });
  viper = new THREE.Group();
  viper.scale.set(VIPER_WIDTH_SCALE, VIPER_SCALE, VIPER_SCALE);
  viper.position.y = LIFT_1913;
  viper.add(scene);
}
/** Replace the meshes directly under `parent` by one mesh per material, in `parent`'s own space. */
function mergeParts(parent: THREE.Object3D) {
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const child of parent.children.slice()) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material) || mesh.children.length) continue;
    mesh.updateMatrix();
    let g = mesh.geometry.clone().applyMatrix4(mesh.matrix);
    if (g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!byMaterial.has(mesh.material)) byMaterial.set(mesh.material, []);
    byMaterial.get(mesh.material)!.push(g);
    parent.remove(mesh);
  }
  for (const [material, parts] of byMaterial) parent.add(new THREE.Mesh(mergeGeometries(parts), material));
}
/** The 1913 kart's wheels, steering and steering wheel, turned each frame. */
function driveRig(body: THREE.Object3D, vehicle: number) {
  const isDragon = vehicle === 5, isViper = vehicle === 6;
  const scale = isViper ? VIPER_SCALE : isDragon ? DRAGON_SCALE : SCALE_1913;
  const get = (name: string) => body.getObjectByName(name)!;
  const wheels = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'].map(name => {
    const node = get(name);
    const front = name.startsWith('Wheel_F');
    const radius = isViper ? .31 : front ? .29 : isDragon ? .34 : .33;
    const halfWidth = isViper ? .162 : isDragon ? (front ? .135 : .165) : (front ? .14 : .166);
    const side = (name.endsWith('L') ? 1 : -1) * (isDragon ? -1 : 1);
    node.userData.rim = { radius, offset: side * halfWidth };
    return { node, base: node.quaternion.clone(), radius: radius * scale, angle: 0 };
  });
  const steers = ['Steer_FL', 'Steer_FR'].map(name => { const node = get(name); return { node, base: node.quaternion.clone() }; });
  const wheel = get('Steering_Wheel');
  const wheelBase = wheel.quaternion.clone();
  const [, , tilt, lock] = controls[4];
  const axis = new THREE.Vector3(0, -Math.sin(tilt), Math.cos(tilt));
  const q = new THREE.Quaternion(), x = new THREE.Vector3(1, 0, 0), y = new THREE.Vector3(0, 1, 0);
  return (dt: number, steer: number, speed: number) => {
    for (const w of wheels) {
      w.angle = (w.angle + speed * dt / w.radius) % (2 * Math.PI);
      w.node.quaternion.copy(w.base).multiply(q.setFromAxisAngle(x, w.angle));
    }
    for (const s of steers) s.node.quaternion.copy(s.base).premultiply(q.setFromAxisAngle(y, -steer * 0.38));
    wheel.quaternion.copy(wheelBase).premultiply(q.setFromAxisAngle(axis, steer * lock));
  };
}
const el = (id: string) => document.getElementById(id)!;

// Bake the meshopt node transform into floating-point positions before posing.
async function load(url: URL | null, index: number) {
  if (!url) return;
  const { scene } = await loader.loadAsync(url.href);
  scene.updateMatrixWorld(true);
  const mesh = scene.getObjectByProperty('isMesh', true) as THREE.Mesh;
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  const xyz = new THREE.Float32BufferAttribute(new Float32Array(pos.count * 3), 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    xyz.setXYZ(i, p.x, p.y, p.z);
  }
  g.setAttribute('position', xyz);
  if (index < 2) g.rotateY(Math.PI / 2);
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const size = b.getSize(p);
  const scale = index < 3 ? [2.48, 2.14, 2.35][index] / size.z : 1 / size.y;
  g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
  g.scale(scale, scale, scale);
  if (index === 0) {
    // Shorten the flat nose of the cushion, leaving the raised side rails,
    // steering column and footwell in place.
    for(let i=0;i<xyz.count;i++){
      const x=Math.abs(xyz.getX(i)),y=xyz.getY(i),z=xyz.getZ(i);
      if(z>-.14 && z<.146 && y>.35 && y<.54 && x<.235){
        const inset=THREE.MathUtils.smoothstep(z,-.14,.125)
          *(1-THREE.MathUtils.smoothstep(x,.185,.235));
        xyz.setZ(i,z-.098*inset);
      }
    }
  }
  if (index === 0 || index === 2) {
    // Trim baked flames and the rear pennant above the Flame Rider exhaust.
    const indices = g.getIndex()!;
    const kept: number[] = [];
    for (let i = 0; i < indices.count; i += 3) {
      const a = indices.getX(i), b = indices.getX(i + 1), c = indices.getX(i + 2);
      const z = (xyz.getZ(a) + xyz.getZ(b) + xyz.getZ(c)) / 3;
      const y = (xyz.getY(a) + xyz.getY(b) + xyz.getY(c)) / 3;
      if (index === 0 && (z < -0.89 || (z < -0.415 && y > 1.065) || (z < -0.55 && y > 0.95))) continue;
      // Cut only the raised tips, leaving the engine, headers and tyres intact.
      const x = (xyz.getX(a) + xyz.getX(b) + xyz.getX(c)) / 3;
      if (index === 2 && z < -0.96 && y > 0.785 && Math.abs(x) > 0.245) continue;
      kept.push(a, b, c);
    }
    g.setIndex(kept);
  }
  const m = new THREE.Mesh(g, mesh.material);
  if (index === 0 || index === 2) fitExhaust(m, index === 2);
  m.castShadow = true;
  assets[index] = m;
}

// Shared turn and fore-aft poses, blended independently per racer.
// Rotate about the seat and fade the motion out at the grips and hips.
function leanPoses(g: THREE.BufferGeometry, pivot: number, angle: number, weights: Float32Array, spineZ = 0, neck = Infinity) {
  const p = g.getAttribute('position');
  g.morphTargetsRelative = true;
  g.morphAttributes.position = [-1, 1, 0].map(direction => {
    const delta = new THREE.Float32BufferAttribute(new Float32Array(p.count * 3), 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i) - pivot, z = p.getZ(i) - spineZ;
      const weight = weights[i];
      if (!direction) {
        // Flex the torso about the pelvis, keeping the chin up and palms planted.
        const pitch = .105 * weight;
        const c = Math.cos(pitch) - 1, s = Math.sin(pitch);
        delta.setXYZ(i, 0, c * y - s * z, s * y + c * z);
        continue;
      }
      const head = THREE.MathUtils.smoothstep(y, neck - .085, neck + .065) * weight;
      const yaw = -direction * .30 * head;
      const turnedX = x * Math.cos(yaw) + z * Math.sin(yaw);
      const turn = direction * angle * weight;
      const c = Math.cos(turn), s = Math.sin(turn);
      // Counter-roll at the neck, rather than tilting the entire head with the bike.
      const balance = head ? direction * .13 * head * (y - neck) : 0;
      delta.setXYZ(i, c * turnedX - s * y + balance - x, s * turnedX + (c - 1) * y,
        z * (Math.cos(yaw) - 1) - x * Math.sin(yaw));
    }
    return delta;
  });
  g.computeBoundingSphere();
}

// In local coordinates, the pipe centreline runs up and back from the engine.
const flameOutlet = [0.21, 0.658, -1.035] as const;
const pipeAngle = 0.18;
const crashOutlet = [0.382, 0.852, -1.235] as const;
/** The 1913's pipe ends (its Exhaust_Canister_* nodes: 0.56 long, tipped up about as much as the Flame Rider's), scaled. */
const outlet1913 = [0.382 * SCALE_1913, 0.63 * SCALE_1913 + LIFT_1913, -1.13 * SCALE_1913] as const;
function fitExhaust(body: THREE.Mesh, twinTurbo: boolean) {
  const steel = new THREE.MeshStandardMaterial({ color: 0x8993a4, metalness: 0.4, roughness: 0.34 });
  const lip = new THREE.MeshStandardMaterial({ color: 0xaab5c4, metalness: 0.45 });
  const inside = new THREE.MeshStandardMaterial({ color: 0x0b0d15 });
  const tube = new THREE.CylinderGeometry(0.145, 0.127, 0.29, 32).rotateX(-Math.PI / 2);
  const rim = new THREE.TorusGeometry(0.124, 0.021, 10, 32);
  const bore = new THREE.CircleGeometry(0.123, 32).rotateY(Math.PI);
  const [side, height, back] = twinTurbo ? crashOutlet : flameOutlet;
  const band = new THREE.MeshStandardMaterial({color: 0xf6a22e, metalness: 0.38, roughness: 0.36});
  const collar = new THREE.CylinderGeometry(0.137, 0.145, 0.055, 32).rotateX(-Math.PI / 2);
  for (const x of [-side, side]) {
    const pipe = new THREE.Group();
    pipe.position.set(x, height, back);
    pipe.rotation.x = twinTurbo ? 0 : pipeAngle;
    if (twinTurbo) {
      const cuff = new THREE.Mesh(collar, band);
      cuff.position.z = 0.21;
      pipe.add(cuff);
    }
    const barrel = new THREE.Mesh(tube, steel);
    barrel.position.z = 0.16;
    const mouth = new THREE.Mesh(bore, inside);
    mouth.position.z = 0.008;
    pipe.add(barrel, new THREE.Mesh(rim, lip), mouth);
    body.add(pipe);
  }
}

const steeringSlots = new WeakMap<THREE.BufferGeometry,number>();
function fitSteering(g: THREE.BufferGeometry, vehicle: number) {
  if (steeringSlots.has(g)) return;
  const [height,depth,tilt] = controls[vehicle];
  const up = Math.cos(tilt), forward = Math.sin(tilt);
  const p = g.getAttribute('position');
  const sin = new THREE.Float32BufferAttribute(new Float32Array(p.count*3),3);
  const cos = sin.clone();
  const smooth = THREE.MathUtils.smoothstep;
  for(let i=0;i<p.count;i++){
    let x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    let along=(y-height)*up+(z-depth)*forward;
    const axial=(z-depth)*up-(y-height)*forward;
    // Recess the painted rim under the new grip, leaving the spokes intact.
    const radius=Math.hypot(x,along);
    if(radius>.165 && radius<.265 && Math.abs(axial)<(vehicle===1?.084:.052)){
      const factor=1+smooth(radius,.165,.19)*((vehicle===0?.21:.22)/radius-1)*.82;
      x*=factor;
      along*=factor;
      const normal=axial*(1-.75*smooth(radius,.165,.19));
      p.setXYZ(i,x,height+along*up-normal*forward,depth+along*forward+normal*up);
    }
    let w=0;
    {
      if(vehicle===2){
        // Include mirrors and grips, tapering into the stationary fairing.
        w=smooth(y,1.10,1.225)*smooth(z,.09,.195);
      }else{
        w=(1-smooth(Math.abs(axial),.044,.089))
          *(1-smooth(Math.hypot(x,along),.257,.285));
      }
    }
    if(!w)continue;
    // Two relative targets encode a true circular arc at every steering angle.
    const lateral=along;
    sin.setXYZ(i,-lateral*w,x*up*w,x*forward*w);
    cos.setXYZ(i,x*w,lateral*up*w,lateral*forward*w);
  }
  g.morphTargetsRelative=true;
  const targets=g.morphAttributes.position ??= [];
  steeringSlots.set(g,targets.length);
  targets.push(sin,cos);
  g.computeBoundingSphere();
}

const poses = new Map<number, THREE.Mesh>();
// These static figures have no skeleton. Bend the legs at hip/knee height
// and bring the hands forward, keeping the face and backpack rigid.
function seated(driver: number, vehicle: number) {
  const key = vehicle * drivers.length + driver;
  if (poses.has(key)) return poses.get(key)!.clone();
  const rider = assets[driver + 3].clone();
  const g = rider.geometry = rider.geometry.clone();
  const a = g.getAttribute('position');
  const weights = new Float32Array(a.count);
  const arms = new Float32Array(a.count);
  const scooter = vehicle === 2;
  const bellaScooter = scooter && driver === 1;
  // Rest-pose landmarks, measured in fractions of the unposed mesh height.
  const [hip, knee, axisZ, shoulder, shoulderY, spread, sleeve] = [
    [0.31, 0.155, 0.155, 0.135, 0.55, 0.66, 0.17],
    [0.325, 0.17, 0.058, 0.112, 0.52, 0.62, 0.145],
    [0.345, 0.175, 0.01, 0.123, 0.545, 0.055, 0.103],
    [0.31, 0.16, 0.021, 0.134, 0.535, 0.69, 0.177],
  ][driver];
  const height = [1.48, 1.60, 1.52][vehicle];
  const seat = [0.39, 0.59, 1.075][vehicle] - (driver === 0 ? 0.044 : 0);
  const offset = [-0.16, -0.18, -0.215][vehicle];
  const smooth = THREE.MathUtils.smoothstep;
  const thigh = scooter ? 0.89 : 1.56;
  const shin = scooter ? 0.14 : 0.86;
  const legLength = hip - knee;
  const kneeY = -legLength * Math.cos(thigh);
  const kneeZ = legLength * Math.sin(thigh);
  const lerp = THREE.MathUtils.lerp;

  // Palm centres in the original seated poses, before fitting the controls.
  const palm = [
    [[.171,.622,.247],[.156,.567,.202],[.151,.571,.217],[.161,.578,.223]],
    [[.185,.889,.197],[.169,.829,.158],[.164,.830,.170],[.174,.844,.177]],
    [[.438,1.276,.306],[.438,1.222,.251],[.418,1.226,.268],[.431,1.231,.278]],
  ][vehicle][driver];
  const grip = [[.193,.662,.28],[.216,.856,.245],[.443,1.282,.334]][vehicle];

  const split = driver === 2 ? new Uint8Array(a.count) : null;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i) - axisZ;
    const side = Math.sign(x), width = Math.abs(x);
    // Rotate around the knee and then hip. Both transforms carry the full
    // cross-section of the trousers, including the original depth.
    const tail = driver === 0 && z < -0.125;
    const bend = tail ? 0 : 1 - smooth(y, hip - 0.05, hip + 0.055);
    const lower = 1 - smooth(y, knee - 0.038, knee + 0.038);
    const angle = lerp(thigh, shin, lower);
    const dy = y - knee;
    const sole = scooter ? smooth(hip - y, 0.09, hip - 0.057) : 0;
    const legY = kneeY + dy * Math.cos(angle) + z * Math.sin(angle) - sole * [0.132, 0.164, 0.146, 0.177][driver];
    const legZ = kneeZ - dy * Math.sin(angle) + z * Math.cos(angle) + (scooter ? smooth(hip - y, 0.01, 0.145) * 0.097 : 0);
    const py = lerp(y - hip, legY, bend);
    const pz = lerp(z, legZ, bend);

    // Swing each sleeve from its resting angle towards the steering wheel.
    // Stretch only along the shoulder-to-wrist axis, never across the sleeve.
    // Hoodie fingers sit just millimetres from the trousers in the source mesh.
    const hand = width > 0.099 && y > 0.265 && y < 0.46;
    if (split) split[i] = Number(hand);
    const arm = split && y < 0.45 ? Number(hand) : smooth(width, sleeve - 0.018, sleeve + 0.022)
      * (1 - smooth(y, shoulderY - 0.045, shoulderY + 0.022))
      * smooth(y, driver === 2 ? 0.235 : 0.255, 0.308);
    const dx = width - shoulder, down = shoulderY - y;
    const along = dx * Math.sin(spread) + down * Math.cos(spread);
    const across = dx * Math.cos(spread) - down * Math.sin(spread);
    const reach = (scooter ? 0.365 : vehicle === 1 ? 0.245 : 0.29) / [0.285, 0.245, 0.23, 0.28][driver];
    const pitch = scooter ? 1.29 : vehicle === 1 ? 1.39 : 1.31;
    const armX = shoulder + across + along * (scooter ? [0.58, 0.77, 0.76, 0.60][driver] : -0.055);
    const armY = shoulderY - hip - along * reach * Math.cos(pitch) + z * Math.sin(pitch);
    const armZ = along * reach * Math.sin(pitch) + z * Math.cos(pitch);
    const reachWeight = smooth(along, 0.015, [0.25,0.213,0.199,0.24][driver]);
    const gripWeight = arm * reachWeight;
    arms[i] = gripWeight;
    weights[i] = smooth(y, hip + 0.01, shoulderY) * (1 - gripWeight);
    const stance = scooter && !tail ? side * smooth(hip - y, 0, 0.14) * 0.055 : 0;
    const leg = smooth(hip - y, 0, hip - 0.065);
    const torso = smooth(y, hip, shoulderY);
    const shift = scooter ? -0.115 * (1 - leg) + 0.075 * torso : 0;
    const elbow = Math.sin(Math.PI * reachWeight) * arm;
    let px = lerp(x + stance, side * armX, arm) * height;
    let pyWorld = seat + lerp(py, armY, arm) * height;
    let pzWorld = offset + lerp(pz, armZ, arm) * height;
    px += side * ((grip[0] - palm[0]) * gripWeight + 0.034 * elbow);
    pyWorld += (grip[1] - palm[1]) * gripWeight - 0.054 * elbow;
    pzWorld += (grip[2] - palm[2]) * gripWeight + shift * (1 - gripWeight);
    if (scooter) {
      pyWorld -= [0.02, 0.03, 0.055, 0.04][driver] * (1 - leg) * (1 - gripWeight);
      pyWorld += (Math.max(0, y - 0.45) * 0.17 - (driver ? 0.043 : 0.012) * leg) * (1 - arm);
    }
    // Curl the tail up behind the rider instead of through the floor.
    if (tail && !scooter && y < hip + 0.04) {
      const tuck = smooth(-z, 0.125, 0.25) * (1 - smooth(y, hip - 0.015, hip + 0.04));
      pyWorld = lerp(pyWorld, seat + 0.045 + (hip - y) * 0.45, tuck);
      pzWorld = lerp(pzWorld, offset + z * 0.63, tuck);
    }
    if (vehicle === 1 && !tail) {
      // Raise the knee past the cushion edge without moving the torso or hands.
      const thighFit = smooth(hip-y,0,hip-knee)*(1-arm);
      const ankle = smooth(knee-y,.01,.118);
      pyWorld += thighFit * lerp([.071,.048,.045,.053][driver],.026,ankle);
      pzWorld += thighFit * lerp([.055,.052,.035,.038][driver],.014,ankle);
      if(driver===0)px *= 1-.24*thighFit;
    }
    if (bellaScooter) {
      // Sit closer to the controls. Shorten the thigh at the hip and flex
      // the ankle independently so the sole stays on the footboard.
      const kneeBlend = smooth(hip-y,.018,hip-knee);
      const ankle = smooth(knee-y,.015,.112);
      const foot = smooth(knee-y,.06,.125);
      const free = 1-gripWeight;
      pzWorld += (.087-.071*kneeBlend-.044*ankle)*free;
      pyWorld -= (.038+.008*kneeBlend-.047*ankle)*free;
      pyWorld -= foot*(pzWorld-.06)*.102*leg;
      const calf = kneeBlend*(1-foot)*leg;
      px += side*(.014*calf+.045*leg*(1-ankle)-.024*foot*leg);
      pzWorld += .19*(pzWorld-.058)*calf;
      // Open the elbows, relaxing the forearms without shifting the palms.
      px += side*.036*elbow;
      pyWorld -= .009*elbow;
    }
    a.setXYZ(i,px,pyWorld,pzWorld);
  }
  if (split) {
    // Remove bridges between the fused fingers and hips, retaining the shoulder seam.
    const index = g.getIndex()!;
    const kept: number[] = [];
    for (let i = 0; i < index.count; i += 3) {
      const u = index.getX(i), v = index.getX(i+1), w = index.getX(i+2);
      const mixed = split[u] !== split[v] || split[u] !== split[w];
      if (mixed && Math.max(a.getZ(u),a.getZ(v),a.getZ(w)) - Math.min(a.getZ(u),a.getZ(v),a.getZ(w)) > 0.11) continue;
      kept.push(u,v,w);
    }
    g.setIndex(kept);
  }
  fitCuffs(g,arms);
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  leanPoses(g, seat, scooter ? 0.18 : 0.21, weights, offset - (scooter ? .04 : 0),
    (shoulderY - hip + .04) * height - (scooter ? .025 : 0));
  rider.updateMorphTargets();
  if (split) {
    // A dark inner layer closes the sides where the fused sleeves were separated.
    const lining = new THREE.SphereGeometry(1, 24, 16);
    lining.scale(.104 * height, .084 * height, .079 * height);
    lining.translate(0, seat + .056 * height - (scooter ? .055 : 0), offset - (scooter ? .105 : 0));
    const vertices = lining.getAttribute('position');
    const influence = new Float32Array(vertices.count);
    for (let i = 0; i < vertices.count; i++) {
      const level = (vertices.getY(i) - seat + (scooter ? .055 : 0)) / height;
      influence[i] = smooth(level, .01, shoulderY - hip);
      if (scooter) vertices.setZ(i, vertices.getZ(i) + .075 * influence[i]);
    }
    leanPoses(lining, seat, scooter ? .18 : .21, influence, offset - (scooter ? .04 : 0));
    rider.add(new THREE.Mesh(lining, new THREE.MeshStandardMaterial({ color: 0x59613b, roughness: 1 })));
  }
  poses.set(key, rider);
  return rider.clone();
}

export function makeRacer(vehicle: number, driver: number, colour?: number): KartModel {
  if (!vehicles[vehicle]) vehicle = 0;
  if (!drivers[driver]) driver = 0;
  const frame = new THREE.Group();
  // The 1913 kart moves its own wheels and steering wheel; it leans with the frame like the others.
  const own = vehicle === 6 ? cloneRig(viper) : vehicle === 5 ? dragon.clone(true) : vehicle === 4 ? kart1913!.clone(true) : undefined;
  if (own) frame.add(own);
  const model = vehicle === 0 ? buildKart(colour) : { group: new THREE.Group(), animate: own ? driveRig(own, vehicle) : () => {} };
  if (vehicle === 2) frame.scale.setScalar(0.79);
  const body = vehicle && !own ? assets[vehicle - 1].clone() : undefined;
  const roll = own ? undefined : rollingWheels(frame, vehicle, body);
  if (body) frame.add(body);
  // It is built to the Crimson's size: the Crimson's seated pose, with hands on its own wheel (see controls[4]).
  const figure = seated(driver, own ? 0 : vehicle);
  const {mesh:rider,turn} = rigDriver(figure,own ? 4 : vehicle,driver);
  const control = body ?? model.group.children[0] as THREE.Mesh | undefined;
  if(control){
    fitSteering(control.geometry,vehicle);
    control.updateMorphTargets();
  }
  let steering = 0;
  if (own) rider.position.fromArray(vehicle === 6 ? viperSeat : vehicle === 5 ? dragonSeat : RIDER_1913);
  frame.add(rider);
  let bodyLean = 0, tuck = 0, lastSpeed: number | undefined;
  model.group.add(frame);
  model.group.userData.exhaust = [[0.37, 0.41, -1.22], flameOutlet, [0, 0.19, -0.79], crashOutlet, outlet1913, dragonOutlet, [.352 * VIPER_WIDTH_SCALE, LIFT_1913 + .166 * VIPER_SCALE, -1.568 * VIPER_SCALE]][vehicle];
  if (vehicle === 1 || own) frame.name = 'exhaust-chassis';
  if (vehicle === 1 || own) model.group.userData.pipeAngle = vehicle === 5 ? 0 : pipeAngle;
  if (vehicle === 6) model.group.userData.lampZ = 1.64 * VIPER_SCALE;
  if (vehicle === 5) {
    model.group.userData.jetScale = 1.85;
    model.group.userData.lampZ = 1.42 * DRAGON_SCALE;
  }
  model.group.userData.rear = [[0.61, 0.59], [0.524, 0.50], [0, 0.555], [0.678, 0.688], [0.65, 0.61], [.82 * DRAGON_SCALE, .76 * DRAGON_SCALE], [.695 * VIPER_WIDTH_SCALE, .91 * VIPER_SCALE]][vehicle];
  const move = model.animate;
  model.animate = (dt: number, steer: number, speed: number, drift = 0) => {
    steering = THREE.MathUtils.damp(steering, THREE.MathUtils.clamp(steer,-1,1), 17, dt);
    steer = steering;
    const angle = steer * controls[own ? 4 : vehicle][3];
    turn(angle);
    if(control){
      const mesh=control;
      const slot = steeringSlots.get(mesh.geometry)!;
      mesh.morphTargetInfluences![slot] = Math.sin(angle);
      mesh.morphTargetInfluences![slot+1] = Math.cos(angle)-1;
    }
    move(dt, steer, speed);
    roll?.(dt, speed, steer);
    const pace = THREE.MathUtils.smoothstep(Math.abs(speed), 0, 22);
    const target = (drift || steer * 0.84) * pace * (vehicle === 2 && driver === 1 ? .64 : 1);
    bodyLean = THREE.MathUtils.damp(bodyLean, target, 9, dt);
    const blend = rider.morphTargetInfluences!;
    blend[0] = Math.max(0, -bodyLean);
    blend[1] = Math.max(0, bodyLean);
    const acceleration = dt > 0 && lastSpeed !== undefined ? THREE.MathUtils.clamp((speed - lastSpeed) / dt, -32, 24) : 0;
    lastSpeed = speed;
    const load = pace * .48 - acceleration / 48;
    tuck = THREE.MathUtils.damp(tuck, THREE.MathUtils.clamp(load, -.32, 1), 7, dt);
    blend[2] = tuck;
    const lining = rider.children[0] as THREE.Mesh | undefined;
    if (lining?.morphTargetInfluences) {
      lining.morphTargetInfluences[0] = blend[0];
      lining.morphTargetInfluences[1] = blend[1];
      lining.morphTargetInfluences[2] = tuck;
    }
    const lean = (vehicle === 2 ? 0.20 : 0.035) * Math.min(1, Math.abs(speed) / 25);
    frame.rotation.z = vehicle === 0 ? control!.rotation.z : THREE.MathUtils.damp(frame.rotation.z, (drift || steer) * lean, 12, dt);
  };
  return model;
}

/** One seat in the party garage on NAKA Lite (see client/race/net.ts). */
export type LobbySeat = { name: string; vehicle: number; driver: number; chosen: boolean; ready: boolean; present: boolean; host: boolean; you: boolean };
/** `startsIn` / `autoIn` are ms at `at` (performance.now()); `started`: the race has begun, leave the garage. */
export type LobbyView = {
  seats: LobbySeat[]; youHost: boolean; started: boolean; at: number;
  /** ms at `at`: the countdown, the automatic start, the cancel when someone never comes (null: none). */
  startsIn: number | null; autoIn: number | null; cancelIn: number | null;
  /** The host may start now (on the platform only once everyone is here). */
  forceable: boolean;
};
export type Lobby = { pick(vehicle: number, driver: number): void; ready(on: boolean): void; force(): void; watch(view: (v: LobbyView) => void): void };

/**
 * The garage: pick a vehicle and a driver, then ready up. Practice: a ready room over /garage-live, then you race bots.
 * With `lobby` (NAKA Lite): the party's garage on the game server; the race starts 3 s after everyone is ready, or when
 * the host starts it. Resolves with your kart (the server's pick for you if you did not choose: a random one).
 */
export async function garage(renderer: THREE.WebGLRenderer, course: string, track: string, skip: boolean, lobby?: Lobby) {
  let vehicle = 0, driver = 0;
  try {
    const saved = JSON.parse(localStorage.getItem('kart.garage') || 'null');
    if (Number.isInteger(saved?.vehicle) && vehicles[saved.vehicle]) vehicle = saved.vehicle;
    if (Number.isInteger(saved?.driver) && drivers[saved.driver]) driver = saved.driver;
  } catch { /* Storage may be unavailable in an embedded frame. */ }
  await Promise.all([...files.map(load), load1913(), loadDragon(), loadViper()]);
  if (skip) return { vehicle, driver };
  const canvas = renderer.domElement;
  const stage = el('stage');
  const screen = el('garage');
  screen.hidden = false;
  el('loading').hidden = true;
  const other = document.createElement('a');
  const snow = track === 'snow';
  other.href = '?track='+(snow?'circuit':'snow');
  other.textContent = snow ? 'Harbor Grand Prix' : '\u2744 Snowbell Circuit';
  other.onclick = () => {
    try { localStorage.setItem('kart.garage', JSON.stringify({vehicle,driver})); } catch {}
  };
  const shot = document.createElement('img');
  shot.className = 'venue-shot';
  shot.alt = '';
  shot.src = (snow ? new URL('../assets/garage/course-snow.jpg', import.meta.url) : new URL('../assets/garage/course-circuit.jpg', import.meta.url)).href;
  if (lobby) {
    el('venue').replaceChildren(course, shot);
    el('room-note').textContent = 'Party garage \u00b7 Everyone races together';
  } else el('venue').replaceChildren(course, other, shot);
  stage.append(canvas);
  const studio = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
  const key = new THREE.DirectionalLight(0xfff0d5, 2.6);
  key.position.set(4, 5, 4);
  const rim = new THREE.DirectionalLight(0xbdeaff, 3.2);
  rim.position.set(-4, 3, -3);
  studio.add(key, rim, new THREE.HemisphereLight(0xfffaff, 0xc2c7ff, 2.25));
  renderer.setClearColor(0, 0);
  const crimson = buildKart();
  renderer.setPixelRatio(1);
  renderer.setSize(208, 156, false);
  camera.aspect = 4 / 3;
  camera.updateProjectionMatrix();
  function tile(obj: THREE.Object3D, portrait: boolean, name: string) {
    const button = document.createElement('button');
    button.type = 'button';
    const image = document.createElement('canvas');
    image.width = 208;
    image.height = 156;
    studio.add(obj);
    camera.position.set(...(portrait ? [0.14, 0.81, 0.81] : [2.75, 1.82, 2.38]) as [number,number,number]);
    camera.lookAt(0, portrait ? 0.79 : 0.74, 0);
    renderer.render(studio, camera);
    image.getContext('2d')!.drawImage(canvas, 0, 0);
    studio.remove(obj);
    button.append(image, name);
    return button;
  }
  const rides = vehicleIds.map(i => tile(i === 6 ? viper : i === 5 ? dragon : i === 4 ? kart1913! : i ? assets[i - 1] : crimson.group, false, vehicles[i]));
  const faces = drivers.map((name, i) => tile(assets[3 + i], true, name));
  el('rides').replaceChildren(...rides);
  el('faces').replaceChildren(...faces);
  const platform = new THREE.Mesh(new THREE.CylinderGeometry(1.66, 1.72, 0.13, 96),
    new THREE.MeshStandardMaterial({ color: 0x273352, metalness: 0.35, roughness: 0.42 }));
  platform.position.y = -0.07;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.61, 0.012, 8, 96), new THREE.MeshBasicMaterial({color: 0x70edff}));
  ring.rotation.x = Math.PI / 2;
  studio.add(platform, ring);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({color: 0x080f20, transparent:true, opacity:0.58}));
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(0.78, 1.13, 1);
  shadow.position.y = 0.005;
  const pivot = new THREE.Group();
  studio.add(pivot);
  let angle = 0.85;
  function draw() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.set(0, 2.3, Math.max(5.5, 6.8 / camera.aspect));
    camera.lookAt(0, 0.62, 0);
    camera.updateProjectionMatrix();
    pivot.rotation.y = angle;
    renderer.render(studio, camera);
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const options = new Map<number, THREE.Group>();
  let notify = () => {};
  function select() {
    notify();
    rides.forEach((b, i) => b.setAttribute('aria-pressed', String(vehicleIds[i] === vehicle)));
    faces.forEach((b, i) => b.setAttribute('aria-pressed', String(i === driver)));
    el('ride-name').textContent = vehicles[vehicle] + ' / ' + drivers[driver];
    const id = vehicle * drivers.length + driver;
    if (!options.has(id)) options.set(id, makeRacer(vehicle, driver).group);
    pivot.clear().add(shadow, options.get(id)!);
    draw();
  }
  /** You picked something yourself (online: otherwise the server picks for you at the start). */
  let picked = !lobby;
  rides.forEach((b, i) => b.onclick = () => { vehicle = vehicleIds[i]; picked = true; select(); });
  faces.forEach((b, i) => b.onclick = () => { driver = i; picked = true; select(); });
  let x = 0;
  stage.onpointerdown = e => { stage.setPointerCapture(e.pointerId); x = e.clientX; };
  stage.onpointermove = e => {
    if (!stage.hasPointerCapture(e.pointerId)) return;
    angle += (e.clientX - x) * 0.013;
    x = e.clientX;
    draw();
  };
  el('rotate').onclick = () => { angle += Math.PI / 2; draw(); };
  const observer = new ResizeObserver(draw);
  observer.observe(stage);
  select();
  await new Promise<void>(resolve => {
    const go = el('go') as HTMLButtonElement;
    const count = el('ready-count');
    const solo = el('solo-now');
    const list = el('lineup');
    let done = false, ready = false;
    /** A big button: its label and a small line under it. */
    const label = (button: HTMLElement, main: string, sub: string) => {
      const b = document.createElement('b'), small = document.createElement('small');
      b.textContent = main;
      small.textContent = sub;
      button.replaceChildren(b, small);
    };
    /** The lobby status box: how many are ready, a bar with a piece per player, and what happens next. */
    const status = (seats: { ready: boolean; here: boolean }[], note: string) => {
      const n = seats.filter(p => p.ready && p.here).length;
      el('status-line').textContent = n + ' / ' + seats.length + ' players ready';
      el('status-ok').hidden = n < seats.length;
      el('status-bar').replaceChildren(...seats.map(p => {
        const piece = document.createElement('i');
        piece.className = p.ready && p.here ? 'on' : p.here ? 'here' : '';
        return piece;
      }));
      el('status-note').textContent = note;
    };
    let retry: number;
    type Seat = { id: number; vehicle: number; driver: number; ready: boolean; label?: string; status?: string; host?: boolean; away?: boolean };
    function thumbnail(button: HTMLButtonElement) {
      const src = button.querySelector('canvas')!;
      const image = src.cloneNode() as HTMLCanvasElement;
      image.getContext('2d')!.drawImage(src, 0, 0);
      return image;
    }
    function row(p: Seat, mine: boolean) {
      const card = document.createElement('div');
      card.className = 'seat' + (p.ready ? ' ready' : '');
      const name = document.createElement('strong');
      // The name can be cut short on a small card; the host's crown stays.
      name.append(Object.assign(document.createElement('span'), { className: 'who', textContent: p.label ?? 'P' + p.id + (mine ? ' \u00b7 You' : '') }));
      if (p.host) name.append(Object.assign(document.createElement('em'), { className: 'crown', textContent: '\u265b', title: 'Host' }));
      name.title = name.textContent ?? '';
      const pill = document.createElement('span');
      pill.textContent = p.status ?? (p.ready ? '\u2713 Ready' : 'Choosing\u2026');
      pill.className = p.away ? 'away' : p.ready ? 'on' : '';
      const details = document.createElement('small');
      details.textContent = (vehicles[p.vehicle] ?? vehicles[0]) + ' / ' + drivers[p.driver];
      card.append(thumbnail(rides[vehicleIds.indexOf(p.vehicle)] ?? rides[0]));
      card.append(thumbnail(faces[p.driver]));
      card.append(name, pill, details);
      return card;
    }
    function connect() {
      go.disabled = true;
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/garage-live?track=' + track);
      const send = () => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ vehicle, driver, ready }));
      };
      notify = () => { ready = false; send(); };
      ws.onopen = send;
      label(solo, '\u25b6 Race solo now', 'Skip the wait and race the bots');
      solo.onclick = () => {
        done = true;
        ws.close();
        resolve();
      };
      ws.onmessage = event => {
        if (done) return;
        const state: { self: number; roster: Seat[]; seconds: number; start: boolean } = JSON.parse(event.data);
        const me = state.roster.find(p => p.id === state.self)!;
        if (state.start) {
          vehicle = vehicles[me.vehicle] ? me.vehicle : 0;
          driver = me.driver;
          done = true;
          resolve();
          return;
        }
        ready = me.ready;
        solo.hidden = !ready || state.seconds > 0;
        const total = state.roster.filter(p => p.ready).length;
        count.textContent = state.seconds ? 'Starting in ' + state.seconds + '\u2026' : total + ' / ' + state.roster.length + ' ready';
        status(state.roster.map(p => ({ ready: p.ready, here: true })), state.seconds ? 'Race starts in ' + state.seconds + ' s' : 'The race starts when everyone is ready');
        list.classList.toggle('many', state.roster.length > 2);
        list.replaceChildren(...[me, ...state.roster.filter(p => p !== me)].map(p => row(p, p === me)));
        go.disabled = false;
        go.classList.toggle('confirmed', ready);
        label(go, ready ? 'Cancel ready' : '\u2713 Ready', ready ? 'Waiting for the others' : 'Ready to race');
        go.onclick = () => { ready = !ready; send(); };
      };
      ws.onclose = event => {
        if (done) return;
        ready = false;
        solo.hidden = true;
        list.replaceChildren();
        count.textContent = event.code === 4001 ? 'Grid full - Retrying...' : 'Offline - Reconnecting...';
        go.disabled = false;
        go.classList.remove('confirmed');
        label(go, 'Race solo', 'No garage connection: race the bots now');
        status([], 'Offline - reconnecting');
        go.onclick = () => { done = true; clearTimeout(retry); resolve(); };
        retry = window.setTimeout(connect, 3000);
      };
    }
    /** The party garage on the game server. */
    function party(lobby: Lobby) {
      let view: LobbyView | undefined;
      const clock = window.setInterval(show, 250);
      notify = () => { if (picked) lobby.pick(vehicle, driver); };
      go.onclick = () => {
        if (!view) return;
        picked = true;
        lobby.ready(!view.seats.find(p => p.you)!.ready);
      };
      solo.onclick = () => lobby.force();
      label(solo, '\u25b6 Start now', 'Host can start the match immediately');
      function show() {
        if (!view || done) return;
        const me = view.seats.find(p => p.you)!;
        const left = (ms: number | null) => ms === null ? null : Math.max(0, ms - (performance.now() - view!.at));
        const starts = left(view.startsIn), auto = left(view.autoIn), cancel = left(view.cancelIn);
        const here = view.seats.filter(p => p.present);
        count.textContent = starts !== null ? 'Starting in ' + Math.ceil(starts / 1000) + '\u2026'
          : view.seats.filter(p => p.ready && p.present).length + ' / ' + view.seats.length + ' ready';
        const notes = [
          starts !== null ? 'Race starts in ' + Math.ceil(starts / 1000) + ' s' : '',
          here.length < view.seats.length ? 'Waiting for ' + (view.seats.length - here.length) + ' to join' : '',
          auto !== null && auto < 30_000 ? 'Auto start in ' + Math.ceil(auto / 1000) + ' s' : '',
          cancel !== null && cancel < 60_000 ? 'Cancels in ' + Math.ceil(cancel / 1000) + ' s' : '',
        ].filter(Boolean);
        status(view.seats.map(p => ({ ready: p.ready, here: p.present })), notes.join(' \u00b7 ') || 'The race starts 3 s after everyone is ready');
        solo.hidden = !view.youHost || !view.forceable || starts !== null;
        go.disabled = false;
        go.classList.toggle('confirmed', me.ready);
        label(go, me.ready ? 'Cancel ready' : '\u2713 Ready', me.ready ? 'Waiting for the others' : 'Ready to race');
      }
      lobby.watch(next => {
        if (done) return;
        view = next;
        const me = next.seats.find(p => p.you)!;
        if (next.started) {
          // The server's pick for you: yours, or a random one if you did not choose.
          vehicle = vehicles[me.vehicle] ? me.vehicle : 0;
          driver = drivers[me.driver] ? me.driver : 0;
          done = true;
          clearInterval(clock);
          resolve();
          return;
        }
        // More than two: small cards, so the whole party fits on screen at once.
        list.classList.toggle('many', next.seats.length > 2);
        list.replaceChildren(...[me, ...next.seats.filter(p => p !== me)].map((p, i) => row({
          id: i + 1, vehicle: p.vehicle, driver: p.driver, ready: p.ready,
          label: p.name + (p.you ? ' \u00b7 You' : ''), host: p.host, away: !p.present,
          status: !p.present ? 'Not here' : p.ready ? '\u2713 Ready' : p.chosen ? 'Picked' : 'Choosing\u2026',
        }, p.you)));
        show();
      });
    }
    if (lobby) party(lobby);
    else connect();
  });
  observer.disconnect();
  if (picked) try { localStorage.setItem('kart.garage', JSON.stringify({ vehicle, driver })); } catch {}
  document.body.prepend(canvas);
  screen.remove();
  document.getElementById('loading')!.hidden = false;
  for (const obj of [ring, platform, shadow]) { obj.geometry.dispose(); obj.material.dispose(); }
  renderer.setClearColor(0, 1);
  return { vehicle, driver };
}
