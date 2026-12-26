// Общие заготовки для сцен: случайные числа, текстуры, ленты вдоль трассы.
import * as THREE from 'three';
import type { Track } from '../shared/track.ts';

export interface World {
  /** p = своя машина, cam = камера, t = время в секундах */
  follow(p: { x: number; z: number }, cam: THREE.Vector3, t: number): void;
  dispose(): void;
}
export type Rng = () => number;
type Paint = (g: CanvasRenderingContext2D, size: number, r: Rng) => void;
interface RibbonOptions { from?: number; to?: number; uv?: number; color?: (i: number) => string }

export function rng(seed: number): Rng { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }

export function noiseTexture(base: number[], spread: number, size: number, extra?: Paint) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!, img = g.createImageData(size, size), r = rng(7);
  for (let i = 0; i < size * size; i++) {
    const n = (r() - .5) * spread + (r() > .985 ? spread * .6 : 0);
    for (let k = 0; k < 3; k++) img.data[i * 4 + k] = base[k] + n;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0); extra?.(g, size, r);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Лента вдоль трассы между смещениями o1 (левее) и o2; высоты y1, y2. */
export function ribbon(track: Track, o1: number, o2: number, y1: number, y2: number, { from = 0, to = track.n, uv = 8, color }: RibbonOptions = {}) {
  const pos: number[] = [], uvs: number[] = [], col: number[] = [], idx: number[] = [], c = new THREE.Color();
  for (let i = from; i <= to; i++) {
    const p = track.pts[i % track.n], s = i * track.ds;
    for (const [o, y] of [[o1, y1], [o2, y2]]) {
      pos.push(p.x + p.tz * o, y, p.z - p.tx * o);
      uvs.push(y1 === y2 ? o / uv : y / uv, s / uv);
      if (color) { c.set(color(i)); col.push(c.r, c.g, c.b); }
    }
    if (i < to) { const a = (i - from) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  let g: THREE.BufferGeometry = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  if (color) { // чёткая граница цветов: у каждого отрезка свои вершины
    g = g.toNonIndexed(); const a = g.attributes.color;
    for (let k = 0; k < a.count; k += 6) for (let q = 1; q < 6; q++) a.setXYZ(k + q, a.getX(k), a.getY(k), a.getZ(k));
  }
  g.computeVertexNormals();
  return g;
}

/** Освобождает всё, что лежит в группе. */
export function disposeGroup(group: THREE.Object3D) {
  group.removeFromParent();
  group.traverse(o => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Sprite)) return;
    if (!(o instanceof THREE.Sprite)) o.geometry.dispose(); // у спрайтов геометрия общая
    if (o instanceof THREE.InstancedMesh) o.dispose();
    for (const m of [o.material].flat()) { m.map?.dispose(); m.emissiveMap?.dispose(); m.dispose(); }
  });
}
