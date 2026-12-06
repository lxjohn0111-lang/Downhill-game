// Unified input: keyboard, gamepad and touch controls.
const BLOCK = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab']);

export class Input {
  constructor() {
    this.keys = new Set();
    this.edges = new Set();
    this.touch = { left: false, right: false, pedal: false, brake: false, jump: false };
    this.prevJump = false;
    this.jumpReleased = false;
    this.anyPressed = false;
    this.lastDevice = 'keyboard';
    this.padPrev = {};
    this.enabled = true;
    window.addEventListener('keydown', (e) => {
      if (BLOCK.has(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.edges.add(e.code);
      this.keys.add(e.code);
      this.anyPressed = true;
      this.lastDevice = 'keyboard';
    }, { passive: false });
    window.addEventListener('keyup', (e) => {
      if (BLOCK.has(e.code)) e.preventDefault();
      this.keys.delete(e.code);
    }, { passive: false });
    window.addEventListener('blur', () => this.keys.clear());
    // prevent page scroll on touch/wheel inside the game
    window.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  }

  down(...codes) {
    return codes.some((c) => this.keys.has(c));
  }
  pressed(...codes) {
    return codes.some((c) => this.edges.has(c));
  }

  // Call once per frame before reading state.
  poll() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad = null;
    for (const p of pads) if (p && p.connected) { pad = p; break; }
    let steer = 0, throttle = 0, brake = 0, jump = false, lean = 0;
    if (this.down('KeyA', 'ArrowLeft')) steer += 1;
    if (this.down('KeyD', 'ArrowRight')) steer -= 1;
    if (this.down('KeyW', 'ArrowUp')) throttle = 1;
    if (this.down('KeyS', 'ArrowDown')) brake = 1;
    if (this.down('Space')) jump = true;
    if (this.touch.left) steer += 1;
    if (this.touch.right) steer -= 1;
    if (this.touch.pedal) throttle = 1;
    if (this.touch.brake) brake = 1;
    if (this.touch.jump) jump = true;
    this.padEdges = new Set();
    if (pad) {
      const ax = pad.axes[0] || 0;
      if (Math.abs(ax) > 0.15) { steer = -ax; this.lastDevice = 'pad'; this.anyPressed = true; }
      const ly = pad.axes[1] || 0;
      const rt = pad.buttons[7] ? pad.buttons[7].value : 0;
      const lt = pad.buttons[6] ? pad.buttons[6].value : 0;
      if (rt > 0.05) { throttle = Math.max(throttle, rt); this.anyPressed = true; this.lastDevice = 'pad'; }
      if (lt > 0.05) { brake = Math.max(brake, lt); this.anyPressed = true; this.lastDevice = 'pad'; }
      if (Math.abs(ly) > 0.3) lean = -ly;
      const btn = (i) => pad.buttons[i] && pad.buttons[i].pressed;
      if (btn(0)) { jump = true; this.anyPressed = true; }
      const map = { 1: 'respawn', 3: 'restart', 9: 'pause', 8: 'pause', 0: 'confirm', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
      for (const k in map) {
        const p = !!btn(+k);
        if (p && !this.padPrev[k]) this.padEdges.add(map[k]);
        this.padPrev[k] = p;
      }
    }
    if (!lean) lean = throttle - brake;
    this.state = {
      steer: Math.max(-1, Math.min(1, steer)),
      throttle,
      brake,
      jumpHeld: jump,
      jumpReleased: this.prevJump && !jump,
      lean,
    };
    this.prevJump = jump;
    return this.state;
  }

  action(name) {
    const e = this.padEdges || new Set();
    switch (name) {
      case 'respawn': return this.pressed('KeyR') || e.has('respawn');
      case 'restart': return this.pressed('KeyT', 'Backspace') || e.has('restart');
      case 'pause': return this.pressed('Escape', 'KeyP') || e.has('pause');
      case 'confirm': return this.pressed('Enter', 'NumpadEnter') || e.has('confirm');
      case 'map': return this.pressed('KeyM');
      default: return false;
    }
  }

  endFrame() {
    this.edges.clear();
    if (this.padEdges) this.padEdges.clear();
  }

  get isTouch() {
    return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  }
}
