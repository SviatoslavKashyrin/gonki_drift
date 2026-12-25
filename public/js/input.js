const MAP = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'hand',
};
export class Input {
  constructor(onKey) {
    this.keys = {}; this.pad = {};
    addEventListener('keydown', e => {
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      const k = MAP[e.code];
      if (k) { this.keys[k] = 1; if (this.active) e.preventDefault(); } else if (!e.repeat) onKey(e.code, e);
    });
    addEventListener('keyup', e => { const k = MAP[e.code]; if (k) this.keys[k] = 0; });
    addEventListener('blur', () => { this.keys = {}; });
    this.onKey = onKey;
  }
  read() {
    const k = this.keys, o = { throttle: k.up || 0, brake: k.down || 0, steer: (k.left || 0) - (k.right || 0), handbrake: k.hand || 0 };
    const g = [...(navigator.getGamepads?.() || [])].find(p => p?.connected && p.mapping === 'standard');
    if (g) {
      const b = i => g.buttons[i]?.value || 0, x = -g.axes[0];
      if (Math.abs(x) > .08) o.steer = Math.sign(x) * ((Math.abs(x) - .08) / .92) ** 1.3;
      o.throttle = Math.max(o.throttle, b(7)); o.brake = Math.max(o.brake, b(6)); o.handbrake = Math.max(o.handbrake, b(0));
      for (const [i, code] of [[5, 'KeyE'], [4, 'KeyQ'], [3, 'KeyR'], [2, 'KeyC']]) { const d = b(i) > .5; if (d && !this.pad[i]) this.onKey(code); this.pad[i] = d; }
    }
    return o;
  }
}
