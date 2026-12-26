import type { Controls } from '../shared/physics.ts';

type Key = 'up' | 'down' | 'left' | 'right' | 'hand';
const MAP: Record<string, Key> = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'hand',
};
export class Input {
  keys: Partial<Record<Key, number>> = {};
  pad: Record<number, boolean> = {};
  active = false;
  onKey: (code: string) => void;

  constructor(onKey: (code: string) => void) {
    addEventListener('keydown', e => {
      const at = e.target as HTMLElement;
      // Ползунку громкости нужны только стрелки, остальные клавиши ведут машину
      if (at.matches('input[type=range]') ? e.code.startsWith('Arrow') : at.matches('input, select, textarea')) return;
      const k = MAP[e.code];
      if (k) { this.keys[k] = 1; if (this.active) e.preventDefault(); } else if (!e.repeat) onKey(e.code);
    });
    addEventListener('keyup', e => { const k = MAP[e.code]; if (k) this.keys[k] = 0; });
    addEventListener('blur', () => { this.keys = {}; });
    this.onKey = onKey;
  }
  read(): Controls {
    const k = this.keys, o = { throttle: k.up || 0, brake: k.down || 0, steer: (k.left || 0) - (k.right || 0), handbrake: k.hand || 0 };
    const g = [...(navigator.getGamepads?.() || [])].find(p => p?.connected && p.mapping === 'standard');
    if (g) {
      const b = (i: number) => g.buttons[i]?.value || 0, x = -g.axes[0];
      if (Math.abs(x) > .08) o.steer = Math.sign(x) * ((Math.abs(x) - .08) / .92) ** 1.3;
      o.throttle = Math.max(o.throttle, b(7)); o.brake = Math.max(o.brake, b(6)); o.handbrake = Math.max(o.handbrake, b(0));
      for (const [i, code] of [[5, 'KeyE'], [4, 'KeyQ'], [3, 'KeyR'], [2, 'KeyC']] as const) { const d = b(i) > .5; if (d && !this.pad[i]) this.onKey(code); this.pad[i] = d; }
    }
    return o;
  }
}
