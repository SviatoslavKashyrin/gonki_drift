// Раздаёт игру и пересылает состояние машин между игроками одной комнаты.
import http from 'node:http';
import { exec } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { CARS, COLORS } from './public/js/cars.js';
import { MAPS } from './public/js/track.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYERS = 8, STATE_LEN = 17;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const MOUNTS = [['/vendor/three/', 'node_modules/three/build'], ['/vendor/addons/', 'node_modules/three/examples/jsm'], ['/', 'public']];

const server = http.createServer(async (req, res) => {
  try {
    let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') url = '/index.html';
    const [prefix, dir] = MOUNTS.find(([p]) => url.startsWith(p));
    const base = path.join(ROOT, dir), file = path.join(base, url.slice(prefix.length));
    if (!file.startsWith(base + path.sep)) throw new Error('outside');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': `${MIME[path.extname(file)] || 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

const rooms = new Map(); // код -> { map, players: Map<id, player> }
let nextId = 1;
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
const cast = (room, m, except) => {
  const s = JSON.stringify(m);
  for (const p of room.players.values()) if (p.id !== except && p.ws.readyState === 1) p.ws.send(s);
};
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const pick = (obj, k, def) => (Object.hasOwn(obj, k) ? k : def);
const pub = p => ({ id: p.id, name: p.name, car: p.car, color: p.color });

function newCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let c;
  do c = Array.from({ length: 4 }, () => abc[Math.floor(Math.random() * abc.length)]).join(''); while (rooms.has(c));
  return c;
}

function join(ws, m) {
  const code = text(m.room, 8).toUpperCase().replace(/[^A-Z0-9]/g, '') || newCode();
  let room = rooms.get(code);
  if (!room) rooms.set(code, room = { code, map: pick(MAPS, m.map, 'ring'), players: new Map() });
  if (room.players.size >= MAX_PLAYERS) { send(ws, { t: 'full' }); return ws.close(); }
  const used = new Set([...room.players.values()].map(p => p.slot));
  let slot = 0; while (used.has(slot)) slot++;
  const p = {
    id: nextId++, ws, room, slot, name: text(m.name, 16) || 'Гонщик',
    car: pick(CARS, m.car, 'ronin'), color: COLORS.includes(m.color) ? m.color : COLORS[0],
  };
  ws.player = p;
  send(ws, { t: 'welcome', id: p.id, room: code, map: room.map, slot, players: [...room.players.values()].map(pub) });
  room.players.set(p.id, p);
  cast(room, { t: 'join', p: pub(p) }, p.id);
}

wss.on('connection', ws => {
  ws.alive = true; ws.budget = 100;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', raw => {
    if (ws.budget-- <= 0) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const p = ws.player;
    if (m.t === 'ping') return send(ws, { t: 'pong', c: Number(m.c) || 0 });
    if (!p) { if (m.t === 'join') join(ws, m); return; }
    if (m.t === 's' && Array.isArray(m.d) && m.d.length === STATE_LEN && m.d.every(Number.isFinite)) {
      cast(p.room, { t: 's', id: p.id, d: m.d }, p.id);
    } else if (m.t === 'chat') {
      const s = text(m.text, 120);
      if (s) cast(p.room, { t: 'chat', id: p.id, text: s });
    }
  });
  ws.on('close', () => {
    const p = ws.player;
    if (!p) return;
    p.room.players.delete(p.id);
    cast(p.room, { t: 'leave', id: p.id });
    if (!p.room.players.size) rooms.delete(p.room.code);
  });
});
setInterval(() => { for (const ws of wss.clients) ws.budget = 100; }, 1000);
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 15000);

const busy = e => {
  console.error(e.code === 'EADDRINUSE' ? `Порт ${PORT} занят. Закрой старое окно сервера или задай другой порт через PORT.` : e);
  process.exit(1);
};
server.on('error', busy); wss.on('error', busy);
server.listen(PORT, () => {
  console.log(`\n  Игра запущена\n\n  На этом компьютере:   http://localhost:${PORT}`);
  for (const list of Object.values(networkInterfaces())) for (const i of list) {
    if (i.family === 'IPv4' && !i.internal) console.log(`  Друзьям в той же сети: http://${i.address}:${PORT}`);
  }
  console.log('\n  Остановить: Ctrl+C\n');
  if (process.argv.includes('--open') && process.platform === 'win32') exec(`start "" http://localhost:${PORT}`);
});
