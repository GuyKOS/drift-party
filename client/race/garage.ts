import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { drivers, VEHICLES, isDriver } from '../../shared/looks';
import { KART } from '../../shared/kart';
import type { CourseId } from '../../shared/race';
import { CIRCUIT, SNOW, type Track } from '../../shared/track';
import { buildKart, type KartModel } from './kart-model';
import { socketUrl } from './socket-url';
import './garage.css';
import { controls, rigDriver, figures, loadDrivers, SPORT_SCALE, SPORT_LIFT, usesSportRig } from './driver-rig';
// Retired vehicle IDs stay unused so old selections fall back to Crimson.
const vehicles: Record<number,string> = {0:'Crimson', 4:'Club1913RS', 5:'FangRS', 6:'Viper GT', 8:'AzureOpen', 9:'CrimsonRS'};
const vehicleIds = VEHICLES;
export { drivers };
export const garageCourses: { id: CourseId; track: Track; difficulty: string; image: URL }[] = [
  { id: 'snow', track: SNOW, difficulty: 'Advanced', image: new URL('../assets/garage/course-snow.jpg', import.meta.url) },
  { id: 'circuit', track: CIRCUIT, difficulty: 'Technical', image: new URL('../assets/garage/course-circuit.jpg', import.meta.url) },
];
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const VIPER_LIFT = .03;
// The Viper's meshes share a skeleton. Clone the bones together with their skin bindings.
// Match the kart footprint while keeping the wheel cross-section circular in Y/Z.
const VIPER_SIZE = .95;
const VIPER_SCALE = .73 * VIPER_SIZE;
const VIPER_WIDTH_SCALE = .86 * VIPER_SIZE;
let viper: THREE.Group;
async function loadViper() {
  const { scene } = await loader.loadAsync(new URL('../assets/garage/viper-gt.glb', import.meta.url).href);
  const wheel = scene.getObjectByName('SteeringWheel')!;
  wheel.name = 'Steering_Wheel';
  const [hubY, hubZ, tilt] = controls[6];
  wheel.position.set(0, (hubY - VIPER_LIFT) / VIPER_SCALE - wheel.parent!.position.y,
    hubZ / VIPER_SCALE);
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
  viper.position.y = VIPER_LIFT;
  viper.add(scene);
}
const CLUB_WIDTH = .935;
const sportCars: Record<number, THREE.Group> = {};
async function loadSportCar(id: number, url: URL) {
  const { scene } = await loader.loadAsync(url.href);
  scene.scale.setScalar(SPORT_SCALE);
  if (id === 4) scene.scale.x *= CLUB_WIDTH;
  scene.position.y = SPORT_LIFT;
  scene.getObjectByName('Steering')!.name = 'Steering_Wheel';
  scene.traverse(node => {
    node.name = node.name.replace(/^Turn_/, 'Steer_');
    if ((node as THREE.Mesh).isMesh) node.castShadow = true;
  });
  sportCars[id] = scene;
}

// Rolling radius and outer rim offset at the front and rear, in model units.
const wheelSizes: Record<number, [number, number, number, number]> = {
  4: [.3185, .234, .3715, .272],
  5: [.2834, .212, .388, .290],
  6: [.31, .162, .31, .162],
  8: [.299, .214, .299, .214],
  9: [.328, .214, .328, .214],
};

function driveRig(body: THREE.Object3D, vehicle: number) {
  const sport = usesSportRig(vehicle);
  const scale = sport ? SPORT_SCALE : VIPER_SCALE;
  const [frontRadius, frontOffset, rearRadius, rearOffset] = wheelSizes[vehicle];
  const get = (name: string) => body.getObjectByName(name)!;
  const wheels = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'].map(name => {
    const node = get(name);
    const front = name.startsWith('Wheel_F');
    const radius = front ? frontRadius : rearRadius;
    const halfWidth = front ? frontOffset : rearOffset;
    const side = (name.endsWith('L') ? 1 : -1) * (sport ? -1 : 1);
    node.userData.rim = { radius, offset: side * halfWidth, club: vehicle === 4 };
    return { node, base: node.quaternion.clone(), radius: radius * scale, angle: 0 };
  });
  const steers = ['Steer_FL', 'Steer_FR'].map(name => { const node = get(name); return { node, base: node.quaternion.clone() }; });
  const wheel = get('Steering_Wheel');
  const wheelBase = wheel.quaternion.clone();
  const [, , tilt, lock] = controls[vehicle];
  const axis = new THREE.Vector3(0, -Math.sin(tilt), Math.cos(tilt));
  const q = new THREE.Quaternion(), x = new THREE.Vector3(1, 0, 0), y = new THREE.Vector3(0, 1, 0);
  // Sport car bones use Z-up under the rotated root. Convert both steering axes.
  if (sport) {
    y.set(0, 0, 1);
    axis.set(0, -Math.cos(tilt), -Math.sin(tilt));
  }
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

const pipeAngle = 0.18;
const steeringSlots = new WeakMap<THREE.BufferGeometry,number>();
function fitSteering(g: THREE.BufferGeometry) {
  if (steeringSlots.has(g)) return;
  const [height,depth,tilt] = controls[0];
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
    if(radius>.165 && radius<.265 && Math.abs(axial)<.052){
      const factor=1+smooth(radius,.165,.19)*(.21/radius-1)*.82;
      x*=factor;
      along*=factor;
      const normal=axial*(1-.75*smooth(radius,.165,.19));
      p.setXYZ(i,x,height+along*up-normal*forward,depth+along*forward+normal*up);
    }
    const w=(1-smooth(Math.abs(axial),.044,.089)) * (1-smooth(Math.hypot(x,along),.257,.285));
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

// Pipe centre, jet width multiplier, light position and half-track before scaling.
const sportEffects: Record<number, [number, number, number, number, number, number, number]> = {
  4: [.474, .606, 1.699, .55, 1.913, .223, 1.019],
  5: [.357, .299, 1.705, .56, 1.92, .487, .959],
  8: [.591, .285, 1.81, .52, 1.81, .58, .951],
  9: [0, .459, 1.802, .82, 1.94, .45, .951],
};

export function makeRacer(vehicle: number, driver: number, colour?: number): KartModel {
  if (!vehicles[vehicle]) vehicle = 0;
  if (!drivers[driver]) driver = 0;
  const frame = new THREE.Group();
  // Keep the seat, driver and steering wheel in the same leaning frame.
  const own = sportCars[vehicle] ? cloneRig(sportCars[vehicle]) : vehicle === 6 ? cloneRig(viper) : undefined;
  if (own) frame.add(own);
  const model: KartModel = own ? { group: new THREE.Group(), animate: driveRig(own, vehicle) } : buildKart(colour);
  const { rider, turn } = rigDriver(driver, vehicle);
  const control = own ? undefined : model.group.children[0] as THREE.Mesh;
  if(control){
    fitSteering(control.geometry);
    control.updateMorphTargets();
  }
  let steering = 0;
  frame.add(rider);
  let bodyLean = 0, tuck = 0, lastSpeed: number | undefined;
  model.group.add(frame);
  if (own) frame.name = 'exhaust-chassis';
  const effects = model.group.userData;
  if (usesSportRig(vehicle)) {
    const [side, height, back, jetScale, lampZ, lampY, axle] = sportEffects[vehicle];
    const widthScale = SPORT_SCALE * (vehicle === 4 ? CLUB_WIDTH : 1);
    if (vehicle === 4) {
      effects.lampX = .581 * widthScale;
      effects.trailHeight = SPORT_LIFT + .374 * SPORT_SCALE;
    }
    Object.assign(effects, {
      exhaust: [side * widthScale, SPORT_LIFT + height * SPORT_SCALE, -back * SPORT_SCALE],
      rear: [axle * widthScale, .986 * SPORT_SCALE],
      pipeAngle: 0, pipeSpread: 0, jetScale,
      lampZ: lampZ * SPORT_SCALE, lampY: SPORT_LIFT + lampY * SPORT_SCALE,
    });
  } else if (vehicle === 6) {
    effects.exhaust = [.352 * VIPER_WIDTH_SCALE, VIPER_LIFT + .166 * VIPER_SCALE, -1.568 * VIPER_SCALE];
    effects.rear = [.695 * VIPER_WIDTH_SCALE, .91 * VIPER_SCALE];
    effects.pipeAngle = pipeAngle;
    effects.lampZ = 1.64 * VIPER_SCALE;
  } else {
    effects.exhaust = [.37, .41, -1.22];
    effects.rear = [.61, .59];
  }
  const move = model.animate;
  let boostAge = 0, kick = 0;
  model.animate = (dt: number, steer: number, speed: number, drift = 0, boosting = false) => {
    steering = THREE.MathUtils.damp(steering, THREE.MathUtils.clamp(steer,-1,1), 17, dt);
    steer = steering;
    const angle = steer * controls[vehicle][3];

    if(control){
      const mesh=control;
      const slot = steeringSlots.get(mesh.geometry)!;
      mesh.morphTargetInfluences![slot] = Math.sin(angle);
      mesh.morphTargetInfluences![slot+1] = Math.cos(angle)-1;
    }
    move(dt, steer, speed);

    const pace = THREE.MathUtils.smoothstep(Math.abs(speed), 0, 22);
    const target = (drift || steer * 0.84) * pace;
    bodyLean = THREE.MathUtils.damp(bodyLean, target, 9, dt);
    const acceleration = dt > 0 && lastSpeed !== undefined ? THREE.MathUtils.clamp((speed - lastSpeed) / dt, -32, 24) : 0;
    lastSpeed = speed;
    const load = pace * .48 - acceleration / 48;
    tuck = THREE.MathUtils.damp(tuck, THREE.MathUtils.clamp(load, -.32, 1), 7, dt);
    // One kick on ignition, then a small rebound even while boost stays active.
    if (boosting) {
      boostAge += dt;
      const smooth = THREE.MathUtils.smoothstep;
      const launch = smooth(boostAge, 0, .14) * (1 - smooth(boostAge, .23, .64));
      const rebound = smooth(boostAge, .52, .7) * (1 - smooth(boostAge, .7, .94));
      kick = launch - .12 * rebound;
    } else {
      boostAge = 0;
      kick = THREE.MathUtils.damp(kick, 0, 16, dt);
    }
    model.boostKick = Math.max(0, kick);
    turn(angle, bodyLean, tuck, kick);
    const lean = 0.035 * Math.min(1, Math.abs(speed) / 25);
    frame.rotation.z = vehicle === 0 ? control!.rotation.z : THREE.MathUtils.damp(frame.rotation.z, (drift || steer) * lean, 12, dt);
  };
  return model;
}

/** One seat in the party garage on NAKA Lite (see client/race/net.ts). */
export type LobbySeat = { name: string; vehicle: number; driver: number; chosen: boolean; driverChosen: boolean; vote: CourseId | null; ready: boolean; present: boolean; host: boolean; you: boolean };
/** `startsIn` / `autoIn` are ms at `at` (performance.now()); `started`: the race has begun, leave the garage. */
export type LobbyView = {
  seats: LobbySeat[]; youHost: boolean; started: boolean; at: number;
  /** ms at `at`: the countdown, the automatic start, the cancel when someone never comes (null: none). */
  startsIn: number | null; autoIn: number | null; cancelIn: number | null;
  /** Whether the test room host can start now (null on NAKA Lite). */
  forceable: boolean | null;
};
export type Lobby = { pick(vehicle: number | undefined, driver: number): void; vote(course: CourseId): void; ready(on: boolean): void; force(): void; watch(view: (v: LobbyView) => void): void };

function courseOutline(track: Track) {
  const canvas = document.createElement('canvas');
  canvas.className = 'circuit-outline';
  canvas.width = 104;
  canvas.height = 74;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d')!;
  const xs = track.samples.map(p => p.x), zs = track.samples.map(p => p.z);
  const left = Math.min(...xs), right = Math.max(...xs), north = Math.min(...zs), south = Math.max(...zs);
  const scale = Math.min((canvas.width - 12) / (right - left), (canvas.height - 12) / (south - north));
  track.samples.forEach((p, i) => {
    const x = canvas.width / 2 + (p.x - (left + right) / 2) * scale;
    const y = canvas.height / 2 + (p.z - (north + south) / 2) * scale;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#10192f';
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#d7f5ff';
  ctx.stroke();
  return canvas;
}

function showroomReflection() {
  const reflection = new Reflector(new THREE.CircleGeometry(1.57, 96), {
    textureWidth: 512, textureHeight: 320, multisample: 0, clipBias: 0.002,
    shader: {
      uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
      vertexShader: /* glsl */`
        uniform mat4 textureMatrix;
        varying vec4 mirrored;
        varying vec2 deckPosition;
        void main() {
          mirrored = textureMatrix * vec4(position, 1.0);
          deckPosition = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse;
        varying vec4 mirrored;
        varying vec2 deckPosition;
        void main() {
          vec2 uv = mirrored.xy / mirrored.w;
          vec2 across = vec2(0.005, 0.0);
          vec2 along = vec2(0.0, 0.009);
          vec4 image = texture2D(tDiffuse, uv) * 0.4;
          image += (texture2D(tDiffuse, uv + across) + texture2D(tDiffuse, uv - across)) * 0.15;
          image += (texture2D(tDiffuse, uv + along) + texture2D(tDiffuse, uv - along)) * 0.15;
          float rimFade = 1.0 - smoothstep(1.14, 1.57, length(deckPosition));
          gl_FragColor = vec4(image.rgb * vec3(0.72, 0.83, 1.0), image.a * rimFade * 0.43);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  });
  const material = reflection.material as THREE.ShaderMaterial;
  material.transparent = true;
  material.depthWrite = false;
  reflection.rotation.x = -Math.PI / 2;
  reflection.position.y = 0.001;
  return reflection;
}

function showroomGlow(radius: number, height: number, color: number, strength: number) {
  const spread = 0.17;
  const glow = new THREE.Mesh(new THREE.RingGeometry(radius - spread, radius + spread, 96), new THREE.ShaderMaterial({
    uniforms: { lightColor: { value: new THREE.Color(color) }, strength: { value: strength }, radius: { value: radius } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      varying vec2 deckPosition;
      void main() {
        deckPosition = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 lightColor;
      uniform float strength;
      uniform float radius;
      varying vec2 deckPosition;
      void main() {
        float distanceToLight = abs(length(deckPosition) - radius);
        float halo = 1.0 - smoothstep(0.0, 0.17, distanceToLight);
        gl_FragColor = vec4(lightColor, halo * halo * strength);
        #include <colorspace_fragment>
      }`,
  }));
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = height;
  return glow;
}

/**
 * The garage: pick a vehicle and a driver, then ready up. Practice: a ready room over /garage-live, then you race bots.
 * With `lobby`: the party's garage on the game server. The race starts when everyone has been ready for 3 s or the
 * selection timer runs out. In local test rooms the host can also start once everyone picks a vehicle.
 */
export async function garage(renderer: THREE.WebGLRenderer, course: string, track: string, skip: boolean, lobby?: Lobby) {
  let vehicle = 0, driver = 0;
  try {
    const saved = JSON.parse(localStorage.getItem('kart.garage') || 'null');
    if (Number.isInteger(saved?.vehicle) && vehicles[saved.vehicle]) vehicle = saved.vehicle;
    if (isDriver(saved?.driver)) driver = saved.driver;
  } catch { /* Storage may be unavailable in an embedded frame. */ }
  await Promise.all([
    loadViper(), loadDrivers(loader),
    loadSportCar(4, new URL('../assets/garage/Club1913RS.glb', import.meta.url)),
    loadSportCar(5, new URL('../assets/garage/FangRS.glb', import.meta.url)),
    loadSportCar(8, new URL('../assets/garage/AzureOpen.glb', import.meta.url)),
    loadSportCar(9, new URL('../assets/garage/CrimsonRS.glb', import.meta.url)),
  ]);
  if (skip) return { vehicle, driver, track };
  const canvas = renderer.domElement;
  const stage = el('stage');
  const screen = el('garage');
  let layoutScale = 1;
  function fitGarage() {
    layoutScale = Math.max(1, Math.min(innerWidth / 1920, innerHeight / 1080));
    screen.style.setProperty('--garage-scale', String(layoutScale));
    const pixelRatio = Math.min(devicePixelRatio * layoutScale, 2);
    if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio);
  }
  let focusedCourse = Math.max(0, garageCourses.findIndex(option => option.id === track));
  el('circuit-context').textContent = lobby ? 'Map vote' : course;
  if (lobby) {
    el('circuit-title').textContent = 'Vote for circuit';
    el('circuit-subtitle').textContent = '\u0e42\u0e2b\u0e27\u0e15\u0e2a\u0e19\u0e32\u0e21';
  }
  el('circuit-total').textContent = `${garageCourses.length} circuits available`;
  const circuitPosition = el('circuit-position');
  function updateCircuitPosition() {
    circuitPosition.textContent = `${focusedCourse + 1} / ${garageCourses.length}`;
  }
  updateCircuitPosition();
  const courseCards = garageCourses.map((option, index) => {
    const card = document.createElement('button');
    card.className = 'circuit-card';
    card.type = 'button';
    card.setAttribute('aria-pressed', String(!lobby && option.id === track));
    if (lobby) card.onclick = () => {
      focusedCourse = index;
      updateCircuitPosition();
      lobby.vote(option.id);
    };
    const shot = new Image();
    shot.alt = '';
    shot.src = option.image.href;
    const title = document.createElement('strong');
    title.textContent = option.track.name;
    const laps = document.createElement('small');
    laps.textContent = `${KART.laps} laps \u00b7 ${option.difficulty}`;
    const info = document.createElement('div');
    info.className = 'circuit-info';
    const voters = document.createElement('div');
    voters.className = 'circuit-voters';
    info.append(laps);
    if (lobby) info.append(voters);
    card.append(shot, title, info, courseOutline(option.track));
    return { card, voters, id: option.id, shownVotes: '' };
  });
  el('venue').replaceChildren(...courseCards.map(({ card }) => card));
  function browseCircuit(direction: number, keyboard = false) {
    const next = (focusedCourse + direction + courseCards.length) % courseCards.length;
    const card = courseCards[next].card;
    if (keyboard) card.focus({ preventScroll: true });
    card.click();
  }
  el('circuit-prev').onclick = () => browseCircuit(-1);
  el('circuit-next').onclick = () => browseCircuit(1);
  el('venue').onkeydown = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    if (!event.repeat) browseCircuit(event.key === 'ArrowLeft' ? -1 : 1, true);
  };
  el('grid-course').textContent = lobby ? 'Most votes win / Ties are random' : course;
  el('grid-laps').textContent = `${KART.laps} laps`;
  const roomId = lobby ? new URLSearchParams(location.search).get('session') : null;
  if (roomId) {
    const room = el('grid-room-id');
    room.textContent = `Room ${roomId}`;
    room.title = room.textContent;
    room.hidden = false;
  }
  if (lobby) {
    el('room-note').hidden = true;
  }
  const speeds = garageCourses.map(({ track }) => (track.engine?.speed ?? KART.maxSpeed) * 3.6);
  const acceleration = [...new Set(garageCourses.map(({ track }) => track.engine?.acceleration ?? KART.accel))];
  for (const [name, detail] of [
    ['Speed', `${Math.round(Math.min(...speeds))}–${Math.round(Math.max(...speeds))} km/h depending on the circuit`],
    ['Acceleration', `${acceleration.join(' / ')} m/s² on the grid circuits`],
    ['Handling', `${KART.steerRate} rad/s peak steering rate`],
  ]) {
    const stat = document.createElement('span');
    stat.title = detail;
    stat.textContent = name;
    el('ride-stats').append(stat);
  }
  const sound = el('sound');
  el('garage-clock').before(sound);
  screen.hidden = false;
  el('loading').hidden = true;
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
    camera.position.set(...(portrait ? [0.24, 1.52, 1.26] : [2.75, 1.82, 2.38]) as [number,number,number]);
    camera.lookAt(0, portrait ? 1.41 : 0.74, 0);
    renderer.render(studio, camera);
    image.getContext('2d')!.drawImage(canvas, 0, 0);
    studio.remove(obj);
    const label = document.createElement('span');
    label.textContent = name;
    button.append(image, label);
    return button;
  }
  const rides = vehicleIds.map(i => tile(sportCars[i] ?? (i === 6 ? viper : crimson.group), false, vehicles[i]));
  const faces = drivers.map((name, i) => tile(figures[i], true, name));
  el('rides').replaceChildren(...rides);
  el('faces').replaceChildren(...faces);
  const platform = new THREE.Mesh(new THREE.CylinderGeometry(1.68, 1.79, 0.18, 96),
    new THREE.MeshStandardMaterial({ color: 0x263850, metalness: 0.38, roughness: 0.42 }));
  platform.position.y = -0.095;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.16, 2.23, 0.14, 96),
    new THREE.MeshStandardMaterial({ color: 0x2b3d59, metalness: 0.34, roughness: 0.44 }));
  base.position.y = -0.2;
  const rings = [
    [1.56, 0.005, 0x698aa5, 0.003, 1], [1.61, 0.018, 0xadffff, 0.012, 1],
    [1.8, 0.023, 0xd7a3ff, -0.135, 1], [2.17, 0.014, 0x85c5ff, -0.145, 1],
  ].map(([radius, width, color, height, opacity]) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, width, 8, 96), new THREE.MeshBasicMaterial({
      color, toneMapped: false, opacity, transparent: opacity < 1, depthWrite: opacity === 1,
      blending: opacity < 1 ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = height;
    return ring;
  });
  const markers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.175, 0.012, 0.024),
    new THREE.MeshBasicMaterial({ color: 0xaaffff, toneMapped: false }), 12);
  const marker = new THREE.Object3D();
  for (let i = 0; i < markers.count; i++) {
    const theta = i * Math.PI * 2 / markers.count;
    marker.position.set(2.015 * Math.sin(theta), -0.124, 2.015 * Math.cos(theta));
    marker.rotation.y = theta + Math.PI / 2;
    marker.updateMatrix();
    markers.setMatrixAt(i, marker.matrix);
  }
  const seams = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 0.003, 0.01),
    new THREE.MeshStandardMaterial({ color: 0x14253b, roughness: 0.7 }), markers.count);
  for (let i = 0; i < seams.count; i++) {
    const theta = (i + 0.5) * Math.PI * 2 / seams.count;
    marker.position.set(1.975 * Math.sin(theta), -0.126, 1.975 * Math.cos(theta));
    marker.rotation.y = theta + Math.PI / 2;
    marker.updateMatrix();
    seams.setMatrixAt(i, marker.matrix);
  }
  const deck = new THREE.Group();
  const reflection = showroomReflection();
  const glows = [
    showroomGlow(1.61, 0.013, 0x52dfff, 0.52),
    showroomGlow(1.8, -0.119, 0xa274ff, 0.42),
    showroomGlow(2.17, -0.119, 0x53a9ff, 0.42),
  ];
  deck.add(platform, base, reflection, markers, seams, ...rings, ...glows);
  deck.scale.set(0.92, 0.75, 0.92);
  const cyanFill = new THREE.PointLight(0x66dfff, 6.5, 5);
  cyanFill.position.set(-1.55, 1.15, 1.05);
  const violetFill = new THREE.PointLight(0x9c72ff, 3, 5);
  violetFill.position.set(1.55, 0.75, -0.9);
  const hoodLight = new THREE.DirectionalLight(0xb3deff, 0.85);
  hoodLight.position.set(-1.8, 4, 4);
  studio.add(deck, cyanFill, violetFill, hoodLight);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ color: 0x080f20, transparent: true, opacity: 0.44, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(0.78, 1.13, 1);
  shadow.position.y = 0.005;
  const pivot = new THREE.Group();
  pivot.scale.setScalar(0.92);
  studio.add(pivot);
  let angle = 0.85;
  function draw() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Bound the projected size on tall displays while keeping the preview inside narrow layouts.
    const previewHeight = THREE.MathUtils.clamp(w * 0.36, 208, 360);
    camera.zoom = Math.min(1.05, previewHeight / h);
    camera.position.set(0, 2.04, Math.max(5.25, 7.4 / camera.aspect));
    camera.lookAt(0, 0.35, 0);
    camera.updateProjectionMatrix();
    pivot.rotation.y = angle;
    renderer.render(studio, camera);
  }
  function resizeGarage() {
    fitGarage();
    draw();
  }
  camera.fov = 27;
  const options = new Map<number, THREE.Group>();
  let notify = () => {};
  function select(sendPick = false) {
    if (sendPick) notify();
    rides.forEach((b, i) => b.setAttribute('aria-pressed', String(picked && vehicleIds[i] === vehicle)));
    faces.forEach((b, i) => b.setAttribute('aria-pressed', String(i === driver)));
    el('ride-name').textContent = vehicles[vehicle] + ' / ' + drivers[driver];
    const id = vehicle * drivers.length + driver;
    if (!options.has(id)) options.set(id, makeRacer(vehicle, driver).group);
    pivot.clear().add(shadow, options.get(id)!);
    draw();
  }
  /** You chose a vehicle (online: otherwise the server picks for you at the start). */
  function lockColours(taken: number[]) {
    faces.forEach((button, i) => {
      button.disabled = taken.includes(i);
      button.title = button.disabled ? drivers[i] + ' (Taken)' : drivers[i];
    });
  }
  let picked = !lobby;
  rides.forEach((b, i) => b.onclick = () => { vehicle = vehicleIds[i]; picked = true; select(true); });
  faces.forEach((b, i) => b.onclick = () => { driver = i; select(true); });
  let x = 0;
  stage.onpointerdown = e => { stage.setPointerCapture(e.pointerId); x = e.clientX; };
  stage.onpointermove = e => {
    if (!stage.hasPointerCapture(e.pointerId)) return;
    angle += (e.clientX - x) * 0.013 / layoutScale;
    x = e.clientX;
    draw();
  };
  el('rotate').onclick = () => { angle += Math.PI / 2; draw(); };
  const observer = new ResizeObserver(draw);
  fitGarage();
  addEventListener('resize', resizeGarage);
  observer.observe(stage);
  select();
  await new Promise<void>(resolve => {
    const go = el('go') as HTMLButtonElement;
    const count = el('ready-count');
    const clock = el('garage-clock');
    const clockLabel = el('clock-label');
    const clockUnit = el('clock-unit');
    const clockNote = el('status-note');
    const gridCountdown = el('grid-countdown');
    const gridTime = el('grid-time');
    const actionCountdown = el('action-countdown');
    const gridReady = el('grid-ready');
    const readyStatus = el('status-line');
    const readyMeter = el('lobby-ready') as HTMLProgressElement;
    const solo = el('solo-now') as HTMLButtonElement;
    const list = el('lineup');
    let done = false, ready = false;
    const label = (button: HTMLElement, text: string) => {
      const title = button.firstElementChild!;
      if (title.textContent !== text) title.textContent = text;
    };
    function showClock(title: string, value: string, note: string, timing?: 'auto' | 'ready') {
      const counting = timing !== undefined;
      const urgent = timing === 'ready' || (timing === 'auto' && Number(value) <= 10);
      if (clockLabel.textContent !== title) clockLabel.textContent = title;
      if (count.textContent !== value) count.textContent = value;
      clockUnit.hidden = !counting;
      if (clockNote.textContent !== note) clockNote.textContent = note;
      clock.classList.toggle('urgent', urgent);
      gridCountdown.hidden = actionCountdown.hidden = !counting;
      if (!counting) return;
      const time = `${value}s`;
      const footer = `${timing === 'auto' ? 'Auto start in' : 'Game starting in'} ${time}`;
      if (gridTime.textContent !== time) gridTime.textContent = time;
      if (actionCountdown.textContent !== footer) actionCountdown.textContent = footer;
    }
    function readyCount(n: number, total: number) {
      readyStatus.textContent = total ? `${n}/${total} ready` : '';
      gridReady.textContent = readyStatus.textContent;
      readyMeter.max = total || 1;
      readyMeter.value = n;
    }
    let retry: number;
    type Seat = { id: number; vehicle: number; driver: number; ready: boolean; chosen?: boolean; label?: string; host?: boolean; away?: boolean };
    function thumbnail(button: HTMLButtonElement) {
      const src = button.querySelector('canvas')!;
      const image = src.cloneNode() as HTMLCanvasElement;
      image.getContext('2d')!.drawImage(src, 0, 0);
      return image;
    }
    function row(p: Seat, mine: boolean) {
      const card = document.createElement('div');
      card.setAttribute('role', 'listitem');
      card.className = 'seat' + (mine ? ' mine' : '') + (p.away ? ' away' : p.ready ? ' ready' : '');
      const info = document.createElement('div');
      info.className = 'seat-info';
      const name = document.createElement('div');
      name.className = 'seat-name';
      const who = document.createElement('strong');
      who.textContent = p.away ? `P${p.id}` : p.label ?? `P${p.id}`;
      who.title = p.label ?? who.textContent;
      name.append(who);
      if (mine) name.append(Object.assign(document.createElement('span'), { className: 'seat-you', textContent: 'You' }));
      if (p.host) {
        const crown = document.createElement('span');
        crown.className = 'host-crown';
        crown.setAttribute('role', 'img');
        crown.setAttribute('aria-label', 'Room host');
        crown.title = 'Room host';
        name.append(crown);
      }
      const pill = document.createElement('span');
      pill.className = 'seat-status';
      pill.textContent = p.away ? 'Waiting for player' : p.ready ? 'Ready' : p.chosen ? 'Picked' : 'Choosing\u2026';
      info.append(name, pill);
      if (!p.away && p.chosen !== false) {
        const details = document.createElement('small');
        details.textContent = (vehicles[p.vehicle] ?? vehicles[0]) + ' / ' + drivers[p.driver];
        info.append(details);
      }
      const avatar = p.away ? document.createElement('span') : thumbnail(faces[p.driver]);
      avatar.className = 'seat-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      card.append(avatar, info);
      const ride = rides[vehicleIds.indexOf(p.vehicle)];
      if (!p.away && p.chosen !== false && ride) {
        const kart = thumbnail(ride);
        kart.className = 'seat-kart';
        kart.setAttribute('aria-hidden', 'true');
        card.append(kart);
      }
      return card;
    }
    let practiceSocket: WebSocket | undefined;
    function switchCourse(index: number) {
      const next = garageCourses[index];
      if (done || track === next.id) return;
      track = next.id;
      focusedCourse = index;
      updateCircuitPosition();
      for (const entry of courseCards) entry.card.setAttribute('aria-pressed', String(entry.id === track));
      el('circuit-context').textContent = el('grid-course').textContent = next.track.name;
      const url = new URL(location.href);
      url.searchParams.set('track', track);
      history.replaceState(history.state, '', url);

      // Practice rooms are per circuit. Ignore events queued by the previous room.
      clearTimeout(retry);
      practiceSocket?.close();
      ready = false;
      go.classList.remove('confirmed');
      label(go, 'Ready');
      solo.hidden = true;
      list.replaceChildren();
      lockColours([]);
      readyCount(0, 0);
      showClock('Practice garage', '', 'Joining circuit\u2026');
      connect();
    }
    function connect() {
      go.disabled = true;
      const endpoint = socketUrl('garage-live');
      endpoint.searchParams.set('track', track);
      const ws = new WebSocket(endpoint);
      practiceSocket = ws;
      const send = () => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ vehicle, driver, ready }));
      };
      notify = () => { ready = false; send(); };
      // The first roster precedes the server processing the saved selection.
      let initialRoster = true;
      ws.onopen = send;
      label(solo, '\u25b6 Race solo now');
      solo.onclick = () => {
        done = true;
        ws.close();
        resolve();
      };
      ws.onmessage = event => {
        if (done || ws !== practiceSocket) return;
        const state: { self: number; roster: Seat[]; seconds: number; start: boolean } = JSON.parse(event.data);
        const me = state.roster.find(p => p.id === state.self)!;
        if (state.start) {
          vehicle = vehicles[me.vehicle] ? me.vehicle : 0;
          driver = me.driver;
          done = true;
          resolve();
          return;
        }
        lockColours(state.roster.filter(p => p !== me).map(p => p.driver));
        if ((!initialRoster || faces[driver].disabled) && driver !== me.driver) {
          driver = me.driver;
          select();
        }
        initialRoster = false;
        ready = me.ready;
        solo.hidden = !ready || state.seconds > 0;
        const total = state.roster.filter(p => p.ready).length;
        if (state.seconds) showClock('Starting in', String(state.seconds), '', 'ready');
        else showClock('Practice garage', '', 'The race starts when everyone is ready');
        readyCount(total, state.roster.length);
        list.replaceChildren(...[me, ...state.roster.filter(p => p !== me)].map(p => row(p, p === me)));
        go.disabled = false;
        go.classList.toggle('confirmed', ready);
        label(go, ready ? 'Cancel ready' : '\u2713 Ready');
        go.onclick = () => { ready = !ready; send(); };
      };
      ws.onclose = event => {
        if (done || ws !== practiceSocket) return;
        lockColours([]);
        ready = false;
        solo.hidden = true;
        list.replaceChildren();
        showClock(event.code === 4001 ? 'Grid full' : 'Garage offline', '', 'Reconnecting\u2026');
        go.disabled = false;
        go.classList.remove('confirmed');
        label(go, 'Race solo');
        readyCount(0, 0);
        go.onclick = () => { done = true; clearTimeout(retry); resolve(); };
        retry = window.setTimeout(connect, 3000);
      };
    }
    /** The party garage on the game server. */
    function party(lobby: Lobby) {
      let view: LobbyView | undefined;
      const clock = window.setInterval(show, 250);
      notify = () => lobby.pick(picked ? vehicle : undefined, driver);
      go.onclick = () => {
        const me = view?.seats.find(p => p.you);
        if (me?.chosen) lobby.ready(!me.ready);
      };
      solo.onclick = () => lobby.force();
      function show() {
        if (!view || done) return;
        const me = view.seats.find(p => p.you)!;
        const left = (ms: number | null) => ms === null ? null : Math.max(0, ms - (performance.now() - view!.at));
        const auto = left(view.autoIn), cancel = left(view.cancelIn);
        const readyStart = left(view.startsIn);
        const starts = auto !== null && readyStart !== null && auto < readyStart ? null : readyStart;
        if (starts !== null) showClock('Starting in', String(Math.ceil(starts / 1000)), 'Get ready to race', 'ready');
        else if (auto !== null) showClock('Auto start in', String(Math.ceil(auto / 1000)), 'Vote for a circuit and pick a vehicle', 'auto');
        else showClock('Waiting for players', `${view.seats.filter(p => p.present).length}/${view.seats.length}`,
          cancel !== null && cancel < 60_000 ? 'Room closes in ' + Math.ceil(cancel / 1000) + ' s' : 'Selection timer starts when everyone joins');
        solo.hidden = !view.youHost || view.forceable === null || readyStart !== null;
        solo.disabled = view.forceable !== true;
        label(solo, 'Start now');
        go.disabled = !me.chosen;
        go.classList.toggle('confirmed', me.ready);
        label(go, me.ready ? 'Cancel ready' : '\u2713 Ready');
      }
      lobby.watch(next => {
        if (done) return;
        const me = next.seats.find(p => p.you)!;
        const taken = next.seats.filter(p => !p.you && p.driverChosen).map(p => p.driver);
        lockColours(taken);
        if (!next.started && ((!view && me.chosen) || taken.includes(driver) || (!view && driver !== me.driver))) {
          vehicle = me.vehicle;
          driver = me.driver;
          picked = me.chosen;
          select();
        }
        view = next;
        if (next.started) {
          // The server's pick for you: yours, or a random one if you did not choose.
          vehicle = vehicles[me.vehicle] ? me.vehicle : 0;
          driver = drivers[me.driver] ? me.driver : 0;
          done = true;
          clearInterval(clock);
          resolve();
          return;
        }
        if (me.vote) {
          focusedCourse = courseCards.findIndex(entry => entry.id === me.vote);
          updateCircuitPosition();
        }
        for (const entry of courseCards) {
          const { card, voters, id } = entry;
          card.setAttribute('aria-pressed', String(me.vote === id));
          const roster = next.seats.filter(p => p.present && p.vote === id);
          const key = JSON.stringify(roster.map(p => [p.name, p.driver, p.you]));
          if (entry.shownVotes === key) continue;
          entry.shownVotes = key;
          const names = roster.map(p => `${p.name} · ${drivers[p.driver]}`);
          card.setAttribute('aria-description', roster.length ? `${roster.length} voted: ${names.join(', ')}` : 'No votes');
          voters.replaceChildren(...roster.map((p, i) => {
            const source = faces[p.driver].querySelector('canvas')!;
            const head = document.createElement('canvas');
            head.width = head.height = 64;
            head.getContext('2d')!.drawImage(source, 40, 0, 128, 128, 0, 0, 64, 64);
            head.className = p.you ? 'circuit-voter yours' : 'circuit-voter';
            head.title = names[i];
            head.setAttribute('aria-hidden', 'true');
            return head;
          }));
        }
        readyCount(next.seats.filter(p => p.present && p.ready).length, next.seats.length);
        el('grid-role').hidden = !next.youHost;
        list.replaceChildren(...[me, ...next.seats.filter(p => p !== me)].map(p => row({
          id: next.seats.indexOf(p) + 1, vehicle: p.vehicle, driver: p.driver, ready: p.ready,
          label: p.name, host: p.host, away: !p.present, chosen: p.chosen,
        }, p.you)));
        show();
      });
    }
    if (lobby) party(lobby);
    else {
      courseCards.forEach(({ card }, i) => { card.onclick = () => switchCourse(i); });
      connect();
    }
  });
  observer.disconnect();
  removeEventListener('resize', resizeGarage);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  if (picked) try { localStorage.setItem('kart.garage', JSON.stringify({ vehicle, driver })); } catch {}
  document.body.prepend(canvas);
  screen.before(sound);
  screen.remove();
  document.getElementById('loading')!.hidden = false;
  reflection.dispose();
  reflection.geometry.dispose();
  for (const obj of [platform, base, markers, seams, shadow, ...rings, ...glows]) { obj.geometry.dispose(); obj.material.dispose(); }
  renderer.setClearColor(0, 1);
  return { vehicle, driver, track };
}
