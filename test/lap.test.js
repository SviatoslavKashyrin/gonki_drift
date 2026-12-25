import test from 'node:test';
import assert from 'node:assert/strict';
import { CarPhysics } from '../public/js/physics.js';
import { DriftScore } from '../public/js/score.js';
import { CARS } from '../public/js/cars.js';
import { Track } from '../public/js/track.js';

// Бот с «клавиатурным» управлением: срывает машину ручником перед поворотом и держит занос.
for (const [id, spec] of Object.entries(CARS)) test(`${id}: круг с дрифтом проезжаем`, () => {
  const t = new Track('ring'), c = new CarPhysics(spec), sc = new DriftScore(), s = t.slot(0);
  c.reset(s.x, s.z, s.yaw);
  let done = 0, last = t.nearest(c.x, c.z).i, time = 0, hits = 0, drift = 0, wasHit = 0;
  while (done < t.n && time < 180) {
    const i = t.nearest(c.x, c.z).i, v = c.speed;
    let d = i - last; if (d < -t.n / 2) d += t.n; if (d > t.n / 2) d -= t.n; done += d; last = i;
    const p = t.pts[(i + Math.round(4 + v * 0.35)) % t.n];
    const dir = v > 3 ? Math.atan2(c.vx, c.vz) : c.yaw, to = Math.atan2(p.x - c.x, p.z - c.z);
    const e = Math.atan2(Math.sin(to - dir), Math.cos(to - dir));
    let k = 0; for (let q = 0; q < 6 + v * 0.7; q++) k = Math.max(k, Math.abs(t.pts[(i + q) % t.n].k));
    const vmax = Math.min(28, Math.sqrt(6.5 / Math.max(k, 1e-3))), here = Math.abs(t.pts[(i + 3) % t.n].k) > 0.018;
    c.step(1 / 120, {
      steer: Math.max(-1, Math.min(1, e * 4)), throttle: v < vmax ? 1 : 0, brake: v > vmax + 2 ? 0.7 : 0,
      handbrake: here && Math.abs(c.slipAngle) < 0.2 && v > 10 ? 1 : 0,
    }, t);
    sc.update(1 / 120, c, true, []); if (sc.drifting) drift += 1 / 120;
    if (c.hit > wasHit + 0.1) hits++; wasHit = c.hit; time += 1 / 120;
  }
  console.log(id, 'круг', time.toFixed(1), 'с; в заносе', drift.toFixed(1), 'с; ударов', hits, '; очки', Math.round(sc.total));
  assert.ok(done >= t.n, 'круг пройден'); assert.ok(drift > 5); assert.ok(sc.total > 500);
});

test('столкновение толкает машину и не создаёт энергию', () => {
  const c = new CarPhysics(CARS.ronin); c.vz = 10;
  const o = { x: 0, z: 4.2, yaw: 0, vx: 0, vz: 0, len: 4.4, wid: 1.74 };
  c.collide(o); assert.ok(c.vz < 10 && c.vz > 0); assert.ok(c.z < 0);
});
