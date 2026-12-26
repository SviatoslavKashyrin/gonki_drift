import { expect, test } from 'vitest';
import { ENGINES, LOOP_RMS, renderLoop, steps } from '../src/client/engines.ts';

const RATE = 24000;
/** Доля резких перепадов: чем больше, тем ярче звук. */
const bright = (w: Float32Array) => Math.sqrt(w.reduce((s, v, i) => s + (v - w[(i || w.length) - 1]) ** 2, 0) / w.length) / LOOP_RMS;

for (const [id, e] of Object.entries(ENGINES)) test(`${id}: записи мотора зацикливаются без щелчка, под газом звук ярче`, () => {
  const rpms = steps(e);
  expect(rpms[0]).toBeCloseTo(e.idle); expect(rpms.at(-1)).toBeCloseTo(e.redline);
  for (const rpm of rpms) {
    const [off, on] = [0, 1].map(load => renderLoop(e, rpm, load, RATE));
    for (const w of [off, on]) {
      let step = 0, peak = 0, sum = 0;
      for (let i = 1; i < w.length; i++) step = Math.max(step, Math.abs(w[i] - w[i - 1]));
      for (const v of w) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
      expect(Math.abs(w[0] - w[w.length - 1])).toBeLessThanOrEqual(step * 1.05); // шов не резче самого звука
      expect(Math.sqrt(sum / w.length)).toBeCloseTo(LOOP_RMS, 3);
      expect(peak).toBeLessThan(1);
    }
    expect(bright(on)).toBeGreaterThan(bright(off));
  }
});
