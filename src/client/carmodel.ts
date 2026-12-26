// Общий вид модели машины для сцены.
import type * as THREE from 'three';
import type { CarId, CarSpec } from '../shared/cars.ts';
import { MODELS, createModelCar } from './modelcar.ts';

/** Что нужно, чтобы поставить машину в кадр. */
export interface Pose { x: number; z: number; yaw: number; roll: number; pitch: number; steer: number }
export interface CarModel {
  root: THREE.Group;
  setColor(color: string): void;
  /** wf и wr = угловые скорости передних и задних колёс */
  pose(p: Pose, dt: number, wf: number, wr: number, braking: boolean): void;
  dispose(): void;
}

export const createCar = (id: CarId, spec: CarSpec, color: string): CarModel => createModelCar(id, MODELS[id], spec, color);
