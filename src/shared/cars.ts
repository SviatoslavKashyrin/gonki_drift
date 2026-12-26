// Характеристики машин. Единицы СИ, крутящий момент в Н·м.
export type CarId = 'e30' | 'ae86' | 'delorean';
/** Точка кривой: [x, y]. */
export type Point = [number, number];
interface BaseSpec {
  h: number; wheelR: number; wheelI: number; engineI: number;
  idle: number; finalDrive: number; maxSteer: number;
  brakeF: number; brakeR: number; handbrake: number; cda: number;
  slipF: number; slipR: number; rollFront: number; lsd: number;
}
export interface CarSpec extends BaseSpec {
  name: string; info: string;
  mass: number; a: number; b: number; track: number; izz: number;
  muF: number; muR: number; redline: number; gears: number[]; torque: Point[];
  len: number; wid: number;
}

const base: BaseSpec = {
  h: 0.48, wheelR: 0.32, wheelI: 1.3, engineI: 0.16,
  idle: 900, finalDrive: 3.9, maxSteer: 0.85,
  brakeF: 2300, brakeR: 1300, handbrake: 3800, cda: 0.42,
  slipF: 0.13, slipR: 0.15, rollFront: 0.58, lsd: 900,
};
export const CARS: Record<CarId, CarSpec> = {
  // a + b, track и wheelR сняты с самих моделей
  e30: {
    ...base, name: 'E30', info: 'Немецкое купе. Ровный баланс, легко держит угол.',
    mass: 1200, a: 1.21, b: 1.306, track: 1.50, izz: 1700, wheelR: 0.302,
    muF: 1.07, muR: 0.97, redline: 7200, gears: [3.3, 2.15, 1.55, 1.2, 0.95],
    torque: [[0, 120], [1500, 230], [3000, 340], [4500, 390], [6000, 370], [7200, 300], [8000, 180]],
    len: 4.32, wid: 1.77,
  },
  ae86: {
    ...base, name: 'AE86', info: 'Самая лёгкая. Мало тяги, зато очень вёрткая.',
    mass: 980, a: 1.12, b: 1.278, track: 1.47, izz: 1250, h: 0.46, wheelR: 0.294,
    muF: 1.06, muR: 0.94, redline: 7800, gears: [3.4, 2.2, 1.6, 1.25, 1.0],
    torque: [[0, 90], [1500, 165], [3000, 230], [4500, 275], [6000, 280], [7800, 225], [8600, 130]],
    len: 4.2, wid: 1.70,
  },
  delorean: {
    ...base, name: 'DeLorean', info: 'Мотор сзади. Корму заносит широко, лови заранее.',
    mass: 1290, a: 1.27, b: 1.028, track: 1.56, izz: 1950, h: 0.45, wheelR: 0.32,
    muF: 1.06, muR: 0.97, redline: 6800, gears: [3.2, 2.1, 1.5, 1.16, 0.92],
    torque: [[0, 140], [1500, 270], [3000, 390], [4500, 430], [5500, 400], [6800, 310], [7600, 180]],
    len: 4.27, wid: 1.88,
  },
};
export const COLORS = ['#e4572e', '#f2f2ee', '#1d5fd1', '#f0b429', '#1f8a5b', '#7a3fc4', '#22262b', '#e0559a'];
