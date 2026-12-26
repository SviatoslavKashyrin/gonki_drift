// Очки за дрифт: угол × скорость, множитель растёт с длиной связки, рядом с другом всё удваивается.
export interface Mate { x: number; z: number; drifting: boolean }
interface Scored { x: number; z: number; slipAngle: number; speed: number; hit: number }

export class DriftScore {
  total = 0; combo = 0; time = 0; idle = 0; mult = 1; drifting = false; tandem = false;
  clear() { this.combo = 0; this.time = 0; this.idle = 0; this.mult = 1; this.drifting = false; this.tandem = false; }
  /** Возвращает { banked } или { lost }, когда связка закончилась. */
  update(dt: number, car: Scored, onRoad: boolean, mates: Mate[]): { banked?: number; lost?: number } | null {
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
