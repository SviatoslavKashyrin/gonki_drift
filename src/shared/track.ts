// Геометрия трасс: замкнутая осевая линия + ширина. Без зависимостей, используется и в тестах.
import type { Point } from './cars.ts';

export type MapId = 'ring' | 'arena' | 'city' | 'neon' | 'night';
/** Оформление: день, ночной автодром, снежный город, неоновый город. */
export type Theme = 'day' | 'night' | 'snow' | 'neon';
export interface MapSpec { name: string; width: number; wall: number; points: Point[]; grip: number; theme: Theme }
/** x, z = точка оси, tx, tz = касательная, k = кривизна (плюс = влево). */
export interface TrackPoint { x: number; z: number; tx: number; tz: number; k: number }
export interface Surface { grip: number; drag: number; road: boolean }

/** Улицы: ломаная со скруглёнными углами радиуса r. */
function streets(corners: Point[], r: number): Point[] {
  const out: Point[] = [], n = corners.length;
  let from: Point | undefined;
  const line = (a: Point, b: Point) => { // промежуточные точки держат прямую прямой
    const k = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 9));
    for (let i = 1; i < k; i++) out.push([a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k]);
  };
  for (let i = 0; i < n; i++) {
    const p = corners[(i + n - 1) % n], c = corners[i], q = corners[(i + 1) % n];
    const din = Math.atan2(c[1] - p[1], c[0] - p[0]), dout = Math.atan2(q[1] - c[1], q[0] - c[0]);
    const turn = Math.atan2(Math.sin(dout - din), Math.cos(dout - din)), cut = r * Math.tan(Math.abs(turn) / 2);
    const a: Point = [c[0] - Math.cos(din) * cut, c[1] - Math.sin(din) * cut];
    if (from) line(from, a);
    if (Math.abs(turn) < .01) { out.push(c); from = c; continue; }
    const s = Math.sign(turn), ox = a[0] - Math.sin(din) * r * s, oz = a[1] + Math.cos(din) * r * s, k = Math.ceil(Math.abs(turn) * r / 5);
    for (let j = 0; j <= k; j++) { const t = din + turn * j / k; out.push([ox + Math.sin(t) * r * s, oz - Math.cos(t) * r * s]); }
    from = out[out.length - 1];
  }
  line(from!, out[0]);
  return out;
}

export const MAPS: Record<MapId, MapSpec> = {
  ring: {
    name: 'Горное кольцо', width: 14, wall: 13, grip: 1, theme: 'day',
    points: [[0, -90], [0, 0], [5, 90], [45, 150], [105, 140], [125, 85], [95, 40], [110, -5], [165, -20],
      [215, 20], [270, 10], [285, -50], [245, -100], [180, -95], [130, -130], [80, -185], [25, -165]],
  },
  arena: {
    name: 'Площадка', width: 60, wall: 35, grip: 1, theme: 'day',
    points: Array.from({ length: 16 }, (_, i) => [45 * Math.cos(-i * Math.PI / 8), 45 * Math.sin(-i * Math.PI / 8)]),
  },
  city: {
    name: 'Снежный город', width: 16, wall: 11, grip: 0.82, theme: 'snow', // укатанный снег
    points: streets([[0, -60], [0, 0], [35, 60], [35, 160], [80, 215], [180, 215], [180, 130], [140, 60], [265, 60], [265, -70], [130, -70], [130, -130], [0, -130]], 21),
  },
  neon: {
    name: 'Неоновый город', width: 18, wall: 12, grip: 0.95, theme: 'neon', // мокрый асфальт
    points: streets([[0, -20], [0, 90], [60, 150], [180, 150], [180, 50], [90, 50], [90, -30], [200, -30], [260, 30], [330, 30], [330, -130], [60, -130], [0, -70]], 24),
  },
  night: {
    name: 'Ночной трек', width: 15, wall: 13, grip: 1, theme: 'night',
    points: [[0, -110], [0, -20], [0, 70], [25, 130], [80, 150], [130, 120], [140, 65], [180, 30], [235, 45], [280, 90], [335, 85], [355, 30], [325, -20], [265, -45],
      [245, -95], [270, -150], [235, -195], [175, -180], [140, -145], [100, -130], [62, -165], [22, -165]],
  },
};

export class Track {
  readonly id: MapId;
  readonly name: string;
  readonly width: number;
  readonly half: number;
  readonly wall: number;
  readonly length: number;
  readonly n: number;
  readonly ds: number;
  readonly theme: Theme;
  /** Темно: нужны фары. */
  readonly night: boolean;
  readonly pts: TrackPoint[] = [];
  /** На широкой площадке дороги нет, и помощник не нужен. */
  readonly guide?: { pts: TrackPoint[]; ds: number; half: number };
  private readonly road: Surface;
  private readonly off: Surface;

  constructor(id: MapId) {
    const m = MAPS[id];
    this.id = id; this.name = m.name; this.width = m.width; this.half = m.width / 2; this.wall = m.wall; this.theme = m.theme; this.night = m.theme !== 'day';
    this.road = { grip: m.grip, drag: 0, road: true };
    this.off = { grip: 0.55 * m.grip, drag: 0.06, road: false };
    // Плотная кривая Катмулла-Рома, затем равномерная разбивка примерно по 2 м
    const P = m.points, n = P.length, dense: number[][] = [];
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [P[(i + n - 1) % n], P[i], P[(i + 1) % n], P[(i + 2) % n]];
      for (let k = 0; k < 60; k++) {
        const t = k / 60;
        dense.push([0, 1].map(j => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t
          + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3)));
      }
    }
    dense.push(dense[0]);
    const cum = [0];
    for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
    this.length = cum[cum.length - 1];
    this.n = Math.round(this.length / 2);
    this.ds = this.length / this.n;
    if (this.half < 15) this.guide = { pts: this.pts, ds: this.ds, half: this.half };
    for (let i = 0, j = 0; i < this.n; i++) {
      const s = i * this.ds;
      while (cum[j + 1] < s) j++;
      const t = (s - cum[j]) / (cum[j + 1] - cum[j]);
      this.pts.push({ x: dense[j][0] + (dense[j + 1][0] - dense[j][0]) * t, z: dense[j][1] + (dense[j + 1][1] - dense[j][1]) * t, tx: 0, tz: 0, k: 0 });
    }
    this.pts.forEach((p, i) => {
      const a = this.pts[(i + this.n - 1) % this.n], b = this.pts[(i + 1) % this.n], l = Math.hypot(b.x - a.x, b.z - a.z);
      p.tx = (b.x - a.x) / l; p.tz = (b.z - a.z) / l;
    });
    this.pts.forEach((p, i) => {
      const b = this.pts[(i + 1) % this.n];
      p.k = Math.atan2(p.tz * b.tx - p.tx * b.tz, p.tx * b.tx + p.tz * b.tz) / this.ds; // кривизна, плюс = влево
    });
  }

  nearest(x: number, z: number) {
    let best = Infinity, i = 0;
    for (let k = 0; k < this.n; k++) {
      const p = this.pts[k], d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < best) { best = d; i = k; }
    }
    const p = this.pts[i], along = (x - p.x) * p.tx + (z - p.z) * p.tz;
    const cx = p.x + p.tx * along, cz = p.z + p.tz * along;
    return { i, x: cx, z: cz, dist: Math.hypot(x - cx, z - cz), side: Math.sign((x - cx) * p.tz - (z - cz) * p.tx) };
  }

  surface(x: number, z: number): Surface {
    return this.nearest(x, z).dist <= this.half + 0.8 ? this.road : this.off;
  }

  /** Место на стартовой решётке. */
  slot(k: number) {
    const p = this.pts[(this.n * 2 + 8 - Math.round(k * 7 / this.ds)) % this.n], o = k % 2 ? -3 : 3;
    return { x: p.x + p.tz * o, z: p.z - p.tx * o, yaw: Math.atan2(p.tx, p.tz) };
  }
}
