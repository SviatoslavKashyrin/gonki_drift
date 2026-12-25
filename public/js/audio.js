// Звук синтезируется на лету: мотор из гармоник частоты вспышек, визг шин из шума.
export class CarAudio {
  constructor(ctx, out) {
    this.ctx = ctx;
    this.gain = ctx.createGain(); this.gain.gain.value = 0; this.gain.connect(out);
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 1.2;
    const shape = ctx.createWaveShaper();
    shape.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 2.5));
    this.lp.connect(shape); shape.connect(this.gain);
    this.osc = [[0.5, 0.5, 'sawtooth'], [1, 0.45, 'sawtooth'], [1.505, 0.16, 'square'], [2, 0.14, 'sawtooth']].map(([k, g, type]) => {
      const o = ctx.createOscillator(), a = ctx.createGain();
      o.type = type; a.gain.value = g; o.connect(a); a.connect(this.lp); o.start();
      return { o, k };
    });
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = ctx.createBufferSource(); this.noise.buffer = buf; this.noise.loop = true;
    this.bp = ctx.createBiquadFilter(); this.bp.type = 'bandpass'; this.bp.Q.value = 5;
    this.sq = ctx.createGain(); this.sq.gain.value = 0;
    this.noise.connect(this.bp); this.bp.connect(this.sq); this.sq.connect(out); this.noise.start();
  }
  update(rpm, throttle, slide, dist = 0) {
    const t = this.ctx.currentTime, near = 1 / (1 + (dist / 14) ** 2), f = Math.max(rpm, 600) / 30;
    for (const { o, k } of this.osc) o.frequency.setTargetAtTime(f * k, t, 0.02);
    this.lp.frequency.setTargetAtTime(250 + rpm * (0.12 + throttle * 0.32), t, 0.04);
    this.gain.gain.setTargetAtTime((0.05 + throttle * 0.09 + rpm / 9000 * 0.05) * near, t, 0.04);
    this.bp.frequency.setTargetAtTime(750 + Math.min(slide, 25) * 22, t, 0.08);
    this.sq.gain.setTargetAtTime(Math.min(1, slide / 14) * 0.42 * near, t, 0.07);
  }
  stop() { for (const { o } of this.osc) o.stop(); this.noise.stop(); this.gain.disconnect(); this.sq.disconnect(); }
}
export function thump(ctx, out, power) {
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
  o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.2);
  g.gain.setValueAtTime(0.6 * power, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
  o.connect(g); g.connect(out); o.start(); o.stop(t + 0.3);
}
