// Моторы машин. Звук не играется генератором, а рассчитывается как запись: вспышки в цилиндрах дают толчки газа,
// толчки идут по выпускной трубе, отражаются от её конца и проходят через глушитель. Из таких записей
// на разных оборотах, под газом и без него, игра собирает голос машины (см. audio.ts).
import type { CarId } from '../shared/cars.ts';

export interface Engine {
  idle: number;
  redline: number;
  /** Вспышки за цикл: [момент 0..1, сила]. Неравный шаг и разная сила дают рокот на низах. */
  fires: [number, number][];
  /** Опоздание толчка каждого цилиндра в коллекторе, мс: патрубки разной длины. */
  header: number[];
  /** Длина выпускной трубы, м, и доля волны, которая отражается обратно. */
  pipe: number; echo: number;
  /** Глушитель пропускает до такой частоты, Гц: без газа и под полным газом. */
  tone: [number, number];
  /** Резонансы трубы и кузова: [частота, усиление дБ, добротность]. */
  body: [number, number, number][];
  /** Шипение газа и шум впуска, 0..1. */
  rasp: number; intake: number;
  /** Хлопки при сбросе газа, 0..1. */
  pops: number;
  /** Выравнивание громкости между машинами. */
  level: number;
}
const even = (n: number, power: number[]): [number, number][] => Array.from({ length: n }, (_, i) => [i / n, power[i % power.length]]);

export const ENGINES: Record<CarId, Engine> = {
  // Рядная шестёрка: ровный, плотный, чуть хрипловатый голос
  e30: {
    idle: 850, redline: 7200, fires: even(6, [1, .93, .97, .9, .98, .94]), header: [0, .25, .1, .35, .15, .3],
    pipe: 2.6, echo: .55, tone: [800, 3600], body: [[130, 3, 1], [380, 6, 1.1], [950, 6, 1.2]], rasp: .28, intake: .3, pops: .35, level: 1,
  },
  // Маленькая четвёрка с открытым впуском: суше, выше, с рычанием на верхах
  ae86: {
    idle: 950, redline: 7800, fires: even(4, [1, .9, .96, .88]), header: [0, .5, .2, .6],
    pipe: 2.1, echo: .5, tone: [900, 4300], body: [[170, 3, 1], [520, 6, 1.1], [1300, 6, 1.2]], rasp: .34, intake: .5, pops: .5, level: 1,
  },
  // V6 с неравными вспышками 90/150 градусов: низкий, с мягким перекатом
  delorean: {
    idle: 800, redline: 6800, fires: [0, 90, 240, 330, 480, 570].map((d, i) => [d / 720, i % 2 ? .84 : 1]), header: [0, .7, .1, .8, .2, .75],
    pipe: 2.9, echo: .58, tone: [650, 2700], body: [[110, 3, 1], [290, 6, 1.1], [720, 5, 1.2]], rasp: .22, intake: .22, pops: .2, level: 1.05,
  },
};

/** Громкость всех записей одинаковая, силу звука задаёт игра. */
export const LOOP_RMS = .2;
const EXHAUST_GAS = 480; // скорость звука в горячем газе, м/с

type Filter = (x: number) => number;
const biquad = (b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): Filter => {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => { const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
};
const lowpass = (f: number, q: number, sr: number) => { const w = 2 * Math.PI * Math.min(f, sr * .45) / sr, c = Math.cos(w), a = Math.sin(w) / 2 / q; return biquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a); };
const highpass = (f: number, q: number, sr: number) => { const w = 2 * Math.PI * f / sr, c = Math.cos(w), a = Math.sin(w) / 2 / q; return biquad((1 + c) / 2, -1 - c, (1 + c) / 2, 1 + a, -2 * c, 1 - a); };
const peak = (f: number, db: number, q: number, sr: number) => { const A = 10 ** (db / 40), w = 2 * Math.PI * f / sr, c = Math.cos(w), a = Math.sin(w) / 2 / q; return biquad(1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A); };

/**
 * Запись мотора на постоянных оборотах, около секунды, зацикливается без щелчка.
 * load: 0 = газ закрыт, 1 = полный газ. Чистая функция: одинаковые данные дают одинаковый звук.
 */
export function renderLoop(e: Engine, rpm: number, load: number, sr: number): Float32Array<ArrayBuffer> {
  const cycles = Math.max(8, Math.round(rpm / 120)), M = Math.round(cycles * 120 / rpm * sr), per = M / cycles, revs = rpm / e.redline;
  let seed = Math.round(rpm) * 2 + (load > .5 ? 1 : 0);
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

  // Толчки: крутой фронт при открытии клапана, затем поршень мягко выталкивает остаток. Каждая вспышка чуть своя
  const flow = new Float32Array(M), rise = (.00075 - .0004 * load) * sr, push = per * .05, loose = .16 - .1 * load;
  for (let c = 0; c < cycles; c++) e.fires.forEach(([at, power], k) => {
    const t0 = (c + at + (rnd() - .5) * .006) * per + e.header[k] * sr / 1000, amp = power * (1 + (rnd() - .5) * loose * 2), from = Math.ceil(t0);
    const end = Math.ceil(Math.max(rise * 10, push * 6));
    for (let j = 0; j < end; j++) {
      const t = from + j - t0, a = t / rise, b = t / push;
      flow[(from + j) % M] += amp * (a * Math.exp(1 - a) * (.45 + .55 * load) + b * Math.exp(1 - b) * .3);
    }
  });
  let mean = 0; for (const v of flow) mean += v / M;

  // Труба: волна доходит до открытого конца и возвращается перевёрнутой, теряя верха
  const D = Math.round(2 * e.pipe / EXHAUST_GAS * sr), pipe = new Float32Array(D), dull = 1 - Math.exp(-2 * Math.PI * 900 / sr);
  const cutoff = e.tone[0] + (e.tone[1] - e.tone[0]) * (load * .75 + revs * .25);
  const chain = [highpass(80, .6, sr), ...e.body.map(([f, db, q]) => peak(f, db, q, sr)), lowpass(cutoff, .6, sr)];
  const gasTone = lowpass(1600 + 1800 * load, .6, sr), air = [highpass(260, .7, sr), lowpass(900 + 1400 * revs, .8, sr)];
  const hiss = Float32Array.from({ length: M }, () => rnd() * 2 - 1), draw = Float32Array.from({ length: M }, () => rnd() * 2 - 1);
  const out = new Float32Array(M);
  let back = 0;
  for (let i = M - Math.round(sr * .25); i < 2 * M; i++) { // первые четверть секунды разгоняют трубу и фильтры и не записываются
    const n = i % M, x = flow[n] - mean, wave = x + gasTone(hiss[n]) * flow[n] * e.rasp * (.35 + .65 * load);
    back += (pipe[i % D] - back) * dull;
    const y = wave - e.echo * back; pipe[i % D] = y;
    const suck = air[1](air[0](draw[n])) * (.4 + .6 * Math.min(1.5, flow[(n + Math.round(per / 4)) % M])) * e.intake * load * (.3 + .7 * revs);
    let s = y; for (const f of chain) s = f(s);
    if (i >= M) out[n] = s + suck;
  }
  let sum = 0; for (const v of out) sum += v * v / M;
  // Мягкое насыщение скругляет пики, как это делает микрофон рядом с выхлопом
  const drive = (.5 + .35 * load) / Math.sqrt(sum || 1); sum = 0;
  for (let i = 0; i < M; i++) { out[i] = Math.tanh(out[i] * drive); sum += out[i] ** 2 / M; }
  const k = LOOP_RMS / Math.sqrt(sum || 1); for (let i = 0; i < M; i++) out[i] *= k;
  return out;
}

/** Обороты, на которых сделаны записи: шаг не больше полутора раз, иначе голос «мультяшный». */
export function steps(e: Engine) {
  const n = Math.ceil(Math.log(e.redline / e.idle) / Math.log(1.5)), k = (e.redline / e.idle) ** (1 / n);
  return Array.from({ length: n + 1 }, (_, i) => e.idle * k ** i);
}
