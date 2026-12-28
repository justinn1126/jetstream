// Gamepad API (standard mapping) with keyboard fallback.
const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

const KEYS = {
  A: ['Space'], B: ['KeyF'], X: ['KeyG'], Y: ['KeyC'], VIEW: ['KeyM', 'Tab'], MENU: ['Escape', 'KeyP'], RS: ['KeyV'],
  LB: ['KeyQ'], RB: ['KeyE'], RT: ['ShiftLeft', 'ShiftRight', 'Equal'], LT: ['ControlLeft', 'ControlRight', 'Minus'],
  UP: ['Digit1'], DOWN: ['KeyX'], LEFT: ['Digit3'], RIGHT: ['Digit4'],
};

export class Input {
  constructor() {
    this.keys = new Set();
    this.prev = {};
    this.now = {};
    this.padName = null;
    this.deadzone = 0.12;
    this.sensitivity = 1;
    this.invertY = false;
    this.menuRepeat = 0;
    this.smooth = { pitch: 0, roll: 0, yaw: 0 };
    this.onActivity = null;

    addEventListener('keydown', (e) => {
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) || e.ctrlKey) e.preventDefault();
      this.keys.add(e.code);
      this.lastDevice = 'keyboard';
      this.onActivity?.();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('pointerdown', () => this.onActivity?.());
    addEventListener('gamepadconnected', (e) => { this.padName = e.gamepad.id; this.onActivity?.(); this.onConnect?.(true); });
    addEventListener('gamepaddisconnected', () => { this.padName = null; this.onConnect?.(false); });
    // Ask Edge on Xbox to deliver raw gamepad input instead of emulating a cursor.
    try { if ('gamepadInputEmulation' in navigator) navigator.gamepadInputEmulation = 'gamepad'; } catch { /* unsupported */ }
  }

  pad() {
    if (!navigator.getGamepads) return null;
    let found = null;
    try {
      for (const p of navigator.getGamepads()) {
        if (!p || !p.connected) continue;
        if (p.mapping === 'standard') return p;
        found ||= p;
      }
    } catch { /* blocked by permissions policy */ }
    return found;
  }

  dz(v) {
    const a = Math.abs(v);
    return a < this.deadzone ? 0 : Math.sign(v) * (a - this.deadzone) / (1 - this.deadzone);
  }

  poll(dt) {
    const pad = this.pad();
    this.prev = this.now;
    const now = {}, k = (c) => this.keys.has(c);
    for (const name in BTN) {
      let v = pad?.buttons[BTN[name]]?.value || 0;
      if (pad?.buttons[BTN[name]]?.pressed) v = Math.max(v, 1 * (name === 'LT' || name === 'RT' ? v > 0.05 ? v : 1 : 1));
      if (KEYS[name]?.some(k)) v = 1;
      now[name] = v;
    }
    this.now = now;
    const lx = pad ? this.dz(pad.axes[0] || 0) : 0, ly = pad ? this.dz(pad.axes[1] || 0) : 0;
    const rx = pad ? this.dz(pad.axes[2] || 0) : 0, ry = pad ? this.dz(pad.axes[3] || 0) : 0;
    if (pad && (Math.abs(lx) + Math.abs(ly) > 0.3 || Object.values(now).some((v) => v > 0.5))) {
      if (!pad.seen) this.lastDevice = 'gamepad';
      this.onActivity?.();
    }
    this.padName = pad ? pad.id : null;
    const curve = (v) => Math.sign(v) * Math.pow(Math.abs(v), 1.5);
    const kbPitch = (k('KeyS') || k('ArrowDown') ? 1 : 0) - (k('KeyW') || k('ArrowUp') ? 1 : 0);
    const kbRoll = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
    const kbYaw = now.RB - now.LB;
    // Keys ramp in so taps give fine control.
    const ramp = (cur, tgt) => cur + (tgt - cur) * Math.min(1, dt * (tgt === 0 ? 10 : 4.5));
    this.smooth.pitch = ramp(this.smooth.pitch, kbPitch);
    this.smooth.roll = ramp(this.smooth.roll, kbRoll);
    this.smooth.yaw = ramp(this.smooth.yaw, kbYaw);
    const clip = (v) => Math.max(-1, Math.min(1, v));
    this.flight = {
      pitch: clip(curve(ly) * this.sensitivity * (this.invertY ? -1 : 1) + this.smooth.pitch),
      roll: clip(curve(lx) * this.sensitivity + this.smooth.roll),
      yaw: clip(this.smooth.yaw),
      throttle: now.RT - now.LT,
      brake: now.LT > 0.3 || now.DOWN > 0.5,
      boost: now.A > 0.5,
    };
    this.look = {
      x: rx + (k('KeyL') ? 1 : 0) - (k('KeyJ') ? 1 : 0),
      y: ry + (k('KeyK') ? 1 : 0) - (k('KeyI') ? 1 : 0),
    };

    // Menu navigation with auto-repeat.
    const dirY = (now.DOWN > 0.5 && !k('KeyX') ? 1 : 0) - (now.UP > 0.5 && !k('Digit1') ? 1 : 0) + (Math.abs(ly) > 0.55 ? Math.sign(ly) : 0) + (k('ArrowDown') || k('KeyS') ? 1 : 0) - (k('ArrowUp') || k('KeyW') ? 1 : 0);
    const dirX = (now.RIGHT > 0.5 && !k('Digit4') ? 1 : 0) - (now.LEFT > 0.5 && !k('Digit3') ? 1 : 0) + (Math.abs(lx) > 0.55 ? Math.sign(lx) : 0) + (k('ArrowRight') || k('KeyD') ? 1 : 0) - (k('ArrowLeft') || k('KeyA') ? 1 : 0);
    this.axes = { lx: clip(lx + (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0)), ly: clip(ly + (k('KeyS') || k('ArrowDown') ? 1 : 0) - (k('KeyW') || k('ArrowUp') ? 1 : 0)) };
    this.nav = { x: 0, y: 0 };
    if (dirX || dirY) {
      this.menuRepeat -= dt;
      if (this.menuRepeat <= 0) {
        this.nav = { x: Math.sign(dirX), y: Math.sign(dirY) };
        this.menuRepeat = this.held ? 0.13 : 0.38;
        this.held = true;
      }
    } else { this.menuRepeat = 0; this.held = false; }
    this.confirm = this.pressed('A') || (this.keys.has('Enter') && !this.enterHeld);
    this.enterHeld = this.keys.has('Enter');
    this.back = this.pressed('B') || (this.keys.has('Backspace') && !this.bsHeld);
    this.bsHeld = this.keys.has('Backspace');
  }

  pressed(name) { return this.now[name] > 0.5 && !(this.prev[name] > 0.5); }

  rumble(strong, weak, ms) {
    try {
      this.pad()?.vibrationActuator?.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak });
    } catch { /* rumble not supported */ }
  }
}
