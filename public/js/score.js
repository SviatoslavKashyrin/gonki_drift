// Очки за дрифт: угол × скорость, множитель растёт с длиной связки, рядом с другом всё удваивается.
export class DriftScore {
  constructor() { this.total = 0; this.clear(); }
  clear() { this.combo = 0; this.time = 0; this.idle = 0; this.mult = 1; this.drifting = false; this.tandem = false; }
  /** Возвращает { banked } или { lost }, когда связка закончилась. */
  update(dt, car, onRoad, mates) {
    const a = Math.abs(car.slipAngle), v = car.speed;
    this.drifting = a > 0.2 && a < 1.9 && v > 7 && onRoad;
    this.tandem = this.drifting && mates.some(m => m.drifting && Math.hypot(m.x - car.x, m.z - car.z) < 16);
    if (car.hit > 0.35 && this.combo > 0) { const lost = this.combo; this.clear(); return { lost }; }
    if (this.drifting) {
      this.time += dt; this.idle = 0;
      this.mult = Math.min(5, 1 + Math.floor(this.time / 3) * 0.5);
      this.combo += dt * Math.min(a, 1) * v * 9 * this.mult * (this.tandem ? 2 : 1);
    } else if (this.combo > 0 && (this.idle += dt) > 1.3) {
      const banked = Math.round(this.combo); this.total += banked; this.clear(); return { banked };
    }
    return null;
  }
}
