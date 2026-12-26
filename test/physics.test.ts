import { test } from 'vitest';
import assert from 'node:assert/strict';
import { CarPhysics, type Controls } from '../src/shared/physics.ts';
import { CARS } from '../src/shared/cars.ts';
import { Track, MAPS, type MapId } from '../src/shared/track.ts';

const lot = { wall: 1e9, surface: () => ({ grip: 1, drag: 0, road: true }), nearest: () => ({ dist: 0, x: 0, z: 0 }) };
const deg = (r: number) => r * 180 / Math.PI;
const run = (car: CarPhysics, sec: number, inp: Partial<Controls> | ((t: number, car: CarPhysics) => Partial<Controls>), each?: (t: number) => void) => {
  for (let t = 0; t < sec; t += 1 / 120) {
    car.step(1 / 120, { throttle: 0, brake: 0, steer: 0, handbrake: 0, ...(typeof inp === 'function' ? inp(t, car) : inp) }, lot);
    each?.(t);
  }
};

for (const [id, spec] of Object.entries(CARS)) {
  test(`${id}: разгон, торможение, стоянка`, () => {
    const c = new CarPhysics(spec);
    run(c, 2, {});
    assert.ok(c.speed < 0.05, 'стоит на месте');
    let t100 = 0;
    run(c, 15, { throttle: 1 }, t => { if (!t100 && c.speed > 27.8) t100 = t; });
    console.log(id, '0-100:', t100.toFixed(1), 'с; через 15 с', (c.speed * 3.6).toFixed(0), 'км/ч, передача', c.gear);
    assert.ok(t100 > 3 && t100 < 9);
    const v0 = c.speed; let d = 0;
    run(c, 10, (t, c) => ({ brake: c.speed > 0.5 ? 1 : 0 }), () => { d += c.speed / 120; });
    const g = v0 * v0 / 2 / d / 9.81;
    console.log('  торможение', g.toFixed(2), 'g');
    assert.ok(g > 0.6 && g < 1.3);
  });

  test(`${id}: ручник + газ = управляемый занос`, () => {
    const c = new CarPhysics(spec);
    run(c, 20, { throttle: 1 }, () => { if (c.speed > 17) c.vx *= 0.99, c.vz *= 0.99; });
    run(c, 0.5, { steer: 1, handbrake: 1, throttle: 1 });
    let min = 999, max = -999, sum = 0, n = 0;
    run(c, 8, { steer: 0.8, throttle: 1 }, t => {
      const a = deg(c.slipAngle); if (t > 1.5) { min = Math.min(min, a); max = Math.max(max, a); sum += a; n++; }
    });
    console.log(id, 'угол', min.toFixed(0), '..', max.toFixed(0), 'средн', (sum / n).toFixed(0), 'скорость', (c.speed * 3.6).toFixed(0), 'радиус', (c.speed / Math.abs(c.r)).toFixed(0), 'об/мин', c.rpm.toFixed(0), 'пер', c.gear);
    assert.ok(min > 12 && max < 75, 'занос держится, без разворота');
    // отпустили всё: машина сама выпрямляется
    run(c, 3, {});
    console.log('  после отпускания', deg(c.slipAngle).toFixed(0));
    assert.ok(Math.abs(deg(c.slipAngle)) < 8);
  });
}

for (const id of Object.keys(MAPS) as MapId[]) {
  test(`трасса ${id}: стены не пересекают дорогу`, () => {
    const t = new Track(id);
    const rmin = 1 / Math.max(...t.pts.map(p => Math.abs(p.k)));
    let gap = Infinity;
    t.pts.forEach((p, i) => t.pts.forEach((q, j) => {
      const d = Math.abs(i - j), arc = Math.min(d, t.n - d) * t.ds;
      if (arc > 150) gap = Math.min(gap, Math.hypot(p.x - q.x, p.z - q.z));
    }));
    console.log(id, 'длина', t.length.toFixed(0), 'мин. радиус', rmin.toFixed(1), 'зазор', gap.toFixed(0));
    assert.ok(rmin > t.wall + 1);
    assert.ok(gap > 2 * t.wall);
  });
}

test('машину нельзя выбить за стену', () => {
  const t = new Track('ring'), c = new CarPhysics(CARS.delorean);
  const s = t.slot(0); c.reset(s.x, s.z, s.yaw + 1);
  for (let i = 0; i < 120 * 20; i++) c.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: 0 }, t);
  assert.ok(Number.isFinite(c.x) && t.nearest(c.x, c.z).dist < t.wall);
});

test('управление, сменённое на ходу, работает так же, как выбранное заранее', () => {
  const inp = { throttle: 1, brake: 0, steer: 0, handbrake: 0 }, turn = { ...inp, steer: 1 };
  const a = new CarPhysics(CARS.e30, { easy: true }), b = new CarPhysics(CARS.e30);
  run(a, 1, turn); a.setControl({}); a.reset(0, 0, 0); // простой режим успел настроить руль под себя
  for (const c of [a, b]) { run(c, 4, inp); run(c, 2, { ...turn, handbrake: 1 }); run(c, 2, turn); }
  assert.deepEqual([a.x, a.z, a.yaw], [b.x, b.z, b.yaw]);
});
