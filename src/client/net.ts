// Сеть: своё состояние уходит 30 раз в секунду, чужие машины предсказываются вперёд на задержку сети.
import type { CarSpec } from '../shared/cars.ts';
import type { CarPhysics } from '../shared/physics.ts';
import type { ClientMessage, Hello, PlayerInfo, ServerMessage, Welcome } from '../shared/protocol.ts';

type Handlers = { [M in ServerMessage as M['t']]?: (m: M) => void } & { lost?: () => void };

export class Net {
  handlers: Handlers = {};
  ping = 0;
  joined = false;
  ws?: WebSocket;
  timer?: ReturnType<typeof setInterval>;

  on<K extends keyof Handlers>(type: K, fn: NonNullable<Handlers[K]>) { this.handlers[type] = fn as Handlers[K]; }
  connect(hello: Hello) {
    return new Promise<Welcome>((ok, fail) => {
      const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.onopen = () => { this.send({ t: 'join', ...hello }); this.beat(); this.timer = setInterval(() => this.beat(), 2000); };
      ws.onmessage = e => {
        if (this.ws !== ws) return;
        const m: ServerMessage = JSON.parse(e.data);
        if (m.t === 'welcome') { this.joined = true; ok(m); }
        else if (m.t === 'full') fail(new Error('В комнате уже 8 игроков. Создай новую.'));
        else if (m.t === 'pong') { const p = performance.now() - m.c; this.ping = this.ping ? this.ping * 0.7 + p * 0.3 : p; }
        else (this.handlers[m.t] as ((m: ServerMessage) => void) | undefined)?.(m);
      };
      ws.onclose = () => {
        if (this.ws !== ws) return; // вышли сами или уже зашли в другую комнату
        clearInterval(this.timer);
        fail(new Error('Сервер не отвечает. Проверь, что он запущен.'));
        if (this.joined) this.handlers.lost?.();
      };
    });
  }
  /** Выход из комнаты по желанию игрока. */
  leave() { const ws = this.ws; this.ws = undefined; this.joined = false; this.ping = 0; clearInterval(this.timer); ws?.close(); }
  beat() { this.send({ t: 'ping', c: performance.now() }); }
  send(m: ClientMessage) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function packState(c: CarPhysics, score: number, net: Net, drifting: boolean, combo: number) {
  const q = (v: number, k = 1000) => Math.round(v * k) / k;
  return [Math.round(performance.now()), q(c.x), q(c.z), q(c.yaw % (2 * Math.PI)), q(c.vx), q(c.vz), q(c.r), q(c.steer),
    q((c.wheels[2].w + c.wheels[3].w) / 2), Math.round(c.rpm), q(c.throttle, 100), q(Math.max(c.wheels[2].slide, c.wheels[3].slide), 10),
    Math.round(score), Math.round(net.ping), drifting ? 1 : 0, c.brake > 0.1 ? 1 : 0, Math.round(combo)];
}

function predict(s: Snapshot, now: number, offset: number, lat: number) {
  const h = Math.max(0, Math.min(0.25, (now - offset - s.t + lat) / 1000));
  return { x: s.x + s.vx * h + s.ax * h * h / 2, z: s.z + s.vz * h + s.az * h * h / 2, yaw: s.yaw + s.r * h };
}

/** Последнее полученное состояние; t = часы отправителя. */
interface Snapshot { t: number; x: number; z: number; yaw: number; vx: number; vz: number; r: number; ax: number; az: number }

export class Remote {
  readonly id: number; readonly name: string; readonly color: string;
  readonly spec: CarSpec; readonly len: number; readonly wid: number;
  x = 0; z = 0; yaw = 0; vx = 0; vz = 0; r = 0;
  steer = 0; ww = 0; rpm = 900; throttle = 0; slide = 0; score = 0; roll = 0; pitch = 0;
  drifting = false; braking = false;
  err = [0, 0, 0];
  lat = 0;
  offset?: number;
  s?: Snapshot;

  constructor(info: PlayerInfo, spec: CarSpec) {
    this.id = info.id; this.name = info.name; this.color = info.color;
    this.spec = spec; this.len = spec.len; this.wid = spec.wid;
  }
  /** Пришло ли хоть одно состояние. */
  get ready() { return !!this.s; }
  push(d: number[], ping: number) {
    const now = performance.now();
    this.offset = this.offset === undefined ? now - d[0] : Math.min(this.offset + 0.05, now - d[0]);
    const s: Snapshot = { t: d[0], x: d[1], z: d[2], yaw: d[3], vx: d[4], vz: d[5], r: d[6], ax: 0, az: 0 };
    const p = this.s;
    if (p && s.t > p.t && s.t - p.t < 200) {
      const h = (s.t - p.t) / 1000, lim = (v: number) => Math.max(-12, Math.min(12, v));
      s.ax = lim((s.vx - p.vx) / h) * 0.5 + p.ax * 0.5; s.az = lim((s.vz - p.vz) / h) * 0.5 + p.az * 0.5;
    }
    this.s = s; this.lat = Math.min(200, (d[13] + ping) / 2);
    [, , , , , , , this.steer, this.ww, this.rpm, this.throttle, this.slide, this.score] = d;
    this.drifting = !!d[14]; this.braking = !!d[15];
    if (p) {
      const n = predict(s, now, this.offset, this.lat), e = [this.x - n.x, this.z - n.z, wrap(this.yaw - n.yaw)];
      this.err = Math.hypot(e[0], e[1]) > 8 ? [0, 0, 0] : e;
    }
  }
  update(dt: number) {
    const s = this.s;
    if (!s) return;
    const n = predict(s, performance.now(), this.offset ?? 0, this.lat), k = Math.exp(-9 * dt);
    this.err = this.err.map(e => e * k);
    this.x = n.x + this.err[0]; this.z = n.z + this.err[1]; this.yaw = n.yaw + this.err[2];
    this.vx = s.vx; this.vz = s.vz; this.r = s.r;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), g = Math.min(1, dt * 8);
    this.roll += ((s.ax * cy - s.az * sy) * 0.0065 - this.roll) * g;
    this.pitch += (-(s.ax * sy + s.az * cy) * 0.0045 - this.pitch) * g;
  }
}
