import * as THREE from 'three';
import type { Theme } from '../shared/track.ts';

const MAX = 1400;
interface Particle { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; a: number; dust: boolean }
export class Smoke {
  i = 0;
  p: Particle[] = Array.from({ length: MAX }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, a: 0, dust: false }));
  pos = new Float32Array(MAX * 3);
  data = new Float32Array(MAX * 3);
  g = new THREE.BufferGeometry();
  mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    const g = this.g;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('data', new THREE.BufferAttribute(this.data, 3));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { h: { value: 800 }, tint: { value: new THREE.Color(1, 1, 1) }, dust: { value: new THREE.Color(.52, .43, .30) } },
      vertexShader: `attribute vec3 data; uniform float h; varying vec2 a;
        void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); a = vec2(data.y * smoothstep(.5, 3.5, -p.z), data.z);
          gl_PointSize = min(data.x * h / max(-p.z, .1), 900.); gl_Position = projectionMatrix * p; }`,
      fragmentShader: `varying vec2 a; uniform vec3 tint, dust;
        void main(){ vec2 q = gl_PointCoord - .5; float r = length(q) * 2.; if (r > 1. || a.x < .002) discard;
          float k = pow(1. - r, 1.4); vec3 c = mix(mix(vec3(.60,.57,.57), vec3(.98,.90,.82), smoothstep(.35, -.4, q.y)), dust, a.y) * tint;
          gl_FragColor = vec4(c, k * a.x);
          #include <colorspace_fragment>
        }`,
    });
    const m = new THREE.Points(g, this.mat); m.frustumCulled = false; m.renderOrder = 20; scene.add(m);
  }
  /** Новая карта: ночью дым не светится сам, в снегу вместо пыли летит снег. */
  setTheme(theme: Theme) {
    const [tint, dust] = { day: [[1, 1, 1], [.52, .43, .30]], night: [[.42, .44, .50], [.5, .42, .30]], snow: [[.36, .38, .46], [.95, .97, 1]], neon: [[.55, .34, .62], [.8, .8, .9]] }[theme];
    this.mat.uniforms.tint.value.fromArray(tint); this.mat.uniforms.dust.value.fromArray(dust);
    for (const p of this.p) p.life = 0;
  }
  emit(x: number, z: number, vx: number, vz: number, power: number, dust: boolean) {
    const p = this.p[this.i = (this.i + 1) % MAX], r = () => Math.random() - .5;
    Object.assign(p, { x: x + r() * .3, y: .15, z: z + r() * .3, vx: vx * .25 + r() * 1.4, vy: .5 + Math.random() * .7, vz: vz * .25 + r() * 1.4, life: 1, max: dust ? 1 : 1.5 + Math.random() * 1.3, a: (dust ? .22 : .30) * power, dust });
  }
  update(dt: number, height: number) {
    this.mat.uniforms.h.value = height;
    for (let i = 0; i < MAX; i++) {
      const p = this.p[i];
      if (p.life <= 0) { this.data[i * 3 + 1] = 0; continue; }
      p.life -= dt / p.max; const k = Math.exp(-1.6 * dt); p.vx *= k; p.vz *= k;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      this.pos.set([p.x, p.y, p.z], i * 3);
      this.data.set([.7 + (1 - p.life) * 4.2, p.a * Math.max(0, p.life) * Math.min(1, (1 - p.life) * 10), p.dust ? 1 : 0], i * 3);
    }
    this.g.attributes.position.needsUpdate = this.g.attributes.data.needsUpdate = true;
  }
}

const QUADS = 7000;
/** L и R = края следа, есть со второй точки. */
interface SkidPoint { x: number; z: number; alpha: number; L?: number[]; R?: number[] }
export class Skids {
  i = 0;
  last = new Map<string, SkidPoint>();
  pos = new THREE.BufferAttribute(new Float32Array(QUADS * 12), 3);
  col = new THREE.BufferAttribute(new Float32Array(QUADS * 16), 4);

  constructor(scene: THREE.Scene) {
    const idx = new Uint32Array(QUADS * 6);
    for (let q = 0; q < QUADS; q++) idx.set([0, 1, 2, 1, 3, 2].map(k => k + q * 4), q * 6);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', this.pos); g.setAttribute('color', this.col); g.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -24 }));
    m.frustumCulled = false; m.renderOrder = 6; scene.add(m);
  }
  /** Стирает все следы: они остались от прошлой карты. */
  clear() { this.last.clear(); this.col.array.fill(0); this.col.clearUpdateRanges(); this.col.needsUpdate = true; }
  /** Точка следа колеса key. alpha = 0 обрывает след. */
  mark(key: string, x: number, z: number, alpha: number) {
    const l = this.last.get(key);
    if (alpha <= .02) { this.last.delete(key); return; }
    if (!l) { this.last.set(key, { x, z, alpha }); return; }
    const dx = x - l.x, dz = z - l.z, d = Math.hypot(dx, dz);
    if (d < .25) return;
    if (d > 4) { this.last.set(key, { x, z, alpha }); return; }
    const nx = -dz / d * .11, nz = dx / d * .11, q = this.i = (this.i + 1) % QUADS;
    const a = l.L && l.R ? [l.L, l.R] : [[l.x + nx, l.z + nz], [l.x - nx, l.z - nz]], b = [[x + nx, z + nz], [x - nx, z - nz]];
    [...a, ...b].forEach(([px, pz], k) => { this.pos.setXYZ(q * 4 + k, px, .01, pz); this.col.setXYZW(q * 4 + k, .02, .02, .025, k < 2 ? l.alpha : alpha); });
    this.pos.addUpdateRange(q * 12, 12); this.col.addUpdateRange(q * 16, 16); this.pos.needsUpdate = this.col.needsUpdate = true;
    this.last.set(key, { x, z, alpha, L: b[0], R: b[1] });
  }
}
