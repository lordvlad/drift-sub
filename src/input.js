const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export class Input {
  constructor(canvas, ui) {
    this.canvas = canvas; this.ui = ui;
    this.keys = new Set(); this.sens = 1;
    this.lookX = 0; this.lookY = 0;
    this.joy = { x: 0, y: 0 }; this.lever2 = 0; this.lateral = false;
    this.frozen = false;   // a mini game that reads the controls itself (features/mini-hud.js `freeze`): the sub gets none of them
    this.boost = false; this.hints = false; this.locked = false; this.lever = 0; this.mute = new Set(); this.tap = { KeyW: [0, 0], KeyS: [0, 0] }; this.mode = 'auto'; this.touchUI = false;
    this.coarse = matchMedia('(pointer: coarse)').matches || (matchMedia('(hover: none)').matches && navigator.maxTouchPoints > 0);
    this._bindKeys(); this._bindMouse(); this._bindTouch();
    this.setMode('auto');
  }
  /** keyboard: W / S move a sticky thrust lever (this.lever, -1..1) instead of being a hold-to-thrust key; touch: the joystick */
  get thrust() { return this.frozen ? 0 : this.touchUI ? clamp(this.joy.y, -1, 1) : this.lever; }
  /** advance the keyboard lever: slow enough for a gentle approach; it stops at 0 so a held key never sails straight through to reverse */
  tick(dt) {
    if (this.touchUI) return;
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp'), dn = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const d = ((up && !this.mute.has('up') ? 1 : 0) - (dn && !this.mute.has('dn') ? 1 : 0)) * dt * 0.5;
    if (!d) return;
    const prev = this.lever; this.lever = clamp(prev + d, -1, 1);
    if (prev * this.lever < 0 || (prev !== 0 && this.lever === 0)) { this.lever = 0; this.mute.add(d > 0 ? 'up' : 'dn'); }   // detent at zero: release and press again to go on
  }
  _lever(e) {
    // double-tap the opposite key to cut thrust: S while going forward, W while going backward
    const k = e.code === 'KeyS' || e.code === 'ArrowDown' ? 'KeyS' : e.code === 'KeyW' || e.code === 'ArrowUp' ? 'KeyW' : null;
    if (!k || e.repeat || this.touchUI) return;
    const now = performance.now(), t = this.tap[k], sign = this.lever;
    if (now - t[0] < 400 && ((k === 'KeyS' && t[1] > 0) || (k === 'KeyW' && t[1] < 0))) { this.lever = 0; this.mute.add(k === 'KeyS' ? 'dn' : 'up'); t[0] = 0; }
    else { t[0] = now; t[1] = sign; }
  }
  get turn() { return this.frozen ? 0 : clamp((this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0), -1, 1); }
  /** sideways thrust (manoeuvring kit only): Q / E, or the x axis of the touch joystick. Never turns the sub. */
  get strafe() { return !this.lateral || this.frozen ? 0 : clamp((this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0) + (this.touchUI ? this.joy.x : 0), -1, 1); }
  /** rise (+) / dive (-): R / F, or the touch rise-dive lever (continuous, springs back to 0) */
  get rise() { return this.frozen ? 0 : clamp((this.keys.has('KeyR') ? 1 : 0) - (this.keys.has('KeyF') ? 1 : 0) + (this.touchUI ? this.lever2 : 0), -1, 1); }
  takeLookX() { const v = this.lookX; this.lookX = 0; return this.frozen ? 0 : v; }
  takeLookY() { const v = this.lookY; this.lookY = 0; return this.frozen ? 0 : v; }

  setMode(m) {
    this.mode = m;
    this.touchUI = m === 'touch' || (m === 'auto' && this.coarse);
    this.ui.applyMode(this.mode, this.touchUI); this.syncKeyboardLock();
    if (!this.touchUI) { this.joy.x = this.joy.y = 0; this.lever2 = 0; this.ui.knob.style.transform = 'translate(0,0)'; this.ui.lknob.style.transform = 'translate(0,0)'; }
  }
  /** keyboard + mouse in fullscreen: ask the browser to hand Esc to the game (Keyboard Lock API; Chrome only works in fullscreen). Holding Esc still leaves fullscreen. */
  syncKeyboardLock() {
    const kb = navigator.keyboard; if (!kb || !kb.lock) return;
    const fs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    try { if (fs && !this.touchUI) { const p = kb.lock(['Escape']); p && p.catch && p.catch(() => {}); } else kb.unlock(); } catch {}
  }
  cycleMode() { this.setMode(this.mode === 'auto' ? 'touch' : this.mode === 'touch' ? 'keys' : 'auto'); }
  /** with the manoeuvring kit the left touch lever becomes a 2-D joystick (x = strafe, y = thrust) */
  setLateral(on) {
    this.lateral = on; document.body.classList.toggle('lat', on);
    if (!on) { this.joy.x = 0; this.ui.knob.style.transform = `translate(0,${-this.joy.y * 60}px)`; }
  }

  _bindKeys() {
    addEventListener('keydown', (e) => {
      if ((e.code === 'Space' && !/^(BUTTON|A)$/.test(document.activeElement.tagName)) || e.code.startsWith('Arrow')) e.preventDefault();   // a focused button (title screen, panels) keeps Space as its click key
      this._lever(e); this.keys.add(e.code); this.boost = e.shiftKey; this.hints = e.altKey; if (e.code.startsWith('Alt')) e.preventDefault();   // Alt alone must not open the browser menu
      if (e.code === 'Escape' && document.pointerLockElement && !(this.keepLock && this.keepLock())) document.exitPointerLock();   // Esc is delivered to the page while the keyboard is locked
      if (this.mode === 'auto' && this.touchUI && !e.repeat) { this.coarse = false; this.setMode('auto'); }
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); this.boost = e.shiftKey; this.hints = e.altKey; if (e.code.startsWith('Alt')) e.preventDefault(); if (e.code === 'KeyW' || e.code === 'ArrowUp') this.mute.delete('up'); if (e.code === 'KeyS' || e.code === 'ArrowDown') this.mute.delete('dn'); });
    addEventListener('blur', () => { this.keys.clear(); this.boost = false; this.hints = false; this.mute.clear(); });
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => this.syncKeyboardLock());
  }
  /** take the mouse back (the browser drops pointer lock on Esc; with Keyboard Lock in fullscreen it never does). Browsers may insist on a click first, which then locks as usual. */
  relock() {
    const c = this.canvas; if (this.touchUI || document.pointerLockElement === c || (this.blockLock && this.blockLock()) || !c.requestPointerLock) return;
    try { const p = c.requestPointerLock(); p && p.catch && p.catch(() => {}); } catch {}
  }
  _bindMouse() {
    const c = this.canvas; let drag = false;
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === c; });
    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      if (this.touchUI && this.mode === 'auto') { this.coarse = false; this.setMode('auto'); }
      drag = true; c.setPointerCapture(e.pointerId);
      if (!this.touchUI && !(this.blockLock && this.blockLock()) && c.requestPointerLock) try { const p = c.requestPointerLock(); p && p.catch && p.catch(() => {}); } catch {}
    });
    c.addEventListener('pointerup', (e) => { drag = false; });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      if (this.locked || drag) { this.lookX += e.movementX; this.lookY += e.movementY; }
    });
  }
  _bindTouch() {
    const ui = this.ui, joyEl = ui.joy, knob = ui.knob;
    let joyId = null, lookId = null, jc = { x: 0, y: 0 }, lp = { x: 0, y: 0 };
    const RMAX = 60;
    const setJoy = (e) => {
      let dx = this.lateral ? e.clientX - jc.x : 0, dy = e.clientY - jc.y;
      if (this.lateral) { const m = Math.hypot(dx, dy); if (m > RMAX) { dx *= RMAX / m; dy *= RMAX / m; } }   // 2-D joystick: x = strafe, y = thrust
      else dy = clamp(dy, -RMAX, RMAX);                                                                      // vertical lever: up = forward, down = reverse
      knob.style.transform = `translate(${dx}px,${dy}px)`;
      const fx = dx / RMAX, fy = -dy / RMAX;
      this.joy.x = Math.abs(fx) < 0.1 ? 0 : fx; this.joy.y = Math.abs(fy) < 0.1 ? 0 : fy;
    };
    joyEl.addEventListener('pointerdown', (e) => {
      e.preventDefault(); joyId = e.pointerId; joyEl.setPointerCapture(joyId);
      const r = joyEl.getBoundingClientRect(); jc = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; setJoy(e);
    });
    joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) setJoy(e); });
    const endJoy = (e) => { if (e.pointerId !== joyId) return; joyId = null; this.joy.x = this.joy.y = 0; knob.style.transform = 'translate(0,0)'; };
    joyEl.addEventListener('pointerup', endJoy); joyEl.addEventListener('pointercancel', endJoy);
    // rise / dive lever (mirror of the thrust lever): vertical, springs back to the middle on release
    { const lv = ui.lever, lk = ui.lknob; let id = null, cy = 0;
      const set = (e) => { const dy = clamp(e.clientY - cy, -RMAX, RMAX); lk.style.transform = `translate(0,${dy}px)`; const f = -dy / RMAX; this.lever2 = Math.abs(f) < 0.1 ? 0 : f; };
      lv.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; lv.setPointerCapture(id); const r = lv.getBoundingClientRect(); cy = r.top + r.height / 2; set(e); });
      lv.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
      const end = (e) => { if (e.pointerId !== id) return; id = null; this.lever2 = 0; lk.style.transform = 'translate(0,0)'; };
      lv.addEventListener('pointerup', end); lv.addEventListener('pointercancel', end); }
    // look: touches on the canvas
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      if (this.mode === 'auto' && !this.touchUI) { this.coarse = true; this.setMode('auto'); }
      lookId = e.pointerId; lp = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId) return;
      this.lookX += (e.clientX - lp.x) * 1.4; this.lookY += (e.clientY - lp.y) * 1.4; lp = { x: e.clientX, y: e.clientY };
    });
    const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
    c.addEventListener('pointerup', endLook); c.addEventListener('pointercancel', endLook);
  }
}
