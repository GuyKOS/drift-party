import { drivers, VEHICLES, isDriver } from '../shared/looks.ts';
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

type Player = { id: number; vehicle: number; driver: number; ready: boolean };
type Room = { players: Map<WebSocket, Player>; timer?: NodeJS.Timeout; seconds: number };

export function attachGarage(server: Server) {
  const hub = new WebSocketServer({ noServer: true, maxPayload: 512 });
  const rooms = new Map<string, Room>();
  server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/garage-live?')) return;
    const track = new URLSearchParams(req.url.split('?')[1]).get('track') || '';
    if (!['circuit','snow','town','arcade','desk','city'].includes(track) ||
        (req.headers.origin && !['http://','https://'].some(p => req.headers.origin === p + req.headers.host))) {
      socket.destroy();
      return;
    }
    hub.handleUpgrade(req, socket, head, ws => join(track, ws));
  });

  function join(track: string, ws: WebSocket) {
    ws.on('error', () => ws.terminate());
    const room: Room = rooms.get(track) ?? { players: new Map(), seconds: 0 };
    const { players } = room;
    if (players.size >= drivers.length) return ws.close(4001, 'Full');
    rooms.set(track, room);
    let id = 1;
    while ([...players.values()].some(p => p.id === id)) id++;
    const self = { id, vehicle: 0, driver: drivers.findIndex((_, i) => ![...players.values()].some(p => p.driver === i)), ready: false };
    players.set(ws, self);
    function publish(start = false) {
      const roster = [...players.values()];
      for (const [peer, player] of players) {
        if (peer.readyState === WebSocket.OPEN)
          peer.send(JSON.stringify({ self: player.id, roster, seconds: room.seconds, start }));
      }
    }
    function update() {
      clearInterval(room.timer);
      room.seconds = 0;
      if (!players.size) { rooms.delete(track); return; }
      if ([...players.values()].every(p => p.ready)) {
        room.seconds = 3;
        room.timer = setInterval(() => {
          publish(--room.seconds === 0);
          if (!room.seconds) {
            clearInterval(room.timer);
            rooms.delete(track);
            for (const peer of players.keys()) peer.close();
            players.clear();
          }
        }, 1000);
      }
      publish();
    }
    update();
    let alive = true;
    const heartbeat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 15000);
    ws.on('pong', () => { alive = true; });
    ws.on('close', () => {
      clearInterval(heartbeat);
      if (players.delete(ws)) update();
    });
    ws.on('message', raw => {
      if (!players.has(ws)) return;
      let data;
      try { data = JSON.parse(raw.toString()); } catch { return; }
      if (!data || !Number.isInteger(data.vehicle) || !isDriver(data.driver)) return;
      if (!VEHICLES.includes(data.vehicle)) data.vehicle = 0;
      const conflict = [...players.values()].some(p => p !== self && p.driver === data.driver);
      if (conflict) data.driver = self.driver;
      const changed = data.vehicle !== self.vehicle || data.driver !== self.driver;
      const ready = !changed && data.ready === true;
      if (!changed && ready === self.ready) return conflict ? publish() : undefined;
      Object.assign(self, { vehicle: data.vehicle, driver: data.driver, ready });
      update();
    });
  }
}
