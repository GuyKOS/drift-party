import { availableDrivers, VEHICLES, isDriver } from '../shared/looks';
import { attachGarage } from './garage';
import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import * as fs from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { createNakaPlatform, fileResultStore } from '../docs/game-kit/naka-platform';
import type { Input } from '../shared/kart';
import type { ServerMessage } from '../shared/protocol';
import type { Round } from '../shared/cup';
import { createRace, drawCourse, gridSize, isCourse, LEGS, legOf, matchResults, MAX_HUMANS, nextLeg, otherCourse, packInput, packKart, startRace, STEP, stepRace, unpackInput, type CourseId, type Race } from '../shared/race';

// PLATFORM=naka: players come from the NAKA Lite lobby with a launch token. Unset: open /?session=<any name> in a
// few tabs for a local test race (practice without ?session runs in the page and needs no server).
const platformMode = process.env.PLATFORM === 'naka';
const { NAKA_API_URL: apiUrl, NAKA_SERVER_KEY: serverKey } = process.env;
if (platformMode && (!apiUrl || !serverKey)) throw new Error('Set NAKA_API_URL and NAKA_SERVER_KEY for PLATFORM=naka.');
const queue = resolve(process.env.NAKA_RESULTS_PATH || 'data/pending-results.json');
if (platformMode) fs.mkdirSync(dirname(queue), { recursive: true });
const naka = platformMode ? createNakaPlatform({ apiUrl: apiUrl!, serverKey: serverKey!, store: fileResultStore(queue, fs) }) : null;
const flush = () => void naka?.flushPending().catch(() => console.error('Unable to flush match results'));
if (naka) {
  flush();
  setInterval(flush, 60_000);
}

/** The garage countdown once everyone is ready. */
const LOBBY_COUNTDOWN_MS = 3_000;
/** The time to pick a vehicle once the required players have joined. */
const LOBBY_MAX_MS = 30_000;
/** Give up on a room nobody joined. */
const WAIT_MS = 120_000;
/**
 * A platform match whose roster is not all here this long after it was created is cancelled: no race, no result, so
 * nobody is paid (the platform's rule: never race without the whole roster and pay for it).
 */
const ROSTER_WAIT_MS = 120_000;
/** Between the races of a match: the first race's result shows this long, then the pages reload into the next. */
const INTERMISSION_MS = 8_000;
/** A race starts once everyone who was here has loaded it, or after this much time to load. */
const LEG_LOAD_MS = 30_000;
/** Keep a finished room this long, so a reload still shows the result. */
const KEEP_ENDED_MS = 600_000;
/** Send the race every this many steps (20 a second). */
const SEND_EVERY = 3;
/** Inputs kept waiting for a player: a page that runs fast loses the oldest beyond this. */
const MAX_QUEUE = 30;
/** A player's input is repeated (without taps) when none has come; after this many steps it lets go of everything. */
const HOLD_STEPS = 15;

/** `debt`: steps driven without this person's input (it came late); that many late inputs are skipped. */
type Seat = { queue: { seq: number; input: Input }[]; ack: number; idle: number; debt: number; inputsThisSecond: number };
type Room = {
  race: Race;
  /** Which race of the match `race` is (0-based), and the races already run. */
  leg: number;
  past: Round[];
  /** When clients can load the locked course (0 in the garage), who is expected, and who has loaded it. */
  nextAt: number;
  expected: Set<number>;
  loaded: Set<number>;
  /** Platform user ids by seat (local test rooms: none). */
  ids: string[];
  session: string;
  local: boolean;
  minPlayers: number;
  created: number;
  pickDeadline: number;
  startedAt: number;
  /** When the waiting screen was last sent. */
  waitSent: number;
  /** The garage: who picked a kart themselves, who is ready, and when the 3 s countdown began (0: not running). */
  chosen: boolean[];
  driverChosen: boolean[];
  votes: (CourseId | null)[];
  ready: boolean[];
  countdownAt: number;
  /** Real time of the last step, and steps taken (for SEND_EVERY). */
  clock: number;
  steps: number;
  endedAt: number;
  seats: Seat[];
  sockets: Map<number, WebSocket>;
  resumes: Map<string, number>;
};
const rooms = new Map<string, Room>();
/** Platform matches called off (roster missing, or nobody played): opening one again does not start it over. */
const cancelledMatches = new Set<string>();
const bindings = new WeakMap<WebSocket, { room: Room; seat: number }>();

// ---- the page (dist/) ----
const root = resolve('dist');
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.woff2': 'font/woff2',
};
const server = createServer((req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
    if (path === '/healthz') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, platform: platformMode ? 'naka' : 'local' }));
      return;
    }
    const file = resolve(root, '.' + (path.endsWith('/') ? path + 'index.html' : path));
    if (!file.startsWith(root + sep) || !fs.statSync(file).isFile()) throw new Error();
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream');
    // Hashed bundles never change; the page itself must always be fresh after a deploy.
    res.setHeader('Cache-Control', file.includes(sep + 'assets' + sep) ? 'public, max-age=31536000, immutable' : 'no-cache');
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

// ---- rooms and players ----
const wss = new WebSocketServer({ noServer: true, path: '/ws', maxPayload: 4096, perMessageDeflate: false });
attachGarage(server);
server.on('upgrade', (req, socket, head) => {
  if (req.url?.startsWith('/garage-live?')) return;
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
const send = (ws: WebSocket, message: ServerMessage) => {
  if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 256_000) ws.send(JSON.stringify(message));
};
const secret = () => randomBytes(24).toString('base64url');
const lookOf = (value: unknown) => {
  const look = value as { vehicle?: unknown; driver?: unknown } | null;
  return { vehicle: VEHICLES.includes(look?.vehicle as number) ? look!.vehicle as number : 0, driver: isDriver(look?.driver) ? look.driver : 0 };
};

function createRoom(session: string, names: string[], ids: string[], local: boolean, minPlayers = names.length): Room {
  const race = createRace('circuit', names.map(name => ({ name: name.slice(0, 24) || 'Player', vehicle: 0, driver: 0 })), randomInt);
  const now = Date.now();
  return {
    race, leg: 0, past: [], nextAt: 0, expected: new Set(), loaded: new Set(), ids, session, local, minPlayers, created: now, pickDeadline: 0, startedAt: 0, waitSent: 0,
    chosen: names.map(() => false), driverChosen: names.map(() => false), votes: names.map(() => null), ready: names.map(() => false), countdownAt: 0, clock: now, steps: 0, endedAt: 0,
    seats: names.map(() => ({ queue: [], ack: 0, idle: HOLD_STEPS, debt: 0, inputsThisSecond: 0 })),
    sockets: new Map(), resumes: new Map(),
  };
}

function refreshPreviews(room: Room) {
  const free = availableDrivers(room.race.drivers, room.driverChosen);
  room.race.drivers.forEach((d, i) => {
    if (!room.driverChosen[i] && !free.includes(d.driver)) d.driver = free[0];
  });
}

function broadcastDrivers(room: Room) {
  for (const ws of room.sockets.values()) send(ws, { t: 'drivers', drivers: room.race.drivers });
}

const inGarage = (room: Room) => room.nextAt === 0 && room.race.phase === 'waiting';

function join(ws: WebSocket, room: Room, seat: number, look: unknown) {
  const old = room.sockets.get(seat);
  room.sockets.set(seat, ws);
  old?.close(4001, 'Replaced by another tab');
  for (const [token, index] of room.resumes) if (index === seat) room.resumes.delete(token);
  const resume = secret();
  room.resumes.set(resume, seat);
  bindings.set(ws, { room, seat });
  // A new page counts its inputs from 0 again (a reload, the next race, or opened again from the lobby).
  if (room.seats[seat]) Object.assign(room.seats[seat], { queue: [], ack: 0, idle: HOLD_STEPS, debt: 0 });
  if (inGarage(room)) {
    if (everyoneHere(room)) room.pickDeadline ||= Date.now() + LOBBY_MAX_MS;
    if (look && !room.chosen[seat] && !room.driverChosen[seat]) Object.assign(room.race.drivers[seat], lookOf(look));
    refreshPreviews(room);
  }
  if (room.leg > 0) room.loaded.add(seat);
  send(ws, { t: 'joined', resume, seat, course: room.race.course, leg: room.leg, legs: LEGS, past: room.past, started: !inGarage(room) });
  if (inGarage(room)) {
    broadcastDrivers(room);
    broadcastLobby(room);
  } else send(ws, { t: 'drivers', drivers: room.race.drivers });
  sendState(room, seat, ws);
}

function sendState(room: Room, seat: number, ws: WebSocket) {
  const { race } = room;
  send(ws, {
    t: 'state', phase: race.phase, time: race.time, ack: room.seats[seat]?.ack ?? 0,
    karts: race.karts.map(packKart),
    inputs: race.inputs.map(input => (input ? packInput(input) : null)),
    ghost: race.ghost.flatMap((g, i) => (g ? [i] : [])),
    present: room.sockets.size, total: room.seats.length,
  });
}

// ---- the garage before the race ----
/** A platform race needs its whole roster; a test room can set its expected player count. */
const everyoneHere = (room: Room) => room.sockets.size >= room.minPlayers;
const canStartNow = (room: Room) => room.local && everyoneHere(room) && [...room.sockets.keys()].every(seat => room.chosen[seat]);
/** The host is the first person on the roster who is here. */
const hostSeat = (room: Room) => [...room.seats.keys()].find(seat => room.sockets.has(seat)) ?? -1;

function broadcastLobby(room: Room) {
  if (!inGarage(room)) return;
  const now = Date.now();
  const message: ServerMessage = {
    t: 'lobby', ready: room.ready, chosen: room.chosen, driverChosen: room.driverChosen, votes: room.votes,
    present: room.seats.map((_, seat) => room.sockets.has(seat)),
    host: hostSeat(room),
    startsIn: room.countdownAt ? Math.max(0, LOBBY_COUNTDOWN_MS - (now - room.countdownAt)) : null,
    autoIn: room.pickDeadline && everyoneHere(room) ? Math.max(0, room.pickDeadline - now) : null,
    cancelIn: room.local || everyoneHere(room) ? null : Math.max(0, ROSTER_WAIT_MS - (now - room.created)),
    forceable: room.local ? canStartNow(room) : null,
  };
  for (const ws of room.sockets.values()) send(ws, message);
}

/** A pick, ready / not ready, or the host's start. Only before the race. Changing your pick takes your ready back. */
function lobbyMessage(room: Room, seat: number, msg: { t: string; ready?: unknown; vehicle?: unknown; driver?: unknown; course?: unknown }) {
  const state = room.seats[seat];
  if (!inGarage(room) || ++state.inputsThisSecond > 120) return;
  if (msg.t === 'look') {
    if (!isDriver(msg.driver)) return;
    if (room.race.drivers.some((d, i) => i !== seat && room.driverChosen[i] && d.driver === msg.driver)) {
      broadcastDrivers(room);
      broadcastLobby(room);
      return;
    }
    if (msg.vehicle !== undefined) {
      const vehicle = VEHICLES.find(id => id === msg.vehicle);
      if (vehicle === undefined) return;
      room.race.drivers[seat].vehicle = vehicle;
      room.chosen[seat] = true;
    }
    room.race.drivers[seat].driver = msg.driver;
    room.driverChosen[seat] = true;
    refreshPreviews(room);
    room.ready[seat] = false;
    broadcastDrivers(room);
  } else if (msg.t === 'vote') {
    const course = msg.course;
    if (!isCourse(course) || room.seats.length > gridSize(course) || room.votes[seat] === course) return;
    room.votes[seat] = course;
    room.ready[seat] = false;
    room.countdownAt = 0;
  } else if (msg.t === 'ready') {
    room.ready[seat] = msg.ready === true && room.chosen[seat];
  } else if (msg.t === 'force' && seat === hostSeat(room) && canStartNow(room)) {
    lockCourse(room, Date.now());
    return;
  }
  broadcastLobby(room);
}

/** Close the garage, choose the starting circuit and wait for the racers to load it. */
function lockCourse(room: Room, now: number) {
  const connected = [...room.sockets.keys()];
  const course = drawCourse(connected.map(seat => room.votes[seat]), room.seats.length, randomInt);
  room.race.drivers.forEach((driver, seat) => {
    if (!driver.human) return;
    if (!room.chosen[seat]) driver.vehicle = VEHICLES[randomInt(VEHICLES.length)];
    if (!room.driverChosen[seat]) {
      const free = availableDrivers(room.race.drivers, room.driverChosen);
      driver.driver = free[randomInt(free.length)];
      room.driverChosen[seat] = true;
    }
  });
  if (course !== room.race.course) room.race = nextLeg(room.race, course, randomInt);
  room.nextAt = now;
  room.expected = new Set(connected);
  room.loaded.clear();
  broadcastDrivers(room);
  for (const ws of room.sockets.values()) send(ws, { t: 'grid', course });
}

wss.on('connection', ws => {
  let joining = false;
  const deadline = setTimeout(() => {
    if (!bindings.has(ws)) ws.close(4000, 'Join timed out');
  }, 20_000);
  ws.on('error', () => ws.terminate());
  ws.on('message', async raw => {
    try {
      const msg = JSON.parse(raw.toString());
      if (!msg || typeof msg !== 'object') return;
      const binding = bindings.get(ws);
      if (binding) {
        const { room, seat } = binding;
        if (room.sockets.get(seat) !== ws) return;
        if (msg.t === 'look' || msg.t === 'vote' || msg.t === 'ready' || msg.t === 'force') {
          lobbyMessage(room, seat, msg);
          return;
        }
        if (msg.t === 'loaded') {
          if (room.leg === 0 && room.nextAt && room.race.phase === 'waiting') room.loaded.add(seat);
          return;
        }
        if (msg.t !== 'in' || !Number.isSafeInteger(msg.seq) || !Array.isArray(msg.k) || msg.k.length > 10) return;
        const state = room.seats[seat];
        // At most about two seconds of inputs a second: a page cannot drive faster than the clock.
        if ((state.inputsThisSecond += msg.k.length) > 120) return;
        msg.k.forEach((packed: unknown, n: number) => {
          const input = unpackInput(packed);
          const seq = msg.seq + n;
          const last = state.queue.at(-1)?.seq ?? state.ack;
          if (input && seq > last) state.queue.push({ seq, input });
        });
        if (state.queue.length > MAX_QUEUE) state.queue.splice(0, state.queue.length - MAX_QUEUE / 2);
        return;
      }
      if (joining || msg.t !== 'join') return;
      joining = true;
      // A reload: the resume token from 'joined' brings you back to your seat without the launch token.
      if (typeof msg.resume === 'string' && typeof msg.session === 'string') {
        const room = rooms.get(msg.session);
        const seat = room?.resumes.get(msg.resume);
        if (room && seat !== undefined) {
          join(ws, room, seat, msg.look);
          return;
        }
      }
      if (typeof msg.session !== 'string' || !msg.session || msg.session.length > 128) throw new Error('Open the game from the NAKA Lite lobby.');
      if (!naka) {
        // Local test room: add &players=<count> to wait for a full group before the selection timer starts.
        let room = rooms.get(msg.session);
        if (!room) {
          const count = msg.players;
          if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > MAX_HUMANS)) {
            throw new Error('Choose between 1 and ' + MAX_HUMANS + ' players for this test room.');
          }
          const names = Array.from({ length: count ?? MAX_HUMANS }, (_, i) => 'Player ' + (i + 1));
          room = createRoom(msg.session, names, [], true, count ?? 1);
          rooms.set(msg.session, room);
        }
        const claimed = new Set(room.resumes.values());
        const seat = [...room.seats.keys()].find(i => !claimed.has(i));
        if (!inGarage(room)) throw new Error('This test race has already started.');
        if (seat === undefined) throw new Error('This test room is full.');
        join(ws, room, seat, msg.look);
        return;
      }
      if (typeof msg.token !== 'string') throw new Error('Open the game from the NAKA Lite lobby.');
      const { player, session } = await naka.identify(msg.token);
      if (ws.readyState !== WebSocket.OPEN) return;
      const ids = session.roster.map(entry => entry.userId);
      const seat = ids.indexOf(player.userId);
      if (session.sessionId !== msg.session || ids.length < 1 || ids.length > MAX_HUMANS || seat < 0) {
        throw new Error('This launch does not match a 1-' + MAX_HUMANS + ' player roster.');
      }
      let room = rooms.get(session.sessionId);
      if (!room) {
        if (session.status === 'finished') throw new Error('This match has already ended.');
        if (cancelledMatches.has(session.sessionId)) throw new Error('This match was cancelled. Nobody won or lost coins. Start a new match from the lobby.');
        room = createRoom(session.sessionId, session.roster.map(entry => entry.username), ids, false);
        rooms.set(session.sessionId, room);
      }
      if (room.ids[seat] !== player.userId) throw new Error('The match roster has changed.');
      join(ws, room, seat, msg.look);
    } catch (error) {
      send(ws, { t: 'error', message: error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'Invalid game message.' });
      if (!bindings.has(ws)) joining = false;
    }
  });
  ws.on('close', () => {
    clearTimeout(deadline);
    const binding = bindings.get(ws);
    if (!binding || binding.room.sockets.get(binding.seat) !== ws) return;
    binding.room.sockets.delete(binding.seat);
    if (inGarage(binding.room)) {
      binding.room.ready[binding.seat] = false;
      binding.room.driverChosen[binding.seat] = false;
      binding.room.chosen[binding.seat] = false;
      broadcastLobby(binding.room);
    }
  });
});

// ---- the race clock ----
function report(room: Room) {
  if (!naka || room.local) return;
  // Exactly once per match, with every person on the roster (those who left too: they rank by how far they got).
  const [first, last] = room.past;
  const players = matchResults(first, last, room.race.drivers).map(({ seat, rank, score }) => ({ userId: room.ids[seat], rank, score }));
  void naka.reportResult({ sessionId: room.session, startedAt: room.startedAt, endedAt: room.endedAt, players })
    .catch(() => console.error('Unable to report match result'));
}

/**
 * A race of the match ended. Not the last: keep its result, set up the next race on the other course (the pages show
 * the result, then reload into it). The last: the match is over, and its one result goes to the platform.
 */
function legEnded(room: Room, now: number) {
  room.past.push(legOf(room.race));
  if (room.leg + 1 >= LEGS) {
    room.endedAt = now;
    report(room);
    return;
  }
  const course = otherCourse(room.race.course);
  room.leg++;
  room.race = nextLeg(room.race, course, randomInt);
  room.nextAt = now + INTERMISSION_MS;
  room.expected = new Set(room.sockets.keys());
  room.loaded = new Set();
  room.seats.forEach(state => Object.assign(state, { queue: [], ack: 0, idle: HOLD_STEPS, debt: 0 }));
  for (const ws of room.sockets.values()) send(ws, { t: 'next', course, in: INTERMISSION_MS });
}

/**
 * Every person drives with their next input, one per step, so the server and the page count the same steps. With none
 * queued (it is late), the last one is held for a moment (taps once only) and the late one is skipped when it comes:
 * otherwise the server would drive one step more than the page and every update would pull the kart back.
 */
function takeInputs(room: Room) {
  room.seats.forEach((state, seat) => {
    if (!room.race.drivers[seat].human) return;
    const current = room.race.inputs[seat]!;
    let taps = { boost: false, reset: false };
    while (state.debt > 0 && state.queue.length > 1) {
      const late = state.queue.shift()!;
      taps = { boost: taps.boost || !!late.input.boost, reset: taps.reset || !!late.input.reset };
      state.ack = late.seq;
      state.debt--;
    }
    const next = state.queue.shift();
    if (next) {
      room.race.inputs[seat] = { ...next.input, boost: !!next.input.boost || taps.boost, reset: !!next.input.reset || taps.reset };
      state.ack = next.seq;
      state.idle = 0;
    } else if (++state.idle > HOLD_STEPS) {
      // A long gap (a hidden tab): let go, and do not skip what comes after it.
      room.race.inputs[seat] = { throttle: 0, steer: 0 };
      state.debt = 0;
    } else {
      room.race.inputs[seat] = { ...current, boost: false, reset: false };
      state.debt++;
    }
    room.race.ghost[seat] = !room.sockets.has(seat);
  });
}

setInterval(() => {
  const now = Date.now();
  for (const [key, room] of rooms) {
    const { race } = room;
    const first = room.leg === 0;
    const cancelled = inGarage(room) && !room.local && !everyoneHere(room) && now - room.created > ROSTER_WAIT_MS;
    if (cancelled || (first && race.phase === 'waiting' && !room.sockets.size && now - room.created > WAIT_MS) || (race.phase === 'ended' && now - room.endedAt > KEEP_ENDED_MS)) {
      for (const ws of room.sockets.values()) {
        if (cancelled) send(ws, { t: 'error', message: 'Not everyone joined in time, so this match was cancelled. Nobody won or lost coins.' });
        ws.close(4002, 'Room expired');
      }
      if (cancelled) cancelledMatches.add(key);
      rooms.delete(key);
      continue;
    }
    if (room.nextAt && race.phase === 'waiting' && now >= room.nextAt) {
      if ([...room.expected].every(seat => room.loaded.has(seat)) || now - room.nextAt > LEG_LOAD_MS) {
        startRace(race);
        room.clock = now;
        if (first) room.startedAt = now;
      }
    } else if (inGarage(room) && room.sockets.size) {
      // Once enough players have joined, everyone connected can ready up to start the 3 s countdown.
      const here = [...room.seats.keys()].filter(seat => room.sockets.has(seat));
      const allReady = everyoneHere(room) && here.every(seat => room.ready[seat]);
      if (allReady !== !!room.countdownAt) {
        room.countdownAt = allReady ? now : 0;
        broadcastLobby(room);
      }
      const pickTimeOver = room.pickDeadline > 0 && now >= room.pickDeadline && everyoneHere(room);
      if ((room.countdownAt && now - room.countdownAt >= LOBBY_COUNTDOWN_MS) || pickTimeOver) {
        lockCourse(room, now);
        continue;
      }
    }
    const due = Math.min(12, Math.floor((now - room.clock) / (STEP * 1000)));
    room.clock += due * STEP * 1000;
    if (race.phase === 'waiting') room.clock = now;
    const over = () => race.phase === 'ended';
    for (let n = 0; n < due && !over(); n++) {
      takeInputs(room);
      stepRace(race);
      if (race.abandoned) {
        // Nobody played for NOBODY_PLAYS: call the match off. No result goes to the platform, so nobody wins or loses
        // coins; the pages show why, with only Back to the lobby (no `ended`: there is no result to show).
        for (const ws of room.sockets.values()) {
          send(ws, { t: 'error', message: 'Nobody played for 3 minutes, so this match was cancelled. Nobody won or lost coins. Start a new match from the lobby.' });
          ws.close(4002, 'Match cancelled');
        }
        if (!room.local) cancelledMatches.add(key);
        rooms.delete(key);
        break;
      }
      if (++room.steps % SEND_EVERY === 0 || over()) {
        for (const [seat, ws] of room.sockets) sendState(room, seat, ws);
      }
      if (over()) legEnded(room, now);
    }
    if (room.race.phase === 'waiting' && now - room.waitSent > 500) {
      room.waitSent = now;
      // Inputs sent while waiting are not driven: count them as done so the page stops replaying them.
      room.seats.forEach(state => { state.ack = state.queue.at(-1)?.seq ?? state.ack; state.queue.length = 0; });
      for (const [seat, ws] of room.sockets) sendState(room, seat, ws);
      broadcastLobby(room);
    }
  }
}, 10);
setInterval(() => {
  for (const room of rooms.values()) room.seats.forEach(state => { state.inputsThisSecond = 0; });
}, 1000);

server.listen(Number(process.env.PORT || 2567), '0.0.0.0', () => {
  console.log('drift-party listening on port %s (%s)', process.env.PORT || 2567, platformMode ? 'naka' : 'local');
});
