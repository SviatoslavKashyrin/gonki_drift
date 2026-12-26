// Ночной свет машин: фары, габариты и пятно света на дороге.
import * as THREE from 'three';
import type { CarSpec } from '../shared/cars.ts';

function paint(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** Мягкое круглое сияние. */
export const glowTexture = () => paint(64, 64, g => {
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.18, 'rgba(255,255,255,.5)'); r.addColorStop(.5, 'rgba(255,255,255,.1)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
});
// Общие для всех машин, живут до закрытия игры
let shared: { head: THREE.SpriteMaterial; tail: THREE.SpriteMaterial; beam: THREE.MeshBasicMaterial; beamG: THREE.BufferGeometry } | undefined;
function assets() {
  if (shared) return shared;
  const glow = glowTexture(), add = { blending: THREE.AdditiveBlending, depthWrite: false, transparent: true };
  const beam = paint(128, 256, g => { // нос машины внизу картинки, свет расходится вверх
    g.filter = 'blur(9px)';
    for (const x of [44, 84]) {
      const r = g.createLinearGradient(0, 250, 0, 10); r.addColorStop(0, 'rgba(255,238,205,.75)'); r.addColorStop(.35, 'rgba(255,238,205,.32)'); r.addColorStop(1, 'rgba(255,238,205,0)');
      g.fillStyle = r; g.beginPath(); g.moveTo(x - 7, 246); g.lineTo(x + 7, 246); g.lineTo(x + 32, 14); g.lineTo(x - 32, 14); g.fill();
    }
  });
  return shared = {
    head: new THREE.SpriteMaterial({ map: glow, color: '#ffeccc', ...add }), tail: new THREE.SpriteMaterial({ map: glow, color: '#ff2a1c', opacity: .7, ...add }),
    beam: new THREE.MeshBasicMaterial({ map: beam, opacity: .85, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -32, ...add }),
    beamG: new THREE.PlaneGeometry(8, 17).rotateX(-Math.PI / 2).rotateY(Math.PI),
  };
}

let halo: THREE.Texture | undefined;
/** Мягкий прямоугольник: свет от трубок по краям днища. */
const haloTexture = () => paint(128, 128, g => { g.filter = 'blur(13px)'; g.fillStyle = '#fff'; g.fillRect(27, 27, 74, 74); });
const tubes = new Map<string, THREE.MeshBasicMaterial>();
/** Неоновая подсветка днища. Серым и тёмным машинам достаётся розовая. */
function underglow(spec: CarSpec, paint: string) {
  const c = new THREE.Color(paint), { h, s, l } = c.getHSL({ h: 0, s: 0, l: 0 }); if (s < .35 || l < .08) c.set('#ff2fc8'); else c.setHSL(h, 1, .5);
  const key = c.getHexString(); let m = tubes.get(key);
  if (!m) tubes.set(key, m = new THREE.MeshBasicMaterial({ map: halo ??= haloTexture(), color: c.multiplyScalar(1.1), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -32 }));
  const o = new THREE.Mesh(new THREE.PlaneGeometry(spec.wid * 2.5, spec.len * 1.6).rotateX(-Math.PI / 2), m); o.position.set(0, .02, (spec.a - spec.b) / 2); o.renderOrder = 8; return o;
}

/** own: своя машина светит по-настоящему, у чужих только пятно на дороге, чтобы не нагружать видеокарту. neon: цвет кузова для подсветки днища. */
export function addNightLights(root: THREE.Group, spec: CarSpec, own: boolean, neon?: string) {
  if (neon) root.add(underglow(spec, neon));
  const { head, tail, beam, beamG } = assets(), mid = (spec.a - spec.b) / 2, front = mid + spec.len / 2, back = mid - spec.len / 2;
  for (const s of [-1, 1]) {
    const h = new THREE.Sprite(head), t = new THREE.Sprite(tail);
    h.position.set(s * spec.wid * .36, .64, front + .04); h.scale.setScalar(.95);
    t.position.set(s * spec.wid * .36, .72, back - .04); t.scale.setScalar(.6);
    root.add(h, t);
  }
  const pool = new THREE.Mesh(beamG, beam); pool.position.set(0, .02, front + 8.6); pool.renderOrder = 8; root.add(pool);
  if (!own) return;
  const lamp = new THREE.SpotLight('#ffeccc', 1100, 85, .52, .7, 1.7);
  lamp.position.set(0, .8, front - .1); lamp.target.position.set(0, .1, front + 14); root.add(lamp, lamp.target);
}
