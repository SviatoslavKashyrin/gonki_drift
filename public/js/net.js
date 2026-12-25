// Сеть: своё состояние уходит 30 раз в секунду, чужие машины предсказываются вперёд на задержку сети.
export class Net {
  constructor() { this.handlers = {}; this.ping = 0; }
  on(type, fn) { this.handlers[type] = fn; }
  connect(hello) {
    return new Promise((ok, fail) => {
      const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.onopen = () => { this.send({ t: 'join', ...hello }); this.beat(); this.timer = setInterval(() => this.beat(), 2000); };
      ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.t === 'welcome') { this.joined = true; ok(m); }
        else if (m.t === 'full') fail(new Error('В комнате уже 8 игроков. Создай новую.'));
        else if (m.t === 'pong') { const p = performance.now() - m.c; this.ping = this.ping ? this.ping * 0.7 + p * 0.3 : p; }
        else this.handlers[m.t]?.(m);
      };
      ws.onclose = () => {
        clearInterval(this.timer);
        fail(new Error('Сервер не отвечает. Проверь, что он запущен.'));
        if (this.joined) this.handlers.lost?.();
      };
    });
  }
  beat() { this.send({ t: 'ping', c: performance.now() }); }
  send(m) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
}

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export function packState(c, score, net, drifting, combo) {
  const q = (v, k = 1000) => Math.round(v * k) / k;
  return [Math.round(performance.now()), q(c.x), q(c.z), q(c.yaw % (2 * Math.PI)), q(c.vx), q(c.vz), q(c.r), q(c.steer),
    q((c.wheels[2].w + c.wheels[3].w) / 2), Math.round(c.rpm), q(c.throttle, 100), q(Math.max(c.wheels[2].slide, c.wheels[3].slide), 10),
    Math.round(score), Math.round(net.ping), drifting ? 1 : 0, c.brake > 0.1 ? 1 : 0, Math.round(combo)];
}

export class Remote {
  constructor(info, spec) {
    Object.assign(this, info, { spec, len: spec.len, wid: spec.wid, ready: false, x: 0, z: 0, yaw: 0, vx: 0, vz: 0, r: 0, steer: 0, ww: 0, rpm: 900, throttle: 0, slide: 0, score: 0, roll: 0, pitch: 0, err: [0, 0, 0] });
  }
  push(d, ping) {
    const now = performance.now();
    this.offset = this.offset === undefined ? now - d[0] : Math.min(this.offset + 0.05, now - d[0]);
    const s = { t: d[0], x: d[1], z: d[2], yaw: d[3], vx: d[4], vz: d[5], r: d[6], ax: 0, az: 0 };
    const p = this.s;
    if (p && s.t > p.t && s.t - p.t < 200) {
      const h = (s.t - p.t) / 1000, lim = v => Math.max(-12, Math.min(12, v));
      s.ax = lim((s.vx - p.vx) / h) * 0.5 + p.ax * 0.5; s.az = lim((s.vz - p.vz) / h) * 0.5 + p.az * 0.5;
    }
    this.s = s; this.lat = Math.min(200, (d[13] + ping) / 2);
    [, , , , , , , this.steer, this.ww, this.rpm, this.throttle, this.slide, this.score, , this.drifting, this.braking] = d;
    if (this.ready) {
      const n = this.predict(now), e = [this.x - n.x, this.z - n.z, wrap(this.yaw - n.yaw)];
      this.err = Math.hypot(e[0], e[1]) > 8 ? [0, 0, 0] : e;
    }
    this.ready = true;
  }
  predict(now) {
    const s = this.s, h = Math.max(0, Math.min(0.25, (now - this.offset - s.t + this.lat) / 1000));
    return { x: s.x + s.vx * h + s.ax * h * h / 2, z: s.z + s.vz * h + s.az * h * h / 2, yaw: s.yaw + s.r * h };
  }
  update(dt) {
    if (!this.ready) return;
    const n = this.predict(performance.now()), k = Math.exp(-9 * dt), s = this.s;
    this.err = this.err.map(e => e * k);
    this.x = n.x + this.err[0]; this.z = n.z + this.err[1]; this.yaw = n.yaw + this.err[2];
    this.vx = s.vx; this.vz = s.vz; this.r = s.r;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), g = Math.min(1, dt * 8);
    this.roll += ((s.ax * cy - s.az * sy) * 0.0065 - this.roll) * g;
    this.pitch += (-(s.ax * sy + s.az * cy) * 0.0045 - this.pitch) * g;
  }
}
