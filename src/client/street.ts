// Общее для ночных карт: предметы вдоль трассы, фонари с настоящим светом, указатели поворотов, стартовая линия.
import * as THREE from 'three';
import type { Track } from '../shared/track.ts';
import { glowTexture } from './nightlights.ts';

export interface Spot { x: number; z: number; yaw?: number; s?: number; y?: number }
export interface Lamp { at: THREE.Vector3; color: string }
export const additive = { blending: THREE.AdditiveBlending, depthWrite: false, transparent: true } as const;

export function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = false) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Место сбоку от точки i трассы; o > 0 = левее оси. */
export function beside(track: Track, i: number, o: number) {
  const p = track.pts[((i % track.n) + track.n) % track.n];
  return { x: p.x + p.tz * o, z: p.z - p.tx * o, yaw: Math.atan2(p.tx, p.tz) };
}

/** Одинаковые предметы одним вызовом: место, поворот, масштаб. */
export function instances(world: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, list: Spot[], shadow = false) {
  const o = new THREE.InstancedMesh(g, m, list.length), d = new THREE.Object3D();
  list.forEach((p, i) => { d.position.set(p.x, p.y ?? 0, p.z); d.rotation.y = p.yaw ?? 0; d.scale.setScalar(p.s ?? 1); d.updateMatrix(); o.setMatrixAt(i, d.matrix); });
  o.castShadow = shadow; o.receiveShadow = true; world.add(o); return o;
}

/** Светящиеся точки. */
export function dots(world: THREE.Object3D, pts: THREE.Vector3[], size: number, colors?: number[], color = '#fff', opacity = 1) {
  const g = new THREE.BufferGeometry().setFromPoints(pts); if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const o = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTexture(), size, color, opacity, vertexColors: !!colors, ...additive })); o.renderOrder = 15; world.add(o); return o;
}

/** Сияние фонарей, пятна на дороге и настоящий свет от четырёх ближайших. Вернёт функцию для каждого кадра. */
export function lampLights(world: THREE.Object3D, lamps: Lamp[], { pool = 24, opacity = .42, glow = 6, power = 150, range = 34 } = {}) {
  const tint = lamps.flatMap(l => new THREE.Color(l.color).toArray());
  dots(world, lamps.map(l => l.at), glow, tint, '#fff', .8);
  const pools = instances(world, new THREE.PlaneGeometry(pool, pool).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: glowTexture(), opacity, polygonOffset: true, polygonOffsetFactor: -7, polygonOffsetUnits: -28, ...additive }), lamps.map(l => ({ x: l.at.x, z: l.at.z, y: .015 })));
  lamps.forEach((l, i) => pools.setColorAt(i, new THREE.Color(l.color))); pools.renderOrder = 7;
  const near = Array.from({ length: 4 }, () => { const l = new THREE.PointLight('#fff', 0, range, 1.6); world.add(l); return l; });
  return (p: { x: number; z: number }) => {
    const close = lamps.map(l => ({ l, d: Math.hypot(l.at.x - p.x, l.at.z - p.z) })).sort((a, b) => a.d - b.d);
    // Дальний из четырёх успевает погаснуть до замены, поэтому свет не прыгает
    near.forEach((o, i) => { o.position.copy(close[i].l.at); o.position.y -= .4; o.color.set(close[i].l.color); o.intensity = power * (1 - THREE.MathUtils.smoothstep(close[i].d, range * .73, Math.max(range * .74, close[4].d))); });
  };
}

/** Стрелки на внешней стороне поворотов круче bend. */
export function turnArrows(world: THREE.Object3D, track: Track, back: string, ink: string, bend = .035) {
  const map = canvas(128, 64, g => { g.fillStyle = back; g.fillRect(0, 0, 128, 64); g.strokeStyle = ink; g.lineWidth = 13; for (const x of [26, 70]) { g.beginPath(); g.moveTo(x, 8); g.lineTo(x + 28, 32); g.lineTo(x, 56); g.stroke(); } });
  const mat = new THREE.MeshBasicMaterial({ map, color: '#c9c9c9', side: THREE.DoubleSide }), left: Spot[] = [], right: Spot[] = [];
  for (let i = 0; i < track.n; i += 3) {
    const k = track.pts[i].k; if (Math.abs(k) < bend) continue;
    const s = k > 0 ? -1 : 1, p = beside(track, i, s * (track.wall + .7)); // поворот влево: снаружи правая сторона
    (k > 0 ? left : right).push({ ...p, y: 1.75, yaw: p.yaw + (s > 0 ? -Math.PI / 2 : Math.PI / 2) });
  }
  const board = () => new THREE.PlaneGeometry(2.4, 1.1), mirrored = board();
  for (let i = 0; i < 4; i++) mirrored.attributes.uv.setX(i, 1 - mirrored.attributes.uv.getX(i));
  if (left.length) instances(world, mirrored, mat, left);
  if (right.length) instances(world, board(), mat, right);
}

/** Клетчатая линия старта. */
export function startLine(world: THREE.Object3D, track: Track) {
  const map = canvas(64, 8, g => { for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#eee'; g.fillRect(x * 4, y * 4, 4, 4); } }); map.magFilter = THREE.NearestFilter;
  const p = beside(track, 8, 0), line = new THREE.Mesh(new THREE.PlaneGeometry(track.width, 1.4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map, roughness: .8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }));
  line.position.set(p.x, .008, p.z); line.rotation.y = p.yaw; line.receiveShadow = true; line.renderOrder = 4; world.add(line);
}
