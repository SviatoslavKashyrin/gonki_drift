// Раздаёт игру и пересылает состояние машин между игроками одной комнаты.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { CARS, COLORS } from '../src/shared/cars.ts';
import { MAPS, type MapId } from '../src/shared/track.ts';
import { MAX_PLAYERS, STATE_LEN, type PlayerInfo, type ServerMessage } from '../src/shared/protocol.ts';

interface Player extends PlayerInfo { ws: WebSocket; room: Room; slot: number }
interface Room { code: string; map: MapId; players: Map<number, Player> }
interface Client { alive: boolean; budget: number; player?: Player }

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const zip = promisify(gzip);

/** Собранная игра из dist: сжатая, файлы с хэшем в имени кэшируются навсегда. */
function serveDist(): http.RequestListener {
  const packed = new Map<string, Buffer>();
  return async (req, res) => {
    try {
      let url = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      if (url === '/') url = '/index.html';
      const file = path.join(DIST, url);
      if (!file.startsWith(DIST + path.sep)) throw new Error('outside');
      const raw = await readFile(file), hashed = url.startsWith('/assets/');
      const headers: http.OutgoingHttpHeaders = {
        'Content-Type': `${MIME[path.extname(file)] || 'application/octet-stream'}; charset=utf-8`,
        'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
        Vary: 'Accept-Encoding',
      };
      if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) { res.writeHead(200, headers).end(raw); return; }
      let body = hashed ? packed.get(file) : undefined;
      if (!body) { body = await zip(raw); if (hashed) packed.set(file, body); }
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip' }).end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  };
}

const send = (ws: WebSocket, m: ServerMessage) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
const cast = (room: Room, m: ServerMessage, except?: number) => {
  const s = JSON.stringify(m);
  for (const p of room.players.values()) if (p.id !== except && p.ws.readyState === 1) p.ws.send(s);
};
const text = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const pick = <K extends string>(obj: Record<K, unknown>, k: unknown, def: K): K => (typeof k === 'string' && Object.hasOwn(obj, k) ? k as K : def);
const pub = (p: Player): PlayerInfo => ({ id: p.id, name: p.name, car: p.car, color: p.color });

/** dev: страницу отдаёт Vite с мгновенным обновлением, иначе берётся готовая сборка. */
export async function createApp({ dev = false } = {}) {
  const server = http.createServer();
  if (dev) {
    const { createServer } = await import('vite');
    const vite = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: { server } } });
    server.on('request', vite.middlewares);
    server.on('close', () => { void vite.close(); });
  } else server.on('request', serveDist());

  const rooms = new Map<string, Room>(), clients = new Map<WebSocket, Client>();
  let nextId = 1;
  // noServer: на том же порту живёт и сокет Vite, чужие подключения не трогаем
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  server.on('upgrade', (req, socket, head) => {
    if (req.url?.split('?')[0] === '/ws') wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
    else if (!dev) socket.destroy();
  });

  function newCode() {
    const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let c;
    do c = Array.from({ length: 4 }, () => abc[Math.floor(Math.random() * abc.length)]).join(''); while (rooms.has(c));
    return c;
  }

  function join(ws: WebSocket, client: Client, m: Record<string, unknown>) {
    const code = text(m.room, 8).toUpperCase().replace(/[^A-Z0-9]/g, '') || newCode();
    let room = rooms.get(code);
    if (!room) rooms.set(code, room = { code, map: pick(MAPS, m.map, 'ring'), players: new Map() });
    if (room.players.size >= MAX_PLAYERS) { send(ws, { t: 'full' }); ws.close(); return; }
    const used = new Set([...room.players.values()].map(p => p.slot));
    let slot = 0; while (used.has(slot)) slot++;
    const p: Player = {
      id: nextId++, ws, room, slot, name: text(m.name, 16) || 'Гонщик',
      car: pick(CARS, m.car, 'e30'), color: COLORS.find(c => c === m.color) ?? COLORS[0],
    };
    client.player = p;
    send(ws, { t: 'welcome', id: p.id, room: code, map: room.map, slot, players: [...room.players.values()].map(pub) });
    room.players.set(p.id, p);
    cast(room, { t: 'join', p: pub(p) }, p.id);
  }

  wss.on('connection', ws => {
    const client: Client = { alive: true, budget: 100 };
    clients.set(ws, client);
    ws.on('pong', () => { client.alive = true; });
    ws.on('error', () => {});
    ws.on('message', raw => {
      if (client.budget-- <= 0) return;
      let m: Record<string, unknown>;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (!m || typeof m !== 'object') return;
      const p = client.player;
      if (m.t === 'ping') { send(ws, { t: 'pong', c: Number(m.c) || 0 }); return; }
      if (!p) { if (m.t === 'join') join(ws, client, m); return; }
      if (m.t === 's' && Array.isArray(m.d) && m.d.length === STATE_LEN && m.d.every(Number.isFinite)) {
        cast(p.room, { t: 's', id: p.id, d: m.d }, p.id);
      } else if (m.t === 'chat') {
        const s = text(m.text, 120);
        if (s) cast(p.room, { t: 'chat', id: p.id, text: s });
      }
    });
    ws.on('close', () => {
      clients.delete(ws);
      const p = client.player;
      if (!p) return;
      p.room.players.delete(p.id);
      cast(p.room, { t: 'leave', id: p.id });
      if (!p.room.players.size) rooms.delete(p.room.code);
    });
  });
  const refill = setInterval(() => { for (const c of clients.values()) c.budget = 100; }, 1000);
  const heartbeat = setInterval(() => {
    for (const [ws, c] of clients) {
      if (!c.alive) { ws.terminate(); continue; }
      c.alive = false; ws.ping();
    }
  }, 15000);
  server.on('close', () => { clearInterval(refill); clearInterval(heartbeat); });
  return server;
}
