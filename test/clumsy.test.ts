import { expect, test } from 'vitest';
import { CarPhysics } from '../src/shared/physics.ts';
import { CARS, type CarSpec } from '../src/shared/cars.ts';
import { MAPS, Track, type MapId } from '../src/shared/track.ts';

/** Новичок: перед поворотом тормозит, но рулит только до упора, и всё делает с опозданием в четверть секунды. */
function clumsy(map: MapId, spec: CarSpec, drift: boolean) {
  const t = new Track(map), c = new CarPhysics(spec, { easy: true }), s = t.slot(0);
  c.reset(s.x, s.z, s.yaw);
  const late: { steer: number; handbrake: number; throttle: number; brake: number }[] = [];
  let done = 0, last = t.nearest(c.x, c.z).i, time = 0, hits = 0, wasHit = 0, slide = 0;
  while (done < t.n && time < t.length * 0.13) {
    const i = t.nearest(c.x, c.z).i, v = c.speed;
    let d = i - last; if (d < -t.n / 2) d += t.n; if (d > t.n / 2) d -= t.n; done += d; last = i;
    const p = t.pts[(i + Math.round(5 + v * 0.35)) % t.n], dir = v > 3 ? Math.atan2(c.vx, c.vz) : c.yaw;
    const to = Math.atan2(p.x - c.x, p.z - c.z), e = Math.atan2(Math.sin(to - dir), Math.cos(to - dir));
    // Скорость, с которой ещё можно успеть затормозить до каждого из ближайших изгибов
    let safe = Infinity;
    for (let m = 0; m < 70; m += t.ds) safe = Math.min(safe, Math.sqrt(MAPS[map].grip * (5.5 / Math.max(Math.abs(t.pts[(i + Math.round(m / t.ds)) % t.n].k), 1e-4) + 9 * Math.max(0, m - v * 0.4))));
    late.push({ throttle: v < safe ? 1 : 0, brake: v > safe + 1 ? 0.8 : 0, steer: Math.abs(e) > 0.08 ? Math.sign(e) : 0, handbrake: drift && Math.abs(t.pts[(i + 3) % t.n].k) > 0.018 ? 1 : 0 });
    const inp = late.length > 30 ? late.shift()! : { steer: 0, handbrake: 0, throttle: 1, brake: 0 };
    c.step(1 / 120, inp, t);
    if (c.hit > wasHit + 0.05) hits++; wasHit = c.hit; time += 1 / 120;
    if (Math.abs(c.slipAngle) > 0.2 && v > 7) slide += 1 / 120;
  }
  return { lap: done >= t.n, time, hits, slide };
}

for (const map of ['ring', 'city', 'neon', 'night'] as const) for (const drift of [false, true]) test(`${map}, ${drift ? 'с заносом' : 'без заноса'}: помощник бережёт новичка от стен`, () => {
  for (const [id, spec] of Object.entries(CARS)) {
    const r = clumsy(map, spec, drift);
    console.log(map, id, `круг ${r.time.toFixed(0)} с, ударов ${r.hits}, в заносе ${r.slide.toFixed(0)} с`);
    expect(r.lap, id).toBe(true);
    expect(r.hits, id).toBeLessThanOrEqual(drift ? 6 : 1);
    if (drift) expect(r.slide, id).toBeGreaterThan(10);
  }
}, 60_000);

for (const [id, spec] of Object.entries(CARS)) test(`${id}: упёрся носом в стену, одного газа хватает, чтобы уехать`, () => {
  const t = new Track('ring'), p = t.pts[10];
  for (const turn of [-0.5, 0, 0.5]) {
    const c = new CarPhysics(spec, { easy: true });
    c.reset(p.x + p.tz * 10, p.z - p.tx * 10, Math.atan2(p.tz, -p.tx) + turn); // стоит поперёк, носом в стену
    for (let i = 0; i < 120 * 8; i++) c.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: 0 }, t);
    expect(c.speed, String(turn)).toBeGreaterThan(5);
  }
});

for (const easy of [true, false]) test(`${easy ? 'простое' : 'обычное'} управление: машина сама не тормозит перед поворотом`, () => {
  for (const map of Object.keys(MAPS) as MapId[]) {
    const t = new Track(map), c = new CarPhysics(CARS.e30, { easy }), s = t.slot(0); c.reset(s.x, s.z, s.yaw);
    for (let i = 0; i < 120 * 12; i++) { c.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: 0 }, t); expect(c.brake).toBe(0); }
  }
});
