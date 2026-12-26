import { expect, test } from 'vitest';
import assert from 'node:assert/strict';
import { CarPhysics } from '../src/shared/physics.ts';
import { DriftScore } from '../src/shared/score.ts';
import { CARS, type CarSpec } from '../src/shared/cars.ts';
import { MAPS, Track, type MapId } from '../src/shared/track.ts';

// Бот с «клавиатурным» управлением: срывает машину ручником перед поворотом и держит занос.
for (const map of ['ring', 'city', 'neon', 'night'] as const) for (const [id, spec] of Object.entries(CARS)) test(`${map}, ${id}: круг с дрифтом проезжаем`, () => {
  const t = new Track(map), c = new CarPhysics(spec), sc = new DriftScore(), s = t.slot(0);
  c.reset(s.x, s.z, s.yaw);
  let done = 0, last = t.nearest(c.x, c.z).i, time = 0, hits = 0, drift = 0, wasHit = 0;
  while (done < t.n && time < 180) {
    const i = t.nearest(c.x, c.z).i, v = c.speed;
    let d = i - last; if (d < -t.n / 2) d += t.n; if (d > t.n / 2) d -= t.n; done += d; last = i;
    const p = t.pts[(i + Math.round(4 + v * 0.35)) % t.n];
    const dir = v > 3 ? Math.atan2(c.vx, c.vz) : c.yaw, to = Math.atan2(p.x - c.x, p.z - c.z);
    const e = Math.atan2(Math.sin(to - dir), Math.cos(to - dir));
    let k = 0; for (let q = 0; q < 6 + v * 0.7; q++) k = Math.max(k, Math.abs(t.pts[(i + q) % t.n].k));
    const vmax = Math.min(28, Math.sqrt(6.5 * MAPS[map].grip / Math.max(k, 1e-3))), here = Math.abs(t.pts[(i + 3) % t.n].k) > 0.018;
    c.step(1 / 120, {
      steer: Math.max(-1, Math.min(1, e * 4)), throttle: v < vmax ? 1 : 0, brake: v > vmax + 2 ? 0.7 : 0,
      handbrake: here && Math.abs(c.slipAngle) < 0.2 && v > (map === 'city' ? 7 : 10) ? 1 : 0,
    }, t);
    sc.update(1 / 120, c, true, []); if (sc.drifting) drift += 1 / 120;
    if (c.hit > wasHit + 0.1) hits++; wasHit = c.hit; time += 1 / 120;
  }
  console.log(map, id, 'круг', time.toFixed(1), 'с; в заносе', drift.toFixed(1), 'с; ударов', hits, '; очки', Math.round(sc.total));
  assert.ok(done >= t.n, 'круг пройден'); assert.ok(drift > 5); assert.ok(sc.total > (map === 'city' ? 250 : 500)); // в городе повороты тесные и медленные
});

test('столкновение толкает машину и не создаёт энергию', () => {
  const c = new CarPhysics(CARS.e30); c.vz = 10;
  const o = { x: 0, z: 4.2, yaw: 0, vx: 0, vz: 0, len: 4.4, wid: 1.74 };
  c.collide(o); assert.ok(c.vz < 10 && c.vz > 0); assert.ok(c.z < 0);
});

/** Новичок: руль только до упора, газ почти всегда в полу, пробел зажат весь поворот. */
function novice(map: MapId, spec: CarSpec, easy: boolean) {
  const t = new Track(map), c = new CarPhysics(spec, { easy }), s = t.slot(0);
  c.reset(s.x, s.z, s.yaw);
  let done = 0, last = t.nearest(c.x, c.z).i, time = 0, spins = 0, drift = 0, spun = false;
  while (done < t.n && time < 150) {
    const i = t.nearest(c.x, c.z).i, v = c.speed;
    let d = i - last; if (d < -t.n / 2) d += t.n; if (d > t.n / 2) d -= t.n; done += d; last = i;
    const p = t.pts[(i + Math.round(5 + v * 0.35)) % t.n], dir = v > 3 ? Math.atan2(c.vx, c.vz) : c.yaw, to = Math.atan2(p.x - c.x, p.z - c.z);
    const e = Math.atan2(Math.sin(to - dir), Math.cos(to - dir));
    let k = 0; for (let q = 0; q < 6 + v * 0.7; q++) k = Math.max(k, Math.abs(t.pts[(i + q) % t.n].k));
    const vmax = Math.min(28, Math.sqrt(6.5 * MAPS[map].grip / Math.max(k, 1e-3))), bend = Math.abs(t.pts[(i + 3) % t.n].k) > 0.018;
    c.step(1 / 120, { steer: Math.abs(e) > 0.06 ? Math.sign(e) : 0, throttle: v < vmax ? 1 : 0, brake: v > vmax + 2 ? 1 : 0, handbrake: bend && v > 7 ? 1 : 0 }, t);
    const a = Math.abs(c.slipAngle);
    if (a > 1.5 && v > 3 && !spun) { spins++; spun = true; } if (a < 0.5) spun = false;
    if (a > 0.2 && a < 1.5 && v > 7) drift += 1 / 120;
    time += 1 / 120;
  }
  return { lap: done >= t.n, time, spins, drift };
}
for (const map of ['ring', 'city', 'neon', 'night'] as const) for (const [id, spec] of Object.entries(CARS)) test(`${map}, ${id}: в простом режиме новичок дрифтит без разворотов`, () => {
  const easy = novice(map, spec, true), normal = novice(map, spec, false);
  const show = (r: typeof easy) => `круг ${r.lap ? r.time.toFixed(0) + ' с' : 'не пройден'}, разворотов ${r.spins}, в заносе ${r.drift.toFixed(0)} с`;
  console.log(map, id, '| простое:', show(easy), '| обычное:', show(normal));
  expect(easy.lap).toBe(true); expect(easy.spins).toBe(0); expect(easy.drift).toBeGreaterThan(5);
});

test('в простом режиме зажатый пробел не мешает уехать от стены', () => {
  const t = new Track('city'), c = new CarPhysics(CARS.ae86, { easy: true }), s = t.slot(0);
  c.reset(s.x, s.z, s.yaw);
  for (let i = 0; i < 120 * 4; i++) c.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: 1 }, t);
  expect(c.speed).toBeGreaterThan(10);
});
