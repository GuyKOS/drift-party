/**
 * The race on NAKA Lite: the page joins its session on the game server, sends what the player presses and draws the
 * race the server sends back (predicting your own kart in between, see main.ts). The server decides the result.
 *
 * The platform only hears ready / ended / leave (client/end-flow.ts); nothing about coins goes through the page.
 */
import { sessionIdFromUrl, takeLaunchToken, toPlatform } from '../../docs/game-kit/naka-platform.client';
import type { Input } from '../../shared/kart';
import type { ClientMessage, ServerMessage } from '../../shared/protocol';
import type { Round } from '../../shared/cup';
import { packInput, type CourseId, type Driver } from '../../shared/race';
import { createEndFlow } from '../end-flow';
import type { Lobby, LobbyView } from './garage';

export type RaceState = Extract<ServerMessage, { t: 'state' }>;
export type Net = Awaited<ReturnType<typeof connectRace>>;

/** Steps of input sent together: every step, so they reach the server as evenly as they are made. */
const BATCH = 1;

export const onlineSession = sessionIdFromUrl();

/**
 * Joins the session. Resolves once the server has given us a seat and a course; `onState` then gets every race
 * update and `onStatus` any message for the player (waiting, reconnecting, errors).
 */
export function connectRace(session: string, look: { vehicle: number; driver: number }, onStatus: (text: string, final?: boolean) => void) {
  let token = takeLaunchToken();
  const count = new URLSearchParams(location.search).get('players');
  const players = count === null ? undefined : Number(count);
  const storageKey = 'drift-party:' + session;
  let resume: string | null = null;
  try { resume = sessionStorage.getItem(storageKey); } catch { /* storage may be off in a frame */ }
  // Between the races of a match the page reloads itself with its resume token in the fragment (in case storage is off).
  const carried = new URLSearchParams(location.hash.slice(1)).get('resume');
  if (carried) {
    resume = carried;
    history.replaceState(null, '', location.pathname + location.search);
  }
  const endFlow = createEndFlow(true, toPlatform);
  let socket: WebSocket | undefined;
  let terminal = false;
  let seq = 0;
  let pending: { seq: number; input: Input }[] = [];
  let outbox: Input[] = [];
  let first = 0;
  let drivers: Driver[] = [];
  let course: CourseId = 'circuit';
  let loaded = false;
  let latestState: RaceState | undefined;
  let onState: (state: RaceState) => void = () => {};
  let onDrivers: (drivers: Driver[]) => void = () => {};
  let onNext: (course: CourseId, inMs: number) => void = () => {};
  // The garage before the race.
  let mySeat = -1, started = false;
  let lobby: Extract<ServerMessage, { t: 'lobby' }> | undefined;
  let lobbyAt = 0;
  let onLobby: (view: LobbyView) => void = () => {};
  function showLobby() {
    if (!lobby || mySeat < 0 || drivers.length < lobby.ready.length) return;
    onLobby({
      seats: lobby.ready.map((ready, seat) => ({
        name: drivers[seat].name, vehicle: drivers[seat].vehicle, driver: drivers[seat].driver, ready,
        chosen: lobby!.chosen[seat], driverChosen: lobby!.driverChosen[seat], vote: lobby!.votes[seat], present: lobby!.present[seat], host: lobby!.host === seat, you: seat === mySeat,
      })),
      youHost: lobby.host === mySeat, startsIn: lobby.startsIn, autoIn: lobby.autoIn, cancelIn: lobby.cancelIn,
      forceable: lobby.forceable, started, at: lobbyAt,
    });
  }
  const sendNow = (message: ClientMessage) => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); };
  const lobbyControls: Lobby = {
    pick: (vehicle, driver) => sendNow({ t: 'look', vehicle, driver }),
    vote: course => sendNow({ t: 'vote', course }),
    ready: on => sendNow({ t: 'ready', ready: on }),
    force: () => sendNow({ t: 'force' }),
    watch(view) { onLobby = view; showLobby(); },
  };

  return new Promise<{
    seat: number; readonly course: CourseId; endFlow: typeof endFlow;
    /** Which race of the match this is (0-based), of `legs`, and the races already run. */
    leg: number; legs: number; past: Round[];
    /** The course was already locked when this page joined (a reload or a re-entry): no garage. */
    started: boolean;
    /** The match goes on after this race: `course` next, the page should move on in `inMs`. */
    onNext(next: (course: CourseId, inMs: number) => void): void;
    /** Reloads this page into the next race of the match, keeping its seat. */
    reloadForNext(): void;
    /** The garage: pick, ready, the host's start, and what everyone else is doing. */
    lobby: Lobby;
    readonly drivers: Driver[];
    /** The first course is ready to race on this client. */
    courseLoaded(): void;
    listen(state: (s: RaceState) => void, changed: (d: Driver[]) => void): void;
    /** Queue this step's input: returns it so the page can drive with the same one. */
    push(input: Input): void;
    /** Inputs the server has not driven yet, after `ack`. */
    replay(ack: number): Input[];
  }>(resolve => {
    let joined = false;
    function connect() {
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
      socket = ws;
      const send = (message: ClientMessage) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)); };
      ws.onopen = () => send({ t: 'join', session, token, resume, players, look });
      ws.onmessage = event => {
        if (socket !== ws) return;
        const message = JSON.parse(event.data) as ServerMessage;
        switch (message.t) {
          case 'joined':
            resume = message.resume;
            token = null;
            mySeat = message.seat;
            course = message.course;
            started = message.started;
            try { sessionStorage.setItem(storageKey, resume); } catch { /* reloads just cannot resume */ }
            // A new socket: inputs not yet sent again start over from the server's count.
            pending = [];
            outbox = [];
            if (!joined) {
              joined = true;
              resolve({
                seat: message.seat, get course() { return course; }, endFlow, lobby: lobbyControls,
                leg: message.leg, legs: message.legs, past: message.past, started: message.started,
                onNext(next) { onNext = next; },
                reloadForNext() {
                  // Only this page (the game's own frame) navigates; never the platform around it.
                  terminal = true;
                  socket?.close();
                  history.replaceState(null, '', location.pathname + location.search + '#resume=' + encodeURIComponent(resume ?? ''));
                  location.reload();
                },
                get drivers() { return drivers; },
                courseLoaded() {
                  loaded = true;
                  sendNow({ t: 'loaded' });
                },
                listen(state, changed) {
                  onState = state;
                  onDrivers = changed;
                  if (latestState) onState(latestState);
                },
                push(input) {
                  if (endFlow.ended) return;
                  const entry = { seq: ++seq, input };
                  pending.push(entry);
                  if (!outbox.length) first = entry.seq;
                  outbox.push(input);
                  if (outbox.length >= BATCH && socket?.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ t: 'in', seq: first, k: outbox.map(packInput) } satisfies ClientMessage));
                    outbox = [];
                  }
                  if (pending.length > 240) pending.splice(0, pending.length - 240);
                },
                replay(ack) {
                  pending = pending.filter(p => p.seq > ack);
                  return pending.map(p => p.input);
                },
              });
            } else if (loaded) send({ t: 'loaded' });
            break;
          case 'drivers':
            drivers = message.drivers;
            onDrivers(drivers);
            showLobby();
            break;
          case 'lobby':
            lobby = message;
            lobbyAt = performance.now();
            showLobby();
            break;
          case 'next':
            onNext(message.course, message.in);
            break;
          case 'grid':
            course = message.course;
            started = true;
            showLobby();
            break;
          case 'state':
            latestState = message;
            if (message.phase !== 'waiting' && !started) {
              started = true;
              showLobby();
            }
            onState(message);
            break;
          case 'error':
            terminal = true;
            if (endFlow.showsServerProblem()) onStatus(message.message, true);
            break;
        }
      };
      ws.onclose = event => {
        if (socket !== ws) return;
        switch (endFlow.onClose(event.code, terminal, !!resume || !!token)) {
          case 'replaced':
            terminal = true;
            onStatus('This seat is active in another tab.', true);
            break;
          case 'reconnect':
            onStatus('Reconnecting…');
            setTimeout(() => { if (socket === ws && !terminal && !endFlow.ended) connect(); }, 1100);
            break;
          case 'failed':
            onStatus(token || resume ? 'Could not connect. Check your connection and reload.' : 'Open this game from the NAKA Lite lobby to join your match.', true);
            break;
        }
      };
    }
    connect();
  });
}
