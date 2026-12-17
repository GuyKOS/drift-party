// The race page. Two ways to play:
//  - practice (no ?session): you against the bots, entirely in the page, with the garage and the Grand Prix;
//  - NAKA Lite (?session=...#token=...): the game server runs the race for everyone in the session (shared/race.ts);
//    the page sends your input, predicts your kart with the same physics and shows what the server sends.
import { cupTable, type Round } from '../../shared/cup';
import { harbor } from './harbor';
import * as THREE from 'three';
import { embedded, toPlatform } from '../../docs/game-kit/naka-platform.client';
import { finishRemaining, botInput, collideKarts, gridKart, KART, lapOf, rescue, standings, stepKart, type Input, type Kart } from '../../shared/kart';
import { advance, COUNTDOWN as START_AT, LANES, unpackInput, unpackKart } from '../../shared/race';
import { heightAt, SNOW, snowUnderpasses, CIRCUIT, tunnels, underpasses } from '../../shared/track';
import { connectRace, onlineSession, type Net, type RaceState } from './net';
import { createEndFlow, wirePlatformResult } from '../end-flow';
import { garage, makeRacer, drivers } from './garage';
import { loadKart, type KartModel } from './kart-model';
import { raceFeatures } from './race-features';
import { nitroTrails } from './nitro-trails';
import { drivingEffects } from './driving-effects';
import { buildTownWorld } from './town-world';
import { createAudio } from './audio';

const params = new URLSearchParams(location.search);
const courses = [CIRCUIT,SNOW].map(track=>({
  id:track===SNOW?'snow':'circuit',name:track.name,track,build:buildTownWorld
}));
const loading = document.getElementById('loading')!;
// ---- sound: starts on the first tap or key (browsers need one), M or the speaker button mutes ----
const audio = createAudio();
const soundButton = document.getElementById('sound') as HTMLButtonElement;
const showMute = () => { soundButton.classList.toggle('off', audio.muted); soundButton.innerHTML = audio.muted ? '&#128263;' : '&#128266;'; };
showMute();
soundButton.onclick = () => { audio.unlock(); audio.toggleMute(); showMute(); soundButton.blur(); };
for (const type of ['pointerdown', 'keydown'] as const) addEventListener(type, () => audio.unlock(), { capture: true });
addEventListener('keydown', e => { if (e.code === 'KeyM' && !e.repeat && !(e.target instanceof HTMLInputElement)) { audio.toggleMute(); showMute(); } });
audio.music('garage');
const online = !!onlineSession;
// Deployed, the game is played only through NAKA Lite: opened directly (no session), there is no practice race,
// no Race again and no garage to go back to, only a note. On this computer or the local network it still practises.
const devHost = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]$)|\.local$/.test(location.hostname) || location.hostname === '';
if (!online && !devHost) {
  const note = document.createElement('p');
  note.textContent = 'Drift Party is played on NAKA Lite. Open it from your NAKA Lite party.';
  loading.replaceChildren(note);
  await new Promise(() => {});
}
let net: Net | undefined;
if (online) {
  // The first screen is up: the platform can take its loading cover away and show ours.
  document.body.classList.add('online');
  loading.textContent = 'Joining the race…';
  toPlatform({ type: 'ready' });
  net = await connectRace(onlineSession!, savedLook(), (text, final) => {
    loading.hidden = false;
    // Above the garage and the race. A final problem (match cancelled, seat taken...) has only a way back to the lobby.
    loading.style.zIndex = '100';
    const message = document.createElement('p');
    message.textContent = text;
    if (!final) { loading.replaceChildren(message); return; }
    const back = document.createElement('button');
    back.textContent = 'Back to lobby';
    back.className = 'status-back';
    back.onclick = () => createEndFlow(true, toPlatform).back();
    loading.replaceChildren(message, back);
  });
}
function savedLook() {
  try {
    const saved = JSON.parse(localStorage.getItem('kart.garage') || 'null');
    return { vehicle: Number(saved?.vehicle) || 0, driver: drivers[saved?.driver] ? Number(saved.driver) : 0 };
  } catch { return { vehicle: 0, driver: 0 }; }
}
const course = courses.find(c=>c.id===(net ? net.course : params.get('track'))) ?? courses[0];
const {track}=course;
const winter=track===SNOW;
const localRace = !online && !params.has('overview') && !params.has('t');
const previewCup = localRace && params.get('preview') === 'cup';
let finishHold = 0;
document.title = 'Drift Party | ' + course.name;
const circuit = !!track.slotRoad;
document.body.classList.toggle('circuit', circuit);
type Seat = { name: string; colour: number; vehicle?: number; driver?: number; human?: boolean };
const DRIVERS: Seat[] = [
  { name: 'You', colour: 0xe2433b },
  { name: 'Pip', colour: 0xf2b134 },
  { name: 'Nova', colour: 0x8e5cf0 },
  { name: 'Bolt', colour: 0x2fb3e0 },
  { name: 'Mochi', colour: 0xf28cc0 },
  { name: 'Rex', colour: 0x4cbf5a },
  { name: 'Luna', colour: 0xd9dde6 },
  { name: 'Taro', colour: 0xf07a2f },
];
if (circuit && !net) DRIVERS.push(
  { name: 'Ash', colour: 0x5268f1 }, { name: 'Mint', colour: 0x32dbad },
  { name: 'Sunny', colour: 0xffe23a }, { name: 'Rio', colour: 0xeb5273 },
);
const YOU = net ? net.seat : 0;
let watched = YOU;
const STEP = 1 / 60;
const COUNTDOWN = START_AT;

// ---- renderer, world, karts ----
const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
await loadKart();
// Online: the track loads while the party is in the garage, so the race can start the moment they are ready.
const worldLoading = net ? course.build(track) : undefined;
const raceStarting = net ? waitForStart(net) : undefined;
// The second race of a match on the platform: no garage (the pick stays), straight to the grid.
const laterLeg = !!net && net.leg > 0;
// Back into a race that is already under way (a reload, or opened again from the lobby): no garage, the kart stays.
const rejoined = !!net && net.started;
if (laterLeg || rejoined) audio.music(null);
const selection = await garage(renderer, course.name, course.id, previewCup || (!localRace && !net) || params.has('continue') || laterLeg || rejoined, laterLeg || rejoined ? undefined : net?.lobby);
loading.textContent = 'Loading track...';
audio.music(null);
const world = await (worldLoading ?? course.build(track));
if (laterLeg) {
  loading.hidden = false;
  loading.textContent = 'Race ' + (net!.leg + 1) + ' of ' + net!.legs + ' · ' + course.name + ' · waiting for the other racers…';
}
// Online: the field the server made (people first, then bots), as the race starts.
const firstState = await raceStarting;
if (net) DRIVERS.splice(0, DRIVERS.length, ...net.drivers.map(d => ({ ...d, name: d.name + (d.human ? '' : ' (bot)') })));
document.getElementById('field')!.textContent = '/' + DRIVERS.length;
function waitForStart(net: Net) {
  return new Promise<RaceState>(resolve => {
    net.listen(state => { if (state.phase !== 'waiting') resolve(state); }, () => {});
  });
}
const { scene } = world;
const updateWorld = winter ? await (await import('./snowbell')).snowbell(scene) : harbor(scene);
const updateFeatures = winter ? null : await raceFeatures(scene, track);
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 900);
const resize = () => {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  // Portrait phones: a wider view so the road ahead fits.
  camera.fov = camera.aspect < 1 ? 78 : 62;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();

let karts: Kart[] = [];
const models: KartModel[] = DRIVERS.map((d, i) => {
  const model = net
    ? makeRacer(d.vehicle ?? 0, d.driver ?? 0, i === YOU ? undefined : d.colour)
    : i === YOU ? makeRacer(selection.vehicle, selection.driver) : makeRacer(0, (selection.driver + i) % drivers.length, d.colour);
  // Yaw first, then pitch with the slope of the road.
  model.group.rotation.order = 'YXZ';
  scene.add(model.group);
  return model;
});
// Your grid slot: near the back, so there is a field to overtake.
const GRID_ORDER = circuit ? [11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [5, 0, 1, 2, 3, 4, 6, 7];
let time = 0, raceStart = 0, phase: 'countdown' | 'racing' | 'done' = 'countdown';
const lapTimes: number[] = [];
let lastLap = 1, lapStart = 0;

// Keep rendering between two physics ticks, even on high refresh rate displays.
let previous: Kart[], visual: Kart[];
function resetPoses() {
  previous = karts.map(k => ({ ...k }));
  visual = karts.map(k => ({ ...k }));
}
function interpolatePoses(alpha: number) {
  const lerp = THREE.MathUtils.lerp;
  karts.forEach((k, i) => {
    const a = previous[i], v = Object.assign(visual[i], k);
    v.x = lerp(a.x, k.x, alpha);
    v.y = lerp(a.y, k.y, alpha);
    v.vy = lerp(a.vy, k.vy, alpha);
    v.z = lerp(a.z, k.z, alpha);
    const turn = k.heading - a.heading;
    v.heading = a.heading + alpha * Math.atan2(Math.sin(turn), Math.cos(turn));
    const ds = k.s - a.s;
    v.s = a.s + alpha * (ds - Math.round(ds / track.length) * track.length);
    v.slip = lerp(a.slip, k.slip, alpha);
    v.speed = lerp(a.speed, k.speed, alpha);
    v.steer = lerp(a.steer, k.steer, alpha);
  });
}

function newRace() {
  karts = firstState
    ? firstState.karts.map(values => unpackKart(values, gridKart(track, 0)))
    : DRIVERS.map((_, i) => gridKart(track, GRID_ORDER[i], i === YOU ? 1 : 0.86 + (i % 4) * 0.035));
  watched = YOU;
  $('spectate').hidden = true;
  resetPoses();
  boostTap = false;
  effects.clear();
  time = 0;
  raceStart = COUNTDOWN;
  phase = 'countdown';
  lapTimes.length = 0;
  lastLap = 1;
  lapStart = 0;
  results.hidden = true;
  finishHold = 0;

  $('finish-status').hidden = true;
  $('finish-place').hidden = true;
  $('hud').classList.remove('autopilot');
  orderRows.forEach(row => row.remove());
  orderRows.length = 0;
}

// ---- input: keyboard and touch ----
const keys = new Set<string>();
let boostTap = false, resetTap = false;
const turbo = document.getElementById('turbo') as HTMLButtonElement;
turbo.onclick = () => { boostTap = true; turbo.blur(); };
addEventListener('keydown', e => {
  if (menu.open || phase === 'done') return;
  if ((e.code === 'Escape' || e.code === 'KeyP') && !online) {
    e.preventDefault();
    if (!e.repeat) openMenu();
    return;
  }
  if (canWatch() && ['ArrowLeft', 'ArrowRight', 'Home'].includes(e.code)) {
    e.preventDefault();
    if (!e.repeat) {
      if (e.code === 'Home') watch(YOU);
      else cycleCamera(e.code === 'ArrowLeft' ? -1 : 1);
    }
    return;
  }
  if (e.code === 'KeyE' && !e.repeat && !turbo.disabled) boostTap = true;
  keys.add(e.code);
  if (e.code === 'KeyR' && phase === 'racing' && karts[YOU].finished === null) {
    if (online) resetTap = true;
    else backOnTrack(karts[YOU]);
  }
  if (e.code === 'KeyC') cameraMode = (cameraMode + 1) % 2;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const held = { left: false, right: false, brake: false, drift: false };
let touched = matchMedia('(pointer: coarse)').matches;
for (const [id, key] of [['t-left', 'left'], ['t-right', 'right'], ['t-brake', 'brake'], ['t-drift', 'drift']] as const) {
  const button = document.getElementById(id)!;
  button.addEventListener('pointerdown', e => { e.preventDefault(); held[key] = true; touched = true; button.setPointerCapture(e.pointerId); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => { held[key] = false; });
}
function myInput(): Input {
  const down = (...codes: string[]) => codes.some(c => keys.has(c));
  const brake = down('KeyS', 'ArrowDown') || held.brake;
  // Touch: the kart accelerates by itself; the brake button slows it (and reverses).
  const throttle = brake ? -1 : down('KeyW', 'ArrowUp') || touched ? 1 : 0;
  const steer = (down('KeyD', 'ArrowRight') || held.right ? 1 : 0) - (down('KeyA', 'ArrowLeft') || held.left ? 1 : 0);
  const drift = down('Space', 'ShiftLeft', 'ShiftRight') || held.drift;
  return { throttle, steer, drift, boost: boostTap, reset: resetTap };
}
/** Back on the centre line, facing the right way, stopped. */
function backOnTrack(k: Kart) {
  rescue(k, track);
  Object.assign(previous[YOU], k);
}

// ---- HUD ----
const $ = (id: string) => document.getElementById(id)!;
const results = $('results');
const orderList = $('order');
const orderRows: HTMLLIElement[] = [];
const minimap = $('minimap') as HTMLCanvasElement;
const mini = minimap.getContext('2d')!;
const xs = track.samples.map(p => p.x), zs = track.samples.map(p => p.z);
const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
const mapScale = Math.min((minimap.width - 20) / (box.maxX - box.minX), (minimap.height - 20) / (box.maxZ - box.minZ));
// Seen from the camera's start: south is down, so north (−z) is up on the map.
const toMap = (x: number, z: number) => [minimap.width / 2 + (x - (box.minX + box.maxX) / 2) * mapScale, minimap.height / 2 + (z - (box.minZ + box.maxZ) / 2) * mapScale] as const;
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const clock = (t: number) => {
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + s.toFixed(3).padStart(6, '0');
};

function canWatch() {
  return phase === 'racing' && karts[YOU].finished !== null && !overview;
}

function watch(index: number) {
  if (!canWatch() || (index !== YOU && karts[index].finished !== null)) return;
  watched = index;
  placeCamera(0, true);
}

function cycleCamera(direction: number) {
  const active = standings(karts).filter(i => karts[i].finished === null);
  if (!active.length) return;
  const current = active.indexOf(watched);
  const start = current < 0 && direction < 0 ? 0 : current;
  watch(active[(start + direction + active.length) % active.length]);
}

$('watch-prev').onclick = () => cycleCamera(-1);
$('watch-next').onclick = $('watch-forward').onclick = () => cycleCamera(1);
$('watch-self').onclick = () => watch(YOU);

function drawMinimap() {
  mini.clearRect(0, 0, minimap.width, minimap.height);
  mini.lineJoin = 'round';
  for (const [width, colour] of [[14, '#10152ac9'], [12, '#c8cddd'], [9, '#606b83']] as const) {
    mini.lineWidth = width;
    mini.strokeStyle = colour;
    mini.beginPath();
    track.samples.forEach((p, i) => (i ? mini.lineTo : mini.moveTo).call(mini, ...toMap(p.x, p.z)));
    mini.closePath();
    mini.stroke();
  }
  for(const ramp of track.jumps ?? []){
    const p=track.samples[ramp.from+ ramp.up];
    const [x,y]=toMap(p.x,p.z);
    mini.save();mini.translate(x,y);mini.rotate(Math.atan2(p.tz,p.tx));
    mini.fillStyle='#27faff';mini.strokeStyle='#073956';mini.lineWidth=1.5;
    mini.beginPath();mini.moveTo(6,0);mini.lineTo(-4,-5);mini.lineTo(-2,0);mini.lineTo(-4,5);
    mini.closePath();mini.stroke();mini.fill();mini.restore();
  }
  const [sx, sy] = toMap(track.samples[0].x, track.samples[0].z);
  mini.fillStyle = '#ff5438';
  mini.fillRect(sx - 2, sy - 8, 4, 16);
  // Draw the camera target halo separately, preserving the player's marker.
  for (const i of [...karts.keys()].reverse()) {
    if (i === YOU || ghost[i]) continue;
    const [x, y] = toMap(karts[i].x, karts[i].z);
    mini.fillStyle = hex(DRIVERS[i].colour);
    mini.strokeStyle = '#f1f4ff';
    mini.lineWidth = 1;
    mini.beginPath();
    mini.arc(x, y, 4, 0, Math.PI * 2);
    mini.fill();
    mini.stroke();
  }
  mini.save();
  mini.translate(...toMap(visual[YOU].x, visual[YOU].z));
  mini.rotate(-visual[YOU].heading);
  mini.beginPath();
  mini.moveTo(0, 9); mini.lineTo(-6, -6); mini.lineTo(6, -6); mini.closePath();
  mini.fillStyle = '#ffcf49'; mini.strokeStyle = '#161729'; mini.lineWidth = 2;
  mini.fill(); mini.stroke(); mini.restore();
  if (watched !== YOU) {
    const [x, y] = toMap(karts[watched].x, karts[watched].z);
    mini.beginPath();
    mini.arc(x, y, 8, 0, Math.PI * 2);
    mini.strokeStyle = '#78f6ff';
    mini.lineWidth = 2.5;
    mini.stroke();
  }
}

// One depth-tested marker per place, reassigned from the live leaderboard.
const podium = ['#ffcd36','#daf2ff','#ff9961','#68e3ff'].map((color,i)=>{
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=192;
  const ctx=canvas.getContext('2d')!;
  ctx.lineJoin='round';
  ctx.fillStyle=color;
  ctx.strokeStyle='#121735';
  ctx.lineWidth=13;
  ctx.beginPath();
  ctx.moveTo(72,149);ctx.lineTo(120,149);ctx.lineTo(96,176);ctx.closePath();
  ctx.stroke();ctx.fill();
  ctx.font='italic 1000 144px Arial, sans-serif';
  ctx.textAlign='center';
  ctx.lineWidth=20;
  ctx.strokeText(String(i+1),92,129);
  ctx.fillText(String(i+1),92,129);
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map,transparent:true,depthWrite:false,toneMapped:false}));
  sprite.center.set(.5,0);
  scene.add(sprite);
  return sprite;
});
const markerView=new THREE.Vector3();
function updateRanks(order:number[]){
  camera.updateMatrixWorld();
  const focal=innerHeight*camera.projectionMatrix.elements[5]*.5;
  const labels:{x:number,y:number,size:number}[]=[];
  // The top four get a number; a smaller field (only people race) has fewer, and the spare numbers hide.
  const shown=Math.min(podium.length,order.length);
  for(let i=shown;i<podium.length;i++)podium[i].visible=false;
  const byDistance=Array.from({length:shown},(_,i)=>i).sort((a,b)=>
    camera.position.distanceToSquared(models[order[a]].group.position)-
    camera.position.distanceToSquared(models[order[b]].group.position));
  for(const index of byDistance){
    const marker=podium[index];
    const kart=models[order[index]].group;
    marker.position.copy(kart.position);
    marker.position.y+=2.06;
    const depth=-markerView.copy(marker.position).applyMatrix4(camera.matrixWorldInverse).z;
    marker.visible=!overview && depth>0 && depth<90;
    if(!marker.visible)continue;
    marker.material.opacity=1-THREE.MathUtils.smoothstep(depth,60,90);
    const pixels=THREE.MathUtils.clamp(860/depth,34,Math.min(66,innerHeight*.11));
    marker.scale.setScalar(pixels*depth/focal);
    // Keep nearer numbers low, lift distant ones when cars line up.
    const x=markerView.x*focal/depth;
    const base=markerView.y*focal/depth;
    let y=base;
    for(const other of labels){
      if(Math.abs(other.x-x)<.34*(other.size+pixels) && y<other.y+other.size && y+pixels>other.y)
        y=other.y+other.size;
    }
    marker.position.addScaledVector(camera.up.clone().applyQuaternion(camera.quaternion),(y-base)*depth/focal);
    labels.push({x,y,size:pixels});
    labels.sort((a,b)=>a.y-b.y);
  }
}

// Draw the dial once. Only the needle moves during a race.
const dial = $('dial');
const angleAt = (fraction: number) => -130 + fraction * 260;
function dialPoint(angle: number, radius: number) {
  const rad = angle * Math.PI / 180;
  return [Math.sin(rad) * radius, -Math.cos(rad) * radius];
}
const ticks = Array.from({ length: 46 }, (_, i) => {
  const angle = angleAt(i / 45);
  const [x, y] = dialPoint(angle, 33);
  const ink = i >= 28 ? '#ff8978' : '#b0ffdf';
  return `<path stroke="${ink}" stroke-width="${i % 5 ? .65 : 1.4}" transform="rotate(${angle})" d="M0 -45V-${i % 5 ? 42 : 39}"/>
    ${i % 5 ? '' : '<text x="' + x + '" y="' + y + '" fill="' + ink + '">' + i / 5 + '</text>'}`;
});
dial.innerHTML = `<path d="M -35.24 29.57 A46 46 0 1 1 35.24 29.57" pathLength="100" stroke="#ff7765" class="rim"/>
  <path d="M -35.24 29.57 A46 46 0 1 1 35.24 29.57" pathLength="100" stroke="#86ffcf" stroke-dasharray="62 100" class="rim"/>
  ${ticks.join('')}<path id="needle" d="M-1.4 -21 L0 -46 L1.4 -21Z" fill="#ff7c54"/>`;
const needle = $('needle');
const playerLabel = 'You (' + (drivers[DRIVERS[YOU].driver ?? selection.driver] ?? drivers[0]) + ')';

function updateHud() {
  const me = karts[YOU];
  const order = standings(karts);
  updateRanks(order);
  const place = order.indexOf(YOU) + 1;
  $('place').textContent = String(place);
  const banner = $('finish-place');
  const showPlace = watched === YOU && me.finished !== null && time - me.finished < 2.5 && (phase === 'racing' || finishHold > 0);
  if (showPlace && banner.hidden) {
    $('finish-number').textContent = '#' + place;
    $('finish-clock').textContent = clock(me.finished! - raceStart);
  }
  banner.hidden = !showPlace;
  $('lap').textContent = String(lapOf(me, track));
  const raceTime = Math.max(0, (me.finished ?? time) - raceStart);
  $('time').textContent = clock(raceTime);
  $('best').textContent = (lapTimes.length ? clock(Math.min(...lapTimes)) : '—');
  const viewing = watched !== YOU;
  $('spectate').hidden = !canWatch();
  $('watch-self').hidden = !viewing;
  const nameTag = $('watch-name');
  nameTag.hidden = !viewing || !canWatch();
  if (viewing && nameTag.textContent !== DRIVERS[watched].name) {
    nameTag.textContent = DRIVERS[watched].name;
    nameTag.style.setProperty('--driver', hex(DRIVERS[watched].colour));
  }
  if (canWatch()) {
    $('watch-next').textContent = viewing
      ? '#' + (order.indexOf(watched) + 1) + ' ' + DRIVERS[watched].name + ' / Lap ' + lapOf(karts[watched], track)
      : 'Watch racers';
  }
  const kmh = Math.round(Math.abs(karts[watched].speed) * 3.6);
  $('help').hidden = time > raceStart + 3;
  const stored = me.charge / KART.fullCharge;
  const active = me.boost > 0;
  const available = stored >= 1 && !active && me.speed >= 0 && me.finished === null && phase === 'racing';
  if (turbo.disabled === available) {
    turbo.disabled = !available;
    $('boost-ready').hidden = !available;
  }
  turbo.classList.toggle('active', active);
  $('charge').style.transform = 'scaleX(' + (active && !stored ? me.boost / KART.turboTime : stored) + ')';
  $('turbo-label').textContent = available ? 'DRIFT 100% · NITRO BOOST READY!' : active ? 'NITRO BOOST · ' + me.boost.toFixed(1) + 's' : 'DRIFT ' + Math.floor(stored * 100) + '%';
  $('boost-key').textContent = active ? me.boost.toFixed(1) + 's' : touched ? 'TAP' : available ? 'PRESS E' : 'E';
  $('speed').textContent = String(kmh);
  needle.setAttribute('transform', 'rotate(' + angleAt(Math.min(1, kmh / 180)) + ')');
  // Running order.
  if (!orderRows.length) {
    for (let i = 0; i < karts.length; i++) {
      const li = document.createElement('li');
      li.innerHTML = '<b></b><i></i><span></span>';
      orderList.append(li);
      orderRows.push(li);
    }
  }
  order.forEach((i, place) => {
    const li = orderRows[place];
    li.hidden = !canWatch() && place >= 5;
    li.className = i === YOU ? 'me' : watched === i ? 'watching' : '';
    const selectable = canWatch() && (i === YOU || karts[i].finished === null);
    li.classList.toggle('selectable', selectable);
    li.onclick = selectable ? () => watch(i) : null;
    li.querySelector('b')!.textContent = String(place + 1);
    (li.querySelector('i') as HTMLElement).style.background = hex(DRIVERS[i].colour);
    li.querySelector('span')!.textContent = i === YOU ? playerLabel : DRIVERS[i].name;
  });
  // Wrong way: facing more than ~110° away from the track direction while moving.
  const p = track.samples[me.index];
  const facing = Math.sin(me.heading) * p.tx + Math.cos(me.heading) * p.tz;
  const remaining = finishRemaining(karts, time);
  const status = $('finish-status');
  status.hidden = phase !== 'racing' || !Number.isFinite(remaining) || remaining === 0;
  $('hud').classList.toggle('autopilot', me.finished !== null);
  if (!status.hidden) {
    const finished = karts.filter(k => k.finished !== null).length;
    // Over the line: your place, big; the rest of the field still racing is the small line under it.
    $('status-place').textContent = me.finished !== null ? place + (['ST', 'ND', 'RD'][place - 1] ?? 'TH') : '';
    $('status-info').textContent = (me.finished !== null ? 'AUTO DRIVE' : 'FINAL COUNTDOWN') +
      '  ·  ' + finished + '/' + karts.length + ' finished  ·  ' + Math.ceil(remaining) + 's';
  }
  $('wrong').hidden = !(phase === 'racing' && me.finished === null && facing < -0.35 && Math.abs(me.speed) > 3);
  drawMinimap();
}

function showCup(order:number[]) {
  if(!localRace)return;
  const key='kart.cup.v1';
  const other=courses.find(c=>c!==course)!;
  const round:Round={id:course.id,order,times:karts.map(k=>k.finished===null?null:Math.round((k.finished-raceStart)*1000))};
  let first:Round|undefined;
  if(previewCup){
    const grid=[0,2,1,4,3,6,5,7,9,8,10,11];
    first={id:other.id,order:grid,times:grid.map((_,i)=>247000+grid.indexOf(i)*1540)};
  } else try {
    const saved=JSON.parse(sessionStorage.getItem(key)??'null');
    if(saved?.id===other.id && Array.isArray(saved.order) && Array.isArray(saved.times)
      && saved.order.length===order.length && saved.times.length===order.length
      && order.every(i=>saved.order.includes(i) && (saved.times[i]===null || Number.isFinite(saved.times[i]))))first=saved;
    if(first)sessionStorage.removeItem(key);
    else sessionStorage.setItem(key,JSON.stringify(round));
  } catch { $('record').textContent+=' / Cup storage unavailable';return; }
  $('cup').hidden=false;
  $('cup-you').textContent='';
  $('cup-table').replaceChildren();
  $('cup-label').textContent=first?'GRAND PRIX  /  FINAL':'GRAND PRIX  /  RACE 1 OF 2';
  if(previewCup)$('cup-label').textContent='PREVIEW / GRAND PRIX FINAL';
  $('cup-next').textContent=previewCup?'Back to garage':first?'New Grand Prix':'Next: '+other.name;
  $('cup-next').onclick=()=>{location.search=previewCup?'?track='+course.id:'?track='+other.id+'&continue';};
  results.classList.toggle('final',!!first);
  if(first)showFinal(first,round,other.name);
}
/** The two-race final: each driver's time on both courses and the place they add up to (lowest total time wins). */
function showFinal(first:Round,round:Round,firstName:string) {
  $('cup').hidden=false;
  results.classList.add('final');
  $('cup-you').textContent='';
  $('cup-table').replaceChildren();
  const table=cupTable(first,round);
  const place=table.findIndex(r=>r.id===YOU)+1;
  const nth=(n:number)=>n+(['st','nd','rd'][n-1]??'th');
  $('cup-you').textContent=place===1?'You win the Grand Prix!':'You placed '+nth(place);
  $('cup-sub').textContent=firstName+'  •  '+course.name;
  const time=(ms:number|null)=>ms===null?'DNF':clock(ms/1000);
  const cells=(row:HTMLElement,texts:string[])=>texts.forEach(text=>{
    const cell=document.createElement('span');
    cell.textContent=text;
    row.append(cell);
  });
  const head=document.createElement('div');
  cells(head,['Pos','Driver',firstName,course.name]);
  $('cup-table').append(head);
  table.forEach(({id,a,b},i)=>{
    const row=document.createElement('div');
    if(id===YOU)row.className='me';
    // Names are text only, never HTML.
    cells(row,[nth(i+1),DRIVERS[id].name,time(a),time(b)]);
    // A medal for the top three, a crown for the winner.
    if(i<3)row.firstElementChild!.className='medal m'+(i+1);
    if(i===0)row.children[1].classList.add('winner');
    $('cup-table').append(row);
  });
}
function showResults() {
  audio.music('results');
  const order = standings(karts);
  const place = order.indexOf(YOU) + 1;
  $('result-title').textContent = karts[YOU].finished === null ? 'Time up!' : place === 1 ? '#1 You win!' : 'You finished ' + place + (['st', 'nd', 'rd'][place - 1] ?? 'th');
  $('result-list').replaceChildren(...order.map((i, n) => {
    const li = document.createElement('li');
    li.className = i === YOU ? 'me' : '';
    const t = karts[i].finished;
    // Names come from the platform: text only, never HTML.
    const name = document.createElement('span'), when = document.createElement('span');
    name.textContent = n + 1 + '. ' + DRIVERS[i].name;
    when.textContent = t === null ? 'DNF' : clock(t - raceStart);
    li.append(name, when);
    return li;
  }));
  const finish = karts[YOU].finished;
  const elapsed = finish === null ? Infinity : finish - raceStart;
  const previous = bestRace(course.id);
  const ranked = !warp && !overview && !previewCup && !online;
  $('record').textContent = finish === null ? 'Did not finish' : online ? 'Race time · ' + clock(elapsed) : ranked ? 'Personal best · ' + clock(Math.min(previous, elapsed)) : 'Practice run';
  if (ranked && elapsed < previous) {
    try {
      localStorage.setItem('kart.best.harbor.' + course.id, String(elapsed));
      $('record').textContent = 'New personal best · ' + clock(elapsed);
    } catch { $('record').textContent = 'Race time · ' + clock(elapsed); }
  }
  $('pause').hidden = true;
  results.classList.remove('final');
  showCup(order);
  if (net && betweenRaces()) {
    // Between the races: this race's order, and the next race on its way. No button: the match is not over.
    $('again').hidden = true;
    $('result-title').textContent = 'Race ' + (net.leg + 1) + ' of ' + net.legs + ' · ' + $('result-title').textContent;
    showNext();
  } else if (net && net.past.length) {
    const first = net.past[0];
    showFinal(first, thisRound(), courses.find(c => c.id === first.id)!.name);
    $('cup-label').textContent = 'DRIFT PARTY  /  FINAL RESULT';
  }
  if (net) $('again').focus({ preventScroll: true });
  results.hidden = false;
  results.scrollTop = 0;
}
/** This race as the match keeps it (see shared/race.ts legOf). */
function thisRound(): Round {
  return { id: course.id, order: standings(karts), times: karts.map(k => (k.finished === null ? null : Math.round((k.finished - raceStart) * 1000))) };
}
/** The platform's match has another race after this one. */
function betweenRaces() { return !!net && net.leg + 1 < net.legs; }
/** The order over the whole match so far (both races on the last one). */
function matchOrder() {
  return net && net.past.length ? cupTable(net.past[0], thisRound()).map(r => r.id) : standings(karts);
}
let nextAt = 0, nextName = '';
function showNext() {
  const left = Math.max(0, Math.ceil((nextAt - performance.now()) / 1000));
  $('record').textContent = nextAt ? 'Next race: ' + nextName + (left ? ' in ' + left + ' s' : ' — loading…') : 'Next race coming up…';
}
function bestRace(id: string) {
  try {
    const value = Number(localStorage.getItem('kart.best.harbor.' + id));
    if (Number.isFinite(value) && value > 0) return value;
  } catch { /* Storage may be disabled inside an iframe. */ }
  return Infinity;
}

const menu = $('menu') as HTMLDialogElement;
function openMenu() {
  if (menu.open) return;
  audio.pause(true);
  keys.clear();
  boostTap = false;
  held.left = held.right = held.brake = held.drift = false;
  $('menu-title').textContent = phase === 'done' ? 'Race menu' : 'Race paused';
  $('resume').textContent = phase === 'done' ? 'Back to results' : 'Resume';
  $('courses').replaceChildren();
  for(const c of courses){
    const link = document.createElement('a');
    link.href = '?track='+c.id+(c===course?'&overview':'');
    if(c===course) link.target = '_blank';
    link.rel = 'noopener';
    const points = c.track.samples;
    const xs = points.map(p => p.x), zs = points.map(p => p.z);
    const x = Math.min(...xs), z = Math.min(...zs);
    const box = [x - 12, z - 12, Math.max(...xs) - x + 24, Math.max(...zs) - z + 24];
    const line = points.filter((_, i) => i % 4 === 0).map(p => p.x + ',' + p.z).join(' ');
    const best = bestRace(c.id);
    link.innerHTML = '<svg aria-hidden="true" viewBox="' + box.join(' ') + '"><polygon points="' + line + '"/></svg>' +
      '<span>' + c.name + '<small>' + Math.round(c.track.length) + ' m / lap &middot; Best ' +
      (best === Infinity ? '&mdash;' : clock(best)) + '</small></span>' + (c===course?'Map &nearr;':'Race &rarr;');
    $('courses').append(link);
  }
  menu.showModal();
  $('resume').focus();
}
function restart() {
  if (online) return;
  if (previewCup || warp || overview) { location.search = '?track=' + course.id; return; }
  menu.close();
  $('pause').hidden = false;
  newRace();
  placeCamera(0, true);
}
$('pause').onclick = $('tracks').onclick = openMenu;
$('change').onclick = () => { location.href = '?track=' + course.id; };
$('resume').onclick = () => menu.close();
$('restart').onclick = $('again').onclick = restart;
if (net) {
  // On the platform there is no pause, restart, garage or menu: the result's one button goes back to the lobby.
  $('pause').hidden = true;
  wirePlatformResult(net.endFlow, $('again') as HTMLButtonElement, ['tracks', 'cup-next'].map(id => $(id) as HTMLButtonElement));
  // Opened on its own (a test tab, not in the platform's frame) there is no lobby to hear `leave`: go to the start page.
  if (!embedded) $('again').addEventListener('click', () => { location.href = location.pathname; });
  net.onNext((next, inMs) => {
    nextAt = performance.now() + inMs;
    nextName = courses.find(c => c.id === next)!.name;
    const tick = setInterval(() => { if (!results.hidden) showNext(); }, 250);
    setTimeout(() => { clearInterval(tick); net!.reloadForNext(); }, inMs);
  });
}
menu.onclose = () => { last = performance.now(); ($('pause') as HTMLElement).blur(); audio.pause(false); };
menu.onkeydown = e => { if (e.code === 'KeyP' && !e.repeat) menu.close(); };
document.addEventListener('visibilitychange', () => {
  audio.pause(document.hidden || menu.open);
  if (!document.hidden) last = performance.now();
  if (document.hidden && phase !== 'done' && !warp && !overview && !online) openMenu();
});

// ---- camera: behind and above, swinging round smoothly; C switches to a higher view ----
let cameraMode = 0;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
/** ?overview: a fixed view of the whole map from above (for looking the map over). */
const overview = new URLSearchParams(location.search).has('overview');
function placeCamera(dt: number, snap = false) {
  // Follow the kart where it is drawn (with an online correction still easing in), so the view never jumps.
  const o = offsets[watched];
  const me = { ...visual[watched], x: visual[watched].x + o.x, y: visual[watched].y + o.y, z: visual[watched].z + o.z, heading: visual[watched].heading + o.h };
  if (overview) {
    scene.fog = null;
    camera.near = 12; camera.far = 2600; camera.updateProjectionMatrix();
    camera.position.set(winter?-8:10, Math.max(355, 520/camera.aspect), 80);
    camera.lookAt(winter?-8:10, 0, 0);
    return;
  }
  const direction = me.heading + (circuit ? me.slip : 0);
  const fx = Math.sin(direction), fz = Math.cos(direction);
  const covered = winter ? snowUnderpasses.some(s=>Math.abs(me.s-s)<37) : tunnels.some(([start,end])=>me.s>start-32 && me.s<end+24)
    || underpasses.some(s=>Math.abs(me.s-s)<37);
  const [back, height] = cameraMode && !covered ? [13, 9] : circuit ? [4.9, 2.65] : [5.6, 2.5];
  // Keep camera and target in the same vertical frame as the rendered kart.
  // Damp only the extra clearance on descents, so the chassis never outruns the camera.
  const clearance = me.air ? 0 : Math.max(0, heightAt(track, me.s - back) - me.y);
  const want = new THREE.Vector3(-fx * back, height + clearance, -fz * back);
  const look = new THREE.Vector3(fx * 6, circuit ? 0.82 : 1, fz * 6);
  const k = snap ? 1 : 1 - Math.exp(-dt * 6);
  camPos.lerp(want, k);
  camLook.lerp(look, k);
  if (covered) camPos.y = Math.min(camPos.y, 4.7);
  camera.position.set(me.x + camPos.x, me.y + camPos.y, me.z + camPos.z);
  camera.lookAt(me.x + camLook.x, me.y + camLook.y, me.z + camLook.z);
  if (me.impact && !effects.reduced.matches) {
    const age = KART.wallPause - me.impact;
    const kick = me.force * (me.impact / KART.wallPause) ** 2;
    camera.translateZ(-0.46 * kick);
    camera.translateY(0.16 * kick * Math.cos(83 * age));
    camera.rotateZ(0.035 * kick * Math.sin(68 * age));
  }
  if (!effects.reduced.matches && !snap) {
    const landing = effects.landing(watched);
    camera.translateY(-.17*landing*Math.sin((1-landing)*7));
  }
  // Wider with speed, and a kick on a boost pad.
  const fov = (camera.aspect < 1 ? 78 : 62) + Math.max(0, me.speed) * 0.25 + (me.boost > 0 ? 10 : 0);
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = snap ? fov : THREE.MathUtils.damp(camera.fov, fov, me.boost > 0 && !effects.reduced.matches ? 18 : 10, dt);
    camera.updateProjectionMatrix();
  }
}

const effects = drivingEffects(scene, models);
const trails = nitroTrails(scene);

// ---- online: the server's race, with your kart predicted ahead of it ----
/** What the other people are driving with (bots: null), the karts of people who are not here, and the eased corrections. */
let others: (Input | null)[] = DRIVERS.map(() => null);
let ghost: boolean[] = DRIVERS.map(() => false);
const offsets = DRIVERS.map(() => ({ x: 0, y: 0, z: 0, h: 0 }));
function applyState(state: RaceState) {
  if (phase === 'done') return;
  // Back after a reconnect: take the status cover away.
  loading.hidden = true;
  const before = karts.map(k => [k.x, k.y, k.z, k.heading, k.s]);
  state.karts.forEach((values, i) => unpackKart(values, karts[i]));
  // Taps (boost, back on track) happen once on the server; never replay someone else's.
  others = state.inputs.map(p => { const input = p && unpackInput(p); return input && { ...input, boost: false, reset: false }; });
  ghost = DRIVERS.map((_, i) => state.ghost.includes(i));
  time = state.time;
  if (state.phase === 'ended') {
    finishRace();
    return;
  }
  // The server has driven your inputs up to `ack`: drive the rest again from its state.
  for (const input of net!.replay(state.ack)) {
    time += STEP;
    if (time >= raceStart) advance(track, karts, others.map((o, i) => (i === YOU ? input : o)), ghost, time);
  }
  karts.forEach((k, i) => {
    const [x, y, z, h] = before[i], o = offsets[i];
    const dx = x - k.x, dy = y - k.y, dz = z - k.z;
    if (dx * dx + dz * dz > 36) Object.assign(o, { x: 0, y: 0, z: 0, h: 0 });
    else { o.x += dx; o.y += dy; o.z += dz; o.h += Math.atan2(Math.sin(h - k.heading), Math.cos(h - k.heading)); }
    // Preserve the last physics step across server packets arriving between render frames.
    const a = previous[i];
    if (Math.hypot(dx, dz) > 6) Object.assign(a, k);
    else {
      a.x -= dx; a.y -= dy; a.z -= dz;
      a.heading += k.heading - h;
      a.s += k.s - before[i][4];
    }
  });
  phase = time >= raceStart ? 'racing' : 'countdown';
}
/** The server's last word: the race is over and this is the order. Show it, tell the platform once. */
function finishRace() {
  const me = karts[YOU];
  phase = 'done';
  watched = YOU;
  placeCamera(0, true);
  finishHold = me.finished === null ? 0 : Math.max(0, 2.5 - (time - me.finished));
  $('pause').hidden = true;
  // The platform hears `ended` once, after the last race of the match; between races the page moves on by itself.
  if (!betweenRaces()) net!.endFlow.finish(matchOrder().filter(i => DRIVERS[i].human)[0] === YOU);
  if (!finishHold) showResults();
}

// ---- the loop: fixed steps for the driving, a frame for the picture ----
newRace();
if (net && firstState) {
  net.listen(applyState, () => {});
  applyState(firstState);
}
placeCamera(0, true);
const count = $('count');
let ready = false;
let acc = 0, last = performance.now(), lastBeep = -1;
renderer.setAnimationLoop(now => {
  const elapsed = Math.max(0, (now - last) / 1000);
  const frame = Math.min(elapsed, 0.1);
  last = now;
  if (menu.open || document.hidden) return;
  // The results clock controls overlays only. Keep driving and rendering underneath.
  if (phase === 'done') {
    if (finishHold > 0) {
      finishHold = Math.max(0, finishHold - elapsed);
      if (!finishHold) {
        $('finish-place').hidden = true;
        showResults();
      }

    }
  }
  acc += frame;
  while (acc >= STEP) {
    acc -= STEP;
    karts.forEach((k, i) => Object.assign(previous[i], k));
    if (phase === 'done') {
      for (const kart of karts) stepKart(kart, { throttle: 0, steer: 0 }, STEP, track, time, true);
      continue;
    }
    time += STEP;
    if (phase === 'countdown' && time >= raceStart) phase = 'racing';
    if (net) {
      // Every step's input goes to the server, and your kart drives with it now instead of waiting for the reply.
      const input = myInput();
      net.push(input);
      if (phase !== 'countdown') advance(track, karts, others.map((o, i) => (i === YOU ? input : o)), ghost, time);
      boostTap = resetTap = false;
    } else if (phase !== 'countdown') {
      karts.forEach((k, i) => stepKart(k, i === YOU ? myInput() : botInput(k, track, LANES[i]), STEP, track, time));
      boostTap = false;
      collideKarts(karts);
    }
    const me = karts[YOU];
    const lap = lapOf(me, track);
    if (lap > lastLap || (me.finished !== null && lapTimes.length < KART.laps)) {
      lapTimes.push((me.finished ?? time) - Math.max(raceStart, lapStart));
      lapStart = me.finished ?? time;
      lastLap = lap;
    }
    // Keep the finish banner visible even if the player is the last to cross.
    if (!net && phase === 'racing' && finishRemaining(karts, time) === 0) {
      phase = 'done';
      watched = YOU;
      placeCamera(0, true);
      finishHold = me.finished === null ? 0 : Math.max(0, 2.5 - (time - me.finished));
      $('pause').hidden = true;
      if (!finishHold) showResults();

    }
  }
  // Countdown text.
  const left = raceStart - time;
  count.hidden = !(left > -0.8);
  count.textContent = left > 0 ? String(Math.ceil(left)) : 'GO!';
  // A beep for each number shown, a higher one at GO; the course's music from GO.
  const shown = left > 0 ? Math.ceil(left) : 0;
  if (shown !== lastBeep && shown <= 3 && left > -0.5 && phase !== 'done' && !overview) audio.countdown(shown === 0);
  lastBeep = shown;
  if (phase === 'racing') audio.music(winter ? 'snow' : 'harbor');
  audio.drive(karts[YOU], phase === 'racing' && karts[YOU].finished === null && !overview);
  interpolatePoses(acc / STEP);
  const fade = Math.exp(-10 * frame);
  visual.forEach((k, i) => {
    const model = models[i];
    // Online: a correction from the server is eased in instead of jumping the kart.
    const o = offsets[i];
    o.x *= fade; o.y *= fade; o.z *= fade; o.h *= fade;
    model.group.visible = !ghost[i];
    model.group.position.set(k.x + o.x, k.y + o.y, k.z + o.z);
    model.group.rotation.y = k.heading + o.h - (circuit ? k.slip * 0.58 : 0);
    // Nose up on a climb (the road's slope along the way the kart faces); in the air, along the flight.
    const p = track.samples[k.index];
    const facing = Math.sin(k.heading) * p.tx + Math.cos(k.heading) * p.tz;
    const pitch = k.air
      ? -Math.atan2(k.vy, Math.max(4, Math.abs(k.speed))) * 0.7
      : k.y > 0.02 || heightAt(track, k.s + 1) > 0.02 ? -Math.atan((heightAt(track, k.s + 1) - heightAt(track, k.s - 1)) / 2 * facing) : 0;
    model.group.rotation.x += (pitch - model.group.rotation.x) * (1 - Math.exp(-frame * 12));
    model.animate(frame, k.steer, k.speed, k.drift);
  });
  if (!overview) effects.update(visual, frame, phase === 'racing' && karts[YOU].finished === null && myInput().throttle < 0);

  world.update(time);
  updateWorld(time,visual[watched]);
  updateFeatures?.(time,visual[watched]);
  if (watched !== YOU && karts[watched].finished !== null && canWatch()) cycleCamera(1);
  trails(models[watched].group, visual[watched], frame, !overview && phase === 'racing' && visual[watched].finished === null, effects.reduced.matches);
  placeCamera(frame);
  updateHud();
  renderer.render(scene, camera);
  if (!ready) {
    ready = true;
    $('loading').hidden = true;
    $('hud').hidden = overview;
    (window as { raceReady?: boolean }).raceReady = true;
  }
});

// For screenshots: ?t=20 drives everyone (you as a bot too) for 20 seconds before the first frame.
const warp = Number(new URLSearchParams(location.search).get('t')) || 0;
for (let t = 0; t < warp; t += STEP) {
  time += STEP;
  if (time >= raceStart) phase = 'racing';
  if (phase === 'racing') {
    karts.forEach((k, i) => stepKart(k, botInput(k, track, LANES[i]), STEP, track, time));
    collideKarts(karts);
  }
}
if (warp) { resetPoses(); placeCamera(0, true); }

if(previewCup){
  phase='done';
  const grid=[1,0,2,3,5,4,7,6,8,10,9,11];
  karts.forEach((kart,i)=>kart.finished=i===11?null:raceStart+231.42+grid.indexOf(i)*2.15);
  time=raceStart+265;
  showResults();
  $('record').textContent='Sample results - no scores saved';
}
