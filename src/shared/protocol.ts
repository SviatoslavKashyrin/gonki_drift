// Сообщения между игрой и сервером. Общие типы не дают сторонам разойтись.
import type { CarId } from './cars.ts';
import type { MapId } from './track.ts';

export const MAX_PLAYERS = 8;
/** Длина массива состояния машины, порядок полей задаёт packState в net.ts. */
export const STATE_LEN = 17;

export interface PlayerInfo { id: number; name: string; car: CarId; color: string }
export interface Hello { name: string; car: CarId; color: string; map: MapId; room: string }

export type ClientMessage =
  | ({ t: 'join' } & Hello)
  | { t: 'ping'; c: number }
  | { t: 's'; d: number[] }
  | { t: 'chat'; text: string };

export interface Welcome { t: 'welcome'; id: number; room: string; map: MapId; slot: number; players: PlayerInfo[] }
export type ServerMessage =
  | Welcome
  | { t: 'full' }
  | { t: 'pong'; c: number }
  | { t: 'join'; p: PlayerInfo }
  | { t: 'leave'; id: number }
  | { t: 's'; id: number; d: number[] }
  | { t: 'chat'; id: number; text: string };
