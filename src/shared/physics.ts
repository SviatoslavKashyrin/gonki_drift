// Физика машины: 4 колеса, комбинированное скольжение шин (кривая Пацейки),
// перенос веса, двигатель + сцепление + коробка + блокировка дифференциала.
// Оси: y вверх, вперёд = (sin yaw, cos yaw), влево = (cos yaw, -sin yaw) в плоскости (x, z).
import type { CarSpec, Point } from './cars.ts';
import type { Surface, TrackPoint } from './track.ts';

export interface Controls { throttle: number; brake: number; steer: number; handbrake: number }
/** Всё, что физике нужно знать о трассе. */
export interface Ground {
  wall: number;
  surface(x: number, z: number): Surface;
  nearest(x: number, z: number): { x: number; z: number; dist: number; i?: number };
  /** Осевая линия дороги для помощника простого режима. Без неё он не вмешивается. */
  guide?: { pts: TrackPoint[]; ds: number; half: number };
}
export interface Obstacle { x: number; z: number; yaw: number; vx: number; vz: number; len: number; wid: number }
export interface Wheel {
  x: number; y: number; w: number; load: number; slide: number; grip: number; drag: number; road: boolean; T: number; I: number;
}

const G = 9.81, SUB = 5;
const C = 1.38, B = Math.tan(Math.PI / (2 * C)); // пик силы при нормированном скольжении 1
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function curve(points: Point[], x: number) {
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i][0]) {
      const [x0, y0] = points[i - 1], [x1, y1] = points[i];
      return y0 + (y1 - y0) * clamp((x - x0) / (x1 - x0), 0, 1);
    }
  }
  return 0;
}

export class CarPhysics {
  readonly spec: CarSpec;
  readonly wheels: Wheel[];
  auto: boolean;
  assist: number;
  /** Простое управление: ручник сам срывает машину в занос, помощник бережёт от разворота. */
  easy: boolean;
  kick = false; tc = 1;
  /** Угол заноса (рад), который задаёт руль до упора. */
  private angle = 0.8;
  x = 0; z = 0; yaw = 0; vx = 0; vz = 0; r = 0;
  steer = 0; throttle = 0; brake = 0; beta = 0; betaV = 0;
  gear = 1; shiftT = 0; we = 0; cut = 0;
  ax = 0; ay = 0; roll = 0; rollV = 0; pitch = 0; pitchV = 0; hit = 0;

  constructor(spec: CarSpec, { auto = true, assist = 1, easy = false } = {}) {
    this.spec = spec;
    this.auto = auto;
    this.assist = assist;
    this.easy = easy;
    const { a, b, track: t } = spec;
    // 0 перед-лево, 1 перед-право, 2 зад-лево, 3 зад-право
    this.wheels = [[a, t / 2], [a, -t / 2], [-b, t / 2], [-b, -t / 2]].map(([x, y]) => ({
      x, y, w: 0, load: 0, slide: 0, grip: 1, drag: 0, road: true, T: 0, I: 1,
    }));
    this.reset(0, 0, 0);
  }

  /** Меняет управление на ходу. */
  setControl({ auto = true, assist = 1, easy = false }) {
    if (auto && !this.auto && this.gear === 0) this.gear = 1; // автомат не умеет включаться с нейтрали
    Object.assign(this, { auto, assist, easy, kick: false, tc: 1 }); this.angle = 0.8;
  }

  reset(x: number, z: number, yaw: number) {
    Object.assign(this, {
      x, z, yaw, vx: 0, vz: 0, r: 0, steer: 0, throttle: 0, brake: 0, beta: 0, betaV: 0,
      gear: 1, shiftT: 0, we: this.spec.idle * Math.PI / 30, cut: 0,
      ax: 0, ay: 0, roll: 0, rollV: 0, pitch: 0, pitchV: 0, hit: 0, kick: false, tc: 1,
    });
    for (const w of this.wheels) { w.w = 0; w.slide = 0; }
  }

  get rpm() { return this.we * 30 / Math.PI; }
  get speed() { return Math.hypot(this.vx, this.vz); }
  get forward() { return this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw); }
  get lateral() { return this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw); }
  /** Угол заноса, рад. Плюс: нос смотрит левее направления движения. */
  get slipAngle() { return this.speed < 2 ? 0 : -Math.atan2(this.lateral, this.forward); }
  ratio(g = this.gear) {
    return g === 0 ? 0 : (g < 0 ? -3.2 : this.spec.gears[g - 1]) * this.spec.finalDrive;
  }

  shift(d: number) {
    const g = clamp(this.gear + d, -1, this.spec.gears.length);
    if (g === this.gear || (g < 0 && this.forward > 3)) return;
    this.gear = g; this.shiftT = 0.16;
  }

  autoShift(inp: Controls) {
    const v = this.forward, s = this.spec;
    if (this.gear >= 0 && inp.brake > 0.1 && inp.throttle < 0.1 && v < 0.8) { this.gear = -1; this.shiftT = 0.1; }
    if (this.gear < 0 && inp.throttle > 0.1 && v > -1.5) { this.gear = 1; this.shiftT = 0.1; }
    if (this.gear < 1 || this.shiftT > 0) return;
    // Передача выбирается по скорости машины, а не по буксующим колёсам: иначе в заносе коробка «убегает» вверх
    const rpmAt = (g: number) => this.speed / s.wheelR * this.ratio(g) * 30 / Math.PI;
    if (this.gear < s.gears.length && this.rpm > s.redline * 0.93 && rpmAt(this.gear + 1) > s.redline * 0.34) this.shift(1);
    else if (this.gear > 1 && rpmAt(this.gear) < s.redline * 0.27 && rpmAt(this.gear - 1) < s.redline * 0.7) this.shift(-1);
  }

  /** Простой режим: превращает «держу пробел и поворот» в правильные движения педалями и ручником. */
  simplify(dt: number, inp: Controls): Controls {
    const beta = Math.abs(this.slipAngle), rolling = this.forward > 6;
    let { throttle, handbrake } = inp;
    const slideButton = handbrake > 0.3 && rolling && Math.abs(inp.steer) > 0.2;
    if (slideButton) {
      // Ручник нужен только чтобы сорвать корму, дальше занос держится газом
      if (beta < 0.15) this.kick = true; else if (beta > 0.36) this.kick = false;
      handbrake = this.kick ? 1 : 0;
      if (inp.brake < 0.1) throttle = Math.max(throttle, 0.8);
    } else {
      this.kick = false;
      if (throttle > 0.3 && (!rolling || (beta < 0.05 && Math.abs(inp.steer) < 0.2))) handbrake = 0; // без заноса пробел не мешает разгоняться
    }
    // Без пробела машина не должна срываться сама: газ убавляется при пробуксовке и при любом заносе
    const spin = Math.max(this.wheels[2].slide, this.wheels[3].slide), drifting = slideButton || (inp.handbrake > 0.3 && rolling && beta > 0.12), grip = !drifting && this.gear > 0;
    this.tc += ((grip && (spin > 1 || (rolling && beta > 0.12)) ? 0.25 : 1) - this.tc) * Math.min(1, dt * 9);
    this.angle = drifting ? 0.8 : 0.1; // отпустил пробел: машина выравнивается
    // Угол слишком большой и растёт: гасим вращение, чтобы машину не развернуло
    if (rolling && beta > 0.75 && this.r * this.slipAngle > 0) this.r *= Math.exp(-14 * (beta - 0.75) * dt);
    return { ...inp, throttle: throttle * this.tc, handbrake };
  }

  /** Простой режим: подруливает к дороге, когда машину несёт к краю. Скоростью управляет только игрок. */
  guard(inp: Controls, track: Ground): Controls {
    const g = track.guide, v = this.speed;
    if (!g || v < 5 || this.forward < 3) return inp;
    const { pts, ds } = g, n = pts.length, i = track.nearest(this.x, this.z).i ?? 0, here = pts[i];
    const along = (this.vx * here.tx + this.vz * here.tz) / v;
    if (Math.abs(along) < 0.4) return inp; // едет поперёк: игрок разворачивается сам
    const way = Math.sign(along), at = (m: number) => pts[(((i + way * Math.round(m / ds)) % n) + n) % n];
    let { steer, handbrake } = inp;

    // Где машина окажется через мгновение, если ничего не делать. Плюс = левее оси
    const m = v * 0.7, p = at(m), fx = this.x + this.vx * 0.7 - p.x, fz = this.z + this.vz * 0.7 - p.z;
    const off = Math.max(Math.abs(fx * p.tz - fz * p.tx), Math.abs((this.x - here.x) * here.tz - (this.z - here.z) * here.tx));
    const help = clamp((off - g.half * 0.35) / (g.half * 0.45), 0, 1) * 0.85;
    if (help > 0) {
      const aim = at(5 + v * 0.45), e = Math.atan2(aim.x - this.x, aim.z - this.z) - Math.atan2(this.vx, this.vz);
      steer += (clamp(Math.atan2(Math.sin(e), Math.cos(e)) * 4, -1, 1) - steer) * help;
      if (help > 0.35) handbrake = 0; // занос выносит к стене: сначала вернуть сцепление
    }
    return { ...inp, steer, handbrake };
  }

  /** inp: throttle, brake, steer (-1..1, плюс = влево), handbrake 0..1 */
  step(dt: number, inp: Controls, track: Ground) {
    const s = this.spec;
    if (this.easy) inp = this.simplify(dt, this.guard(inp, track));
    if (this.auto) this.autoShift(inp);
    this.shiftT = Math.max(0, this.shiftT - dt);
    const rev = this.auto && this.gear < 0;
    const ramp = (cur: number, to: number, up: number, down: number) => cur + clamp(to - cur, -down * dt, up * dt);
    this.throttle = ramp(this.throttle, rev ? inp.brake : inp.throttle, 6, 10);
    this.brake = ramp(this.brake, rev ? inp.throttle : inp.brake, 6, 12);

    // Руль. Помощник доворачивает колёса туда, куда едет машина (как кастер на настоящей
    // дрифт-машине), а игрок управляет отклонением от этого положения. Лишних сил нет.
    const v = this.speed, f = this.forward;
    const range = clamp((this.easy ? 3.6 : 5.2) / Math.max(v, 1), 0.17, this.easy ? 0.7 : 1) * s.maxSteer;
    const align = f > 2 ? Math.atan2(this.lateral + s.a * this.r, f) * clamp((v - 3) / 4, 0, 1) : 0;
    // В заносе клавиша задаёт желаемый угол, а помощник подруливает к нему, как опытный водитель
    const beta = this.slipAngle;
    const rate = clamp((beta - this.beta) / dt, -8, 8);
    this.betaV += (rate - this.betaV) * Math.min(1, dt / 0.03);
    this.beta = beta;
    const drift = f > 2 ? this.assist * clamp((Math.abs(beta) - 0.1) / 0.14, 0, 1) : 0;
    const hold = clamp(1.3 * (inp.steer * this.angle - beta) - 0.32 * this.betaV, -0.6, 0.6);
    const want = clamp(align * (0.35 + 0.65 * this.assist) + inp.steer * range * (1 - drift) + hold * drift, -s.maxSteer, s.maxSteer);
    this.steer += clamp(want - this.steer, -4.5 * dt, 4.5 * dt);

    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    for (const w of this.wheels) {
      const q = track.surface(this.x + sy * w.x + cy * w.y, this.z + cy * w.x - sy * w.y);
      w.grip = q.grip * (this.easy && (w.x > 0 || this.angle < 0.5) ? 1.12 : 1); w.drag = q.drag; w.road = q.road;
    }
    for (let i = 0; i < SUB; i++) this.sub(dt / SUB, inp);
    this.walls(track);

    // Крен и клевки кузова (видимая часть подвески)
    const spring = (p: 'roll' | 'pitch', target: number) => {
      const v = `${p}V` as const;
      this[v] += ((target - this[p]) * 130 - this[v] * 13) * dt;
      this[p] += this[v] * dt;
    };
    spring('roll', clamp(this.ay * 0.0065, -0.09, 0.09));
    spring('pitch', clamp(-this.ax * 0.0045, -0.06, 0.06));
    this.hit = Math.max(0, this.hit - dt * 2);
  }

  sub(dt: number, inp: Controls) {
    const s = this.spec, R = s.wheelR, W = this.wheels, L = s.a + s.b;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const vx = this.vx * sy + this.vz * cy, vy = this.vx * cy - this.vz * sy;

    // Перенос веса
    const m = s.mass, dLong = m * this.ax * s.h / L / 2, dLat = m * this.ay * s.h / s.track;
    const f0 = m * G * s.b / L / 2, r0 = m * G * s.a / L / 2;
    W[0].load = f0 - dLong - dLat * s.rollFront;
    W[1].load = f0 - dLong + dLat * s.rollFront;
    W[2].load = r0 + dLong - dLat * (1 - s.rollFront);
    W[3].load = r0 + dLong + dLat * (1 - s.rollFront);

    let Fx = 0, Fy = 0, Mz = 0;
    for (let i = 0; i < 4; i++) {
      const w = W[i], front = i < 2, load = Math.max(w.load, 50);
      const px = vx - this.r * w.y, py = vy + this.r * w.x;
      const c = front ? Math.cos(this.steer) : 1, n = front ? Math.sin(this.steer) : 0;
      const vl = px * c + py * n, vt = -px * n + py * c;
      const peak = front ? s.slipF : s.slipR;
      const den = Math.max(Math.abs(w.w * R), 2.5) * peak;
      const sx = (w.w * R - vl) / den, st = -vt / den;
      const rho = Math.hypot(sx, st) + 1e-6;
      const mu = (front ? s.muF : s.muR) * w.grip * (1 - 0.06 * (load / (m * G / 4) - 1));
      const F = mu * load * Math.sin(C * Math.atan(B * rho));
      const roll = (0.013 + w.drag) * load * clamp(vl / 1.5, -1, 1);
      const fl = F * sx / rho, ft = F * st / rho - w.drag * load * clamp(vt / 1.5, -1, 1);
      const bx = (fl - roll) * c - ft * n, by = (fl - roll) * n + ft * c;
      Fx += bx; Fy += by; Mz += w.x * by - w.y * bx;
      w.T = -R * fl;
      w.I = s.wheelI + dt * R * R * F / (rho * den); // полунеявный шаг: колесо устойчиво при любой скорости
      w.slide = rho > 1 ? Math.hypot(w.w * R - vl, vt) : 0;
    }
    const v = Math.hypot(vx, vy);
    Fx -= s.cda * 1.2 * v * vx; Fy -= s.cda * 1.2 * v * vy;

    // Двигатель
    const rpm = this.rpm;
    this.cut = rpm > s.redline ? 0.05 : Math.max(0, this.cut - dt);
    const gas = this.cut > 0 || this.shiftT > 0 ? 0 : this.throttle;
    let Te = curve(s.torque, rpm) * gas - (18 + rpm * 0.009) * (1 - gas);
    if (rpm < s.idle) Te += (s.idle - rpm) * 0.8;

    // Сцепление: момент, выравнивающий обороты за шаг, но не больше предела диска
    const wl = W[2], wr = W[3], ratio = this.ratio();
    for (const w of W) w.w += dt * w.T / w.I;
    this.we += dt * Te / s.engineI;
    let Tc = 0;
    if (ratio !== 0 && this.shiftT <= 0 && inp.handbrake < 0.3) {
      const inv = 1 / wl.I + 1 / wr.I;
      const cap = 1100 * clamp((rpm - s.idle * 1.15) / 1400, 0, 1);
      Tc = clamp((this.we - ratio * (wl.w + wr.w) / 2) / (dt * (1 / s.engineI + ratio * ratio / 4 * inv)), -cap, cap);
      this.we -= dt * Tc / s.engineI;
      wl.w += dt * ratio * Tc / 2 / wl.I; wr.w += dt * ratio * Tc / 2 / wr.I;
    }
    this.we = Math.max(this.we, 40);

    // Блокировка заднего дифференциала
    const lock = s.lsd + 0.4 * Math.abs(Tc * ratio);
    const Tl = clamp((wl.w - wr.w) / (dt * (1 / wl.I + 1 / wr.I)), -lock, lock);
    wl.w -= dt * Tl / wl.I; wr.w += dt * Tl / wr.I;

    // Тормоза
    for (let i = 0; i < 4; i++) {
      const w = W[i];
      const Tb = this.brake * (i < 2 ? s.brakeF : s.brakeR) + (i > 1 ? inp.handbrake * s.handbrake : 0);
      const d = dt * Tb / w.I;
      w.w = Math.abs(w.w) <= d ? 0 : w.w - Math.sign(w.w) * d;
    }

    // Движение кузова
    const ax = Fx / m, ay = Fy / m, k = dt / 0.07;
    this.ax += (ax - this.ax) * k; this.ay += (ay - this.ay) * k;
    this.vx += (ax * sy + ay * cy) * dt; this.vz += (ax * cy - ay * sy) * dt;
    this.r += Mz / s.izz * dt;
    this.x += this.vx * dt; this.z += this.vz * dt; this.yaw += this.r * dt;
  }

  /** Импульсный удар в точке (плечо rx, rz) о препятствие с нормалью (nx, nz), скорость препятствия (ox, oz). */
  impact(rx: number, rz: number, nx: number, nz: number, ox = 0, oz = 0, share = 1, rest = 0.25, fric = 0.25) {
    const s = this.spec;
    const px = this.vx + this.r * rz - ox, pz = this.vz - this.r * rx - oz;
    const vn = px * nx + pz * nz;
    if (vn >= 0) return 0;
    const cr = rz * nx - rx * nz;
    const j = -(1 + rest) * vn / (1 / s.mass + cr * cr / s.izz) * share;
    const tx = -nz, tz = nx, vt = px * tx + pz * tz, ct = rz * tx - rx * tz;
    const jt = clamp(-vt / (1 / s.mass + ct * ct / s.izz) * share, -fric * j, fric * j);
    const jx = nx * j + tx * jt, jz = nz * j + tz * jt;
    this.vx += jx / s.mass; this.vz += jz / s.mass;
    this.r += (rz * jx - rx * jz) / s.izz;
    if (-vn > 1.5) this.hit = Math.max(this.hit, Math.min(1, -vn / 10));
    return -vn;
  }

  walls(track: Ground) {
    let turn = 0;
    const s = this.spec, sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    for (const [f, l] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const lx = f * s.len / 2, ly = l * s.wid / 2;
      const rx = sy * lx + cy * ly, rz = cy * lx - sy * ly;
      const q = track.nearest(this.x + rx, this.z + rz);
      const pen = q.dist - track.wall;
      if (pen <= 0) continue;
      const nx = (q.x - this.x - rx) / q.dist, nz = (q.z - this.z - rz) / q.dist;
      this.x += nx * pen; this.z += nz * pen;
      // Упёрся носом в стену и жмёт газ: простой режим разворачивает машину вдоль стены, чтобы она не застряла
      if (this.easy && f > 0 && this.gear > 0 && this.throttle > 0.3 && this.speed < 5 && sy * nx + cy * nz < 0.2) turn = cy * nx - sy * nz < 0 ? -1 : 1;
      this.impact(rx, rz, nx, nz, 0, 0, 1, this.easy ? 0.05 : 0.25, this.easy ? 0.08 : 0.25); // в простом режиме машина скользит вдоль стены
    }
    if (turn) this.r = turn * 1.5;
  }

  /** Столкновение с чужой машиной o {x,z,yaw,vx,vz,len,wid}: каждая машина = 3 круга вдоль кузова. */
  collide(o: Obstacle) {
    if (Math.hypot(o.x - this.x, o.z - this.z) > 6) return;
    const s = this.spec, r1 = s.wid / 2, r2 = o.wid / 2;
    for (const i of [-1, 0, 1]) for (const k of [-1, 0, 1]) {
      const d1 = i * (s.len / 2 - r1), d2 = k * (o.len / 2 - r2);
      const rx = Math.sin(this.yaw) * d1, rz = Math.cos(this.yaw) * d1;
      const dx = this.x + rx - o.x - Math.sin(o.yaw) * d2, dz = this.z + rz - o.z - Math.cos(o.yaw) * d2;
      const d = Math.hypot(dx, dz) || 0.01, pen = r1 + r2 - d;
      if (pen <= 0) continue;
      const nx = dx / d, nz = dz / d;
      this.x += nx * pen * 0.5; this.z += nz * pen * 0.5;
      this.impact(rx - nx * r1, rz - nz * r1, nx, nz, o.vx, o.vz, 0.5);
    }
  }
}
