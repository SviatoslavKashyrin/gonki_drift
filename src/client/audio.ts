// Звук машин: записи мотора, рассчитанные в engines.ts, смешиваются по оборотам и газу; шины и хлопки из шума.
import type { CarId } from '../shared/cars.ts';
import { ENGINES, renderLoop, steps, type Engine } from './engines.ts';

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext) {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, buf);
  }
  return buf;
}

/** Громкость в процентах. */
export interface Volume { all: number; engine: number; tyres: number }
export const FULL_VOLUME: Volume = { all: 100, engine: 100, tyres: 100 };

/** Общий выход игры: моторы и шины с ударами идут отдельными каналами. */
export class Mixer {
  readonly ctx = new AudioContext();
  readonly engine = this.ctx.createGain();
  readonly tyres = this.ctx.createGain();
  private readonly master = this.ctx.createGain();

  constructor(v: Volume, muted: boolean) {
    this.engine.connect(this.master); this.tyres.connect(this.master);
    this.master.connect(this.ctx.createDynamicsCompressor()).connect(this.ctx.destination);
    // Короткий отзвук от земли и стен: без него моторы звучат как в пустоте
    const sr = this.ctx.sampleRate, room = this.ctx.createConvolver(), wet = this.ctx.createGain(), tail = this.ctx.createBuffer(2, Math.round(sr * .45), sr);
    for (let c = 0; c < 2; c++) {
      const d = tail.getChannelData(c); let low = 0;
      for (let i = 0; i < d.length; i++) { low += (Math.random() * 2 - 1 - low) * .3; d[i] = low * Math.exp(-i / sr / .09); }
    }
    room.buffer = tail; wet.gain.value = .22; this.engine.connect(room); this.tyres.connect(room); room.connect(wet); wet.connect(this.master);
    this.set(v, muted);
  }

  set(v: Volume, muted: boolean) {
    const gain = (p: number) => (p / 100) ** 2; // квадрат: на слух ползунок меняет громкость ровнее
    this.master.gain.value = muted ? 0 : .7 * gain(v.all);
    this.engine.gain.value = gain(v.engine); this.tyres.gain.value = gain(v.tyres);
  }
}

interface Bank { rpm: number[]; on: AudioBuffer[]; off: AudioBuffer[] }
/** Выше 11 кГц у выхлопа ничего нет, а считать вдвое быстрее. */
const RATE = 24000;
const banks = new Map<CarId, Bank>();
/** Записи мотора общие для всех машин одной модели. */
function* record(id: CarId): Generator<void, Bank> {
  const e = ENGINES[id], b: Bank = { rpm: steps(e), on: [], off: [] };
  for (const r of b.rpm) for (const [load, list] of [[1, b.on], [0, b.off]] as const) {
    const wave = renderLoop(e, r, load, RATE), buf = new AudioBuffer({ length: wave.length, sampleRate: RATE });
    buf.copyToChannel(wave, 0); list.push(buf); yield;
  }
  banks.set(id, b); return b;
}
function bank(id: CarId): Bank {
  const ready = banks.get(id); if (ready) return ready;
  const job = record(id); for (;;) { const step = job.next(); if (step.done) return step.value; }
}
/** Готовит записи понемногу, пока игрок в меню: первой выбранную машину. */
export async function prepareEngines(first: CarId) {
  for (const id of new Set([first, ...Object.keys(ENGINES) as CarId[]])) {
    if (banks.has(id)) continue;
    for (const _ of record(id)) { void _; await new Promise(ok => { setTimeout(ok, 30); }); }
  }
}

export class CarAudio {
  readonly ctx: BaseAudioContext;
  readonly engine: Engine;
  private readonly out: AudioNode;
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly layers: { rpm: number; load: number; src: AudioBufferSourceNode; g: GainNode }[] = [];
  private readonly gain: GainNode;
  private readonly far: BiquadFilterNode;
  private readonly tyres: GainNode;
  private readonly screech: GainNode;
  private readonly squeal: BiquadFilterNode[];
  private readonly scrub: GainNode;
  private readonly snow: boolean;
  private load = 0;
  private wasThrottle = 0;
  private popUntil = 0;
  private nextPop = 0;

  /** snow: на снегу шины не визжат, а шуршат. */
  constructor(ctx: BaseAudioContext, out: AudioNode, id: CarId, tyres = out, snow = false) {
    this.ctx = ctx; this.out = out; this.snow = snow;
    const e = this.engine = ENGINES[id], b = bank(id);
    // Мотор: записи соседних оборотов плавно сменяют друг друга; вдали верха глохнут
    this.gain = ctx.createGain(); this.gain.gain.value = 0;
    this.far = ctx.createBiquadFilter(); this.far.type = 'lowpass'; this.far.frequency.value = 12000; this.far.Q.value = .5;
    this.gain.connect(this.far); this.far.connect(out);
    for (const [load, list] of [[1, b.on], [0, b.off]] as const) list.forEach((buffer, i) => {
      const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = buffer; src.loop = true; g.gain.value = 0;
      src.playbackRate.value = e.idle / b.rpm[i];
      src.connect(g); g.connect(this.gain); this.layers.push({ rpm: b.rpm[i], load, src, g }); this.sources.push(src);
    });

    // Шины: низкое шуршание резины и два близких тона визга
    const hiss = ctx.createBufferSource(); hiss.buffer = noise(ctx); hiss.loop = true; this.sources.push(hiss);
    this.tyres = ctx.createGain(); this.tyres.connect(tyres);
    this.scrub = ctx.createGain(); this.screech = ctx.createGain(); this.scrub.gain.value = this.screech.gain.value = 0;
    const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = snow ? 1500 : 480; low.Q.value = .5;
    hiss.connect(low); low.connect(this.scrub); this.scrub.connect(this.tyres);
    this.squeal = [14, 10].map(q => { const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q; hiss.connect(f); f.connect(this.screech); return f; });
    this.screech.connect(this.tyres);
    for (const s of this.sources) s.start();
  }

  update(rpm: number, throttle: number, slide: number, dist = 0) {
    const t = this.ctx.currentTime, e = this.engine, near = 1 / (1 + (dist / 14) ** 2), revs = Math.min(1.1, rpm / e.redline);
    this.load += (throttle - this.load) * .22;
    const turn = Math.max(rpm, e.idle * .85) * (1 + (Math.random() - .5) * .012 * (1 - Math.min(1, revs * 2))); // холостые чуть плавают
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i], n = this.layers.length / 2, k = i % n, prev = this.layers[k - 1]?.rpm, next = k < n - 1 ? this.layers[k + 1].rpm : undefined;
      let w = 1;
      if (turn < l.rpm && prev) w = 1 - Math.log(l.rpm / turn) / Math.log(l.rpm / prev);
      if (turn > l.rpm && next) w = 1 - Math.log(turn / l.rpm) / Math.log(next / l.rpm);
      // Корень держит громкость ровной, пока одна запись сменяет другую
      l.g.gain.setTargetAtTime(Math.sqrt(Math.max(0, w) * (l.load ? this.load : 1 - this.load)), t, .025);
      l.src.playbackRate.setTargetAtTime(turn / l.rpm, t, .025);
    }
    this.gain.gain.setTargetAtTime((.3 + this.load * .38 + revs * .3) * e.level * near, t, .04);
    this.far.frequency.setTargetAtTime(12000 / (1 + (dist / 25) ** 2), t, .1);

    // Отстрелы: газ закрыт на высоких оборотах, остатки смеси догорают в трубе
    if (this.wasThrottle > .5 && throttle <= .5 && revs > .55) { this.popUntil = t + .2 + e.pops * .5; this.nextPop = t + .06; }
    if (throttle > .5) this.popUntil = 0;
    if (t < this.popUntil && t >= this.nextPop) {
      this.nextPop = t + .06 + Math.random() * .16;
      if (Math.random() < e.pops) this.pop(t, (.16 + Math.random() * .2) * near);
    }
    this.wasThrottle = throttle;

    const s = Math.min(1, slide / 14), wobble = Math.sin(t * 9) * 14 + Math.sin(t * 23) * 8;
    this.squeal.forEach((f, i) => f.frequency.setTargetAtTime((i ? 1180 : 760) + Math.min(slide, 25) * 9 + wobble * (i + 1), t, .06));
    this.screech.gain.setTargetAtTime(this.snow ? 0 : s * s * .5 * near, t, .07);
    this.scrub.gain.setTargetAtTime(s * (this.snow ? .16 : .2) * near, t, .07);
  }

  /** Глухой хлопок в трубе: шум с быстро падающими верхами. */
  private pop(t: number, power: number) {
    if (power < .01) return;
    const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain(), length = .07 + Math.random() * .06;
    s.buffer = noise(this.ctx); f.type = 'lowpass'; f.Q.value = 1;
    f.frequency.setValueAtTime(1500, t); f.frequency.exponentialRampToValueAtTime(160, t + length);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(power, t + .003); g.gain.exponentialRampToValueAtTime(.001, t + length);
    s.connect(f); f.connect(g); g.connect(this.out);
    s.start(t, Math.random()); s.stop(t + length + .02);
  }

  stop() { for (const s of this.sources) s.stop(); this.far.disconnect(); this.tyres.disconnect(); }
}

export function thump(ctx: BaseAudioContext, out: AudioNode, power: number) {
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
  o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(38, t + .2);
  g.gain.setValueAtTime(.6 * power, t); g.gain.exponentialRampToValueAtTime(.001, t + .28);
  o.connect(g); g.connect(out); o.start(); o.stop(t + .3);
}
