// Машины из готовых моделей GLB. Файлы заранее приведены к одному виду: нос по +z, метры, земля y = 0,
// узлы body, wheelFL, wheelFR, wheelRL, wheelRR, начало координат посередине между осями.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { CarId, CarSpec } from '../shared/cars.ts';
import type { CarModel } from './carmodel.ts';

/** Прямоугольник на текстуре в долях: x0, y0, x1, y1. */
type Rect = [number, number, number, number];
interface Source {
  url: string;
  /** Яркость краски на исходной текстуре: с ней выбранный цвет получается без затемнения. */
  light: number;
  /** Серые места, которые красить нельзя: диски, фары, номера, днище. */
  keep: Rect[];
  /** Стоп-сигналы. */
  tail: Rect[];
}
const px = (size: number, ...list: Rect[]) => list.map(r => r.map(v => v / size) as Rect);

export const MODELS: Record<CarId, Source> = {
  e30: {
    url: new URL('./models/e30.glb', import.meta.url).href, light: 150,
    keep: px(256, [0, 0, 56, 26], [0, 74, 47, 94], [0, 162, 62, 256], [62, 164, 256, 256], [203, 128, 256, 162], [208, 88, 256, 107]),
    tail: px(256, [208, 88, 256, 107]),
  },
  ae86: {
    url: new URL('./models/ae86.glb', import.meta.url).href, light: 215,
    keep: px(1932, [1190, 20, 1555, 380], [1055, 740, 1145, 805], [1460, 660, 1540, 860], [280, 1700, 385, 1775], [75, 1780, 205, 1840]),
    tail: px(1932, [1460, 490, 1550, 630]),
  },
  delorean: {
    url: new URL('./models/delorean.glb', import.meta.url).href, light: 200,
    keep: px(256, [96, 186, 256, 256], [0, 0, 84, 62], [153, 93, 177, 107], [230, 93, 256, 107]),
    tail: px(256, [158, 24, 184, 44], [222, 24, 248, 44]),
  },
};

interface Template { body: THREE.Mesh; wheels: THREE.Mesh[]; image: ImageData; glow: THREE.Texture }
const cache = new Map<CarId, Promise<Template>>();

const smooth = THREE.MathUtils.smoothstep;
const inside = (rects: Rect[], x: number, y: number) => rects.some(([a, b, c, d]) => x >= a && x < c && y >= b && y < d);

function canvasTexture(image: ImageData) {
  const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
  c.getContext('2d')!.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; t.anisotropy = 4;
  return t;
}

/** Проходит по пикселям текстуры; fn получает цвет и место и возвращает новый цвет. */
function repaint(src: ImageData, fn: (r: number, g: number, b: number, x: number, y: number) => [number, number, number]) {
  const out = new ImageData(src.width, src.height);
  for (let i = 0; i < src.data.length; i += 4) {
    const n = i / 4, x = (n % src.width) / src.width, y = Math.floor(n / src.width) / src.height;
    out.data.set(fn(src.data[i], src.data[i + 1], src.data[i + 2], x, y), i); out.data[i + 3] = 255;
  }
  return canvasTexture(out);
}

function load(id: CarId, src: Source) {
  let job = cache.get(id);
  if (!job) {
    job = new GLTFLoader().loadAsync(src.url).then(({ scene }) => {
      const mesh = (name: string) => {
        const o = scene.getObjectByName(name);
        if (!(o instanceof THREE.Mesh)) throw new Error(`В модели ${id} нет детали ${name}`);
        return o;
      };
      const body = mesh('body'), wheels = ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'].map(mesh);
      const img = (body.material as THREE.MeshStandardMaterial).map!.image as ImageBitmap;
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
      const image = g.getImageData(0, 0, c.width, c.height);
      const glow = repaint(image, (r, gr, b, x, y) => (inside(src.tail, x, y) && r > 90 && gr < r * .5 ? [r, gr, b] : [0, 0, 0]));
      return { body, wheels, image, glow };
    });
    job.catch(() => cache.delete(id)); // следующая попытка загрузит заново
    cache.set(id, job);
  }
  return job;
}

/** Кузов перекрашивается по пикселям: меняются только светлые серые места, то есть краска. */
function paintBody(t: Template, src: Source, color: string) {
  const c = parseInt(color.slice(1), 16), paint = [c >> 16, c >> 8 & 255, c & 255];
  return repaint(t.image, (r, g, b, x, y) => {
    const max = Math.max(r, g, b), lum = (r + g + b) / 3, sat = (max - Math.min(r, g, b)) / Math.max(max, 1);
    const k = inside(src.keep, x, y) ? 0 : smooth(lum, 62, 96) * (1 - smooth(sat, .2, .34)), shade = Math.min(1.2, lum / src.light);
    return [r + (paint[0] * shade - r) * k, g + (paint[1] * shade - g) * k, b + (paint[2] * shade - b) * k];
  });
}

/** Модель догружается в фоне: пока файла нет, машина просто не видна. */
export function createModelCar(id: CarId, src: Source, spec: CarSpec, color: string): CarModel {
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const wheels: { pivot: THREE.Group; spin: THREE.Mesh }[] = [];
  const paint = new THREE.MeshStandardMaterial({ roughness: .5, metalness: .1, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: .25 });
  let template: Template | undefined, gone = false;
  const recolor = () => { if (!template) return; paint.map?.dispose(); paint.map = paintBody(template, src, color); paint.needsUpdate = true; };

  load(id, src).then(t => {
    if (gone) return;
    template = t; paint.emissiveMap = t.glow; recolor();
    const shift = (spec.a - spec.b) / 2;
    const hull = new THREE.Mesh(t.body.geometry, paint);
    hull.castShadow = hull.receiveShadow = true; hull.position.z = shift; body.add(hull);
    for (const w of t.wheels) {
      const pivot = new THREE.Group(), spin = new THREE.Mesh(w.geometry, w.material);
      pivot.position.copy(w.position); pivot.position.z += shift; spin.castShadow = true;
      pivot.add(spin); root.add(pivot); wheels.push({ pivot, spin });
    }
  }).catch(e => console.error(e));

  return {
    root,
    setColor(c) { color = c; recolor(); },
    pose(p, dt, wf, wr, braking) {
      root.position.set(p.x, 0, p.z); root.rotation.y = p.yaw;
      body.rotation.z = p.roll; body.rotation.x = p.pitch;
      wheels.forEach((w, i) => {
        if (i < 2) w.pivot.rotation.y = p.steer;
        w.spin.rotation.x = (w.spin.rotation.x + THREE.MathUtils.clamp(i < 2 ? wf : wr, -90, 90) * dt) % (Math.PI * 2);
      });
      paint.emissiveIntensity = braking ? 3 : .25;
    },
    // Геометрия и текстура колёс общие для всех машин этой модели, их не трогаем
    dispose() { gone = true; root.removeFromParent(); paint.map?.dispose(); paint.dispose(); },
  };
}
