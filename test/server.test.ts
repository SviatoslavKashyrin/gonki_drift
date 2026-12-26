import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createApp } from '../server/app.ts';
import { MAX_PLAYERS, STATE_LEN, type ServerMessage, type Welcome } from '../src/shared/protocol.ts';

let server: http.Server, port = 0;
const open = new Set<WebSocket>();
beforeAll(async () => {
  server = await createApp();
  await new Promise<void>(ok => { server.listen(0, ok); });
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  for (const ws of open) ws.terminate();
  await new Promise(ok => { server.close(ok); });
});

/** Игрок, который помнит все сообщения и умеет ждать нужное. */
async function player() {
  const ws = new WebSocket(`ws://localhost:${port}/ws`), log: ServerMessage[] = [];
  let wake = () => {};
  open.add(ws);
  ws.on('message', raw => { log.push(JSON.parse(raw.toString())); wake(); });
  await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail); });
  const next = async <T extends ServerMessage['t']>(t: T) => {
    for (;;) {
      const i = log.findIndex(m => m.t === t);
      if (i >= 0) return log.splice(i, 1)[0] as Extract<ServerMessage, { t: T }>;
      await new Promise<void>(ok => { wake = ok; });
    }
  };
  const send = (m: unknown) => ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  const join = (m: object = {}): Promise<Welcome> => { send({ t: 'join', name: 'Тест', car: 'ae86', color: '#f0b429', map: 'arena', room: '', ...m }); return next('welcome'); };
  /** Всё отправленное раньше уже обработано: сервер отвечает по порядку. */
  const settle = async () => { send({ t: 'ping', c: 1 }); await next('pong'); };
  return { ws, log, next, send, join, settle };
}

test('второй игрок попадает в ту же комнату, и оба знают друг о друге', async () => {
  const a = await player(), b = await player();
  const wa = await a.join({ name: 'Аня' }), wb = await b.join({ name: 'Боря', room: wa.room.toLowerCase(), map: 'ring' });
  expect(wa.room).toMatch(/^[A-Z0-9]{4}$/);
  expect(wb).toMatchObject({ room: wa.room, map: 'arena', slot: 1, players: [{ id: wa.id, name: 'Аня', car: 'ae86' }] });
  expect((await a.next('join')).p).toMatchObject({ id: wb.id, name: 'Боря' });
  b.ws.close();
  expect((await a.next('leave')).id).toBe(wb.id);
});

test('состояние получают только соседи по комнате, испорченное отбрасывается', async () => {
  const a = await player(), b = await player(), stranger = await player();
  const { room, id } = await a.join();
  await b.join({ room }); await stranger.join();
  a.send({ t: 's', d: [1, 2] });
  a.send({ t: 's', d: Array(STATE_LEN).fill('x') });
  a.send('не json'); a.send('null');
  const good = Array.from({ length: STATE_LEN }, (_, i) => i + 1);
  a.send({ t: 's', d: good });
  expect(await b.next('s')).toEqual({ t: 's', id, d: good });
  await a.settle(); await stranger.settle();
  expect(a.log.filter(m => m.t === 's')).toEqual([]);
  expect(stranger.log.filter(m => m.t === 's')).toEqual([]);
});

test('неизвестные машина, цвет и трасса заменяются, имя и чат очищаются', async () => {
  const a = await player(), b = await player();
  const w = await a.join({ car: 'toString', color: 'red', map: '__proto__', name: ' \u0007 ' });
  expect(w.map).toBe('ring');
  const { players } = await b.join({ room: w.room });
  expect(players[0]).toMatchObject({ name: 'Гонщик', car: 'e30', color: '#e4572e' });
  a.send({ t: 'chat', text: '  при\u0000вет ' + 'а'.repeat(500) });
  const { text } = await b.next('chat');
  expect(text.startsWith('привет')).toBe(true);
  expect(text).toHaveLength(120);
});

test('девятый игрок получает отказ', async () => {
  const first = await player(), { room } = await first.join();
  for (let i = 1; i < MAX_PLAYERS; i++) await (await player()).join({ room });
  const extra = await player();
  extra.send({ t: 'join', room });
  await extra.next('full');
});

test('файлы вне сборки не отдаются', async () => {
  for (const path of ['/../package.json', '/..%2fpackage.json', '/%2e%2e%5cpackage.json', '/server/app.ts', '/%']) {
    const status = await new Promise((ok, fail) => { http.get({ port, path }, r => { r.resume(); ok(r.statusCode); }).on('error', fail); });
    expect(status, path).toBe(404);
  }
});
