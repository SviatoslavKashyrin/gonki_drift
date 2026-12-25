// Геометрия трасс: замкнутая осевая линия + ширина. Без зависимостей, используется и в тестах.
export const MAPS = {
  ring: {
    name: 'Горное кольцо', width: 14, wall: 13,
    points: [[0, -90], [0, 0], [5, 90], [45, 150], [105, 140], [125, 85], [95, 40], [110, -5], [165, -20],
      [215, 20], [270, 10], [285, -50], [245, -100], [180, -95], [130, -130], [80, -185], [25, -165]],
  },
  arena: {
    name: 'Площадка', width: 60, wall: 35,
    points: Array.from({ length: 16 }, (_, i) => [45 * Math.cos(-i * Math.PI / 8), 45 * Math.sin(-i * Math.PI / 8)]),
  },
};

export class Track {
  constructor(id) {
    const m = MAPS[id] || MAPS.ring;
    Object.assign(this, { id, name: m.name, width: m.width, half: m.width / 2, wall: m.wall });
    // Плотная кривая Катмулла-Рома, затем равномерная разбивка примерно по 2 м
    const P = m.points, n = P.length, dense = [];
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
    this.length = cum.at(-1);
    this.n = Math.round(this.length / 2);
    this.ds = this.length / this.n;
    this.pts = [];
    for (let i = 0, j = 0; i < this.n; i++) {
      const s = i * this.ds;
      while (cum[j + 1] < s) j++;
      const t = (s - cum[j]) / (cum[j + 1] - cum[j]);
      this.pts.push({ x: dense[j][0] + (dense[j + 1][0] - dense[j][0]) * t, z: dense[j][1] + (dense[j + 1][1] - dense[j][1]) * t });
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

  nearest(x, z) {
    let best = Infinity, i = 0;
    for (let k = 0; k < this.n; k++) {
      const p = this.pts[k], d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < best) { best = d; i = k; }
    }
    const p = this.pts[i], along = (x - p.x) * p.tx + (z - p.z) * p.tz;
    const cx = p.x + p.tx * along, cz = p.z + p.tz * along;
    return { i, x: cx, z: cz, dist: Math.hypot(x - cx, z - cz), side: Math.sign((x - cx) * p.tz - (z - cz) * p.tx) };
  }

  surface(x, z) {
    return this.nearest(x, z).dist <= this.half + 0.8 ? ROAD : GRASS;
  }

  /** Место на стартовой решётке. */
  slot(k) {
    const p = this.pts[(this.n * 2 + 8 - Math.round(k * 7 / this.ds)) % this.n], o = k % 2 ? -3 : 3;
    return { x: p.x + p.tz * o, z: p.z - p.tx * o, yaw: Math.atan2(p.tx, p.tz) };
  }
}
const ROAD = { grip: 1, drag: 0, road: true }, GRASS = { grip: 0.55, drag: 0.06, road: false };
