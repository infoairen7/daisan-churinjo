// Keyboard + touch input. Space = one action per press.
// PC (v2.2, default): click the view to capture the mouse (pointer lock) — moving the mouse looks around, a click
// uses what the reticle is on, Esc lets the mouse go (and pauses). W/S walk, A/D step sideways, ←/→ and Q/E turn
// (so the game still plays with the keyboard alone). The classic scheme (A/D turn, drag to look) is in Settings.
// Touch (v3): an analog stick in the lower-left (up/down = walk, left/right = turn, both at once is fine);
// the four-button D-pad remains as an option. Drag anywhere else to look; world taps keep the double-tap rule (§10).
// Look deltas are only collected here — the game spreads them over frames so the view turns smoothly even when
// touch events arrive unevenly (Android sends 60–240 per second, never in step with the display).

export type MoveKey = 'fwd' | 'back' | 'left' | 'right';
type Held = Record<MoveKey, boolean> & { run: boolean; sideL: boolean; sideR: boolean };
export type KeyAction =
  | { type: 'interact' } | { type: 'tools' } | { type: 'pause' } | { type: 'memo' } | { type: 'light' }
  | { type: 'nav'; dir: 'up' | 'down' | 'left' | 'right' } | { type: 'digit'; d: number } | { type: 'backspace' }
  | { type: 'enter' } | { type: 'turnback' };

export class Input {
  held: Held = { fwd: false, back: false, left: false, right: false, run: false, sideL: false, sideR: false };
  /** PC: A/D step sideways and the mouse is captured to look (false = classic: A/D turn, drag to look) */
  mouseMode = true;
  /** the mouse is captured right now (pointer lock) */
  locked = false;
  /** the browser refused the capture (e.g. inside a frame that does not allow it): fall back to dragging */
  private lockFailed = false;
  /** when the capture last ended (Chrome refuses a new one for about a second after the player pressed Esc) */
  private lockLostAt = -1e9;
  /** the pending request was made by the game itself (re-capture after a menu), not by a click */
  private lockReqAuto = false;
  /** the game says whether a click may capture the mouse (only while walking about, no menu open) */
  canLock: () => boolean = () => false;
  onLockChange: (locked: boolean) => void = () => {};
  /** the last look movement came from the captured mouse (applied raw, own sensitivity) */
  lookLocked = false;
  /** analog stick: move -1..1 (forward +), turn -1..1 (left +); 0 when the stick is not held */
  axis = { move: 0, turn: 0, side: 0, run: false };
  /** stick left/right steps sideways instead of turning (turn by dragging the right side) */
  stickSide = false;
  /** touch movement with the stick (false = the four buttons); set from the settings */
  stickMode = true;
  /** the last look drag came from a mouse (smoothed less: a mouse is already precise) */
  lookIsMouse = false;
  onLook: (dx: number, dy: number) => void = () => {};
  private keyHeld = new Set<string>();
  private padHeld: Record<MoveKey, Set<number>> = { fwd: new Set(), back: new Set(), left: new Set(), right: new Set() };
  onKey: (a: KeyAction, e: KeyboardEvent) => void = () => {};
  onTap: (x: number, y: number, pointerType: string) => void = () => {};
  onAnyTouch: () => void = () => {};
  onAnyKey: () => void = () => {};
  touchMode = false;

  constructor(private canvas: HTMLCanvasElement, private dpad: HTMLElement) {
    window.addEventListener('keydown', (e) => this.keydown(e));
    window.addEventListener('keyup', (e) => this.keyup(e));
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.releaseAll(); });

    // touch devices: show the D-pad from the start; any touch anywhere switches hints to touch wording
    try { if (window.matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0) queueMicrotask(() => this.setTouch()); } catch { /* ignore */ }
    window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.setTouch(); }, { capture: true });

    // analog stick: a thumb anywhere in the lower-left zone becomes the stick centre
    const stickEl = document.getElementById('stick');
    const knob = stickEl?.querySelector<HTMLElement>('.knob') || null;
    let stick: { id: number; cx: number; cy: number; x0: number; y0: number; t0: number; far: number } | null = null;
    const STICK_R = 54;
    const placeStick = (cx: number, cy: number) => {
      if (!stickEl) return;
      stickEl.style.left = `${cx}px`; stickEl.style.top = `${cy}px`; stickEl.style.bottom = 'auto';
    };
    const restStick = () => {
      if (!stickEl) return;
      stickEl.classList.remove('is-active', 'is-run'); stickEl.style.left = ''; stickEl.style.top = ''; stickEl.style.bottom = '';
      if (knob) knob.style.transform = '';
    };
    const stickMove = (x: number, y: number) => {
      if (!stick) return;
      let dx = x - stick.cx, dy = y - stick.cy;
      stick.far = Math.max(stick.far, Math.hypot(x - stick.x0, y - stick.y0));
      const d = Math.hypot(dx, dy);
      if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
      if (knob) knob.style.transform = `translate(${dx}px, ${dy}px)`;
      // dead zone, then a gentle curve: small thumb movements give fine turns, the rim gives full speed
      const shape = (v: number) => { const a = Math.abs(v); if (a < 0.14) return 0; const k = (a - 0.14) / 0.86; return Math.sign(v) * Math.pow(Math.min(1, k), 1.35); };
      this.axis.move = shape(-dy / STICK_R);
      const lr = shape(-dx / STICK_R);
      this.axis.turn = this.stickSide ? 0 : lr; this.axis.side = this.stickSide ? -lr : 0;
      // pushed well past the rim, mostly forward: walk faster
      this.axis.run = d > STICK_R * 1.4 && this.axis.move > 0.6;
      stickEl?.classList.toggle('is-run', this.axis.run);
    };
    const zeroAxis = () => { this.axis.move = 0; this.axis.turn = 0; this.axis.side = 0; this.axis.run = false; };
    const stickEnd = (e: PointerEvent) => {
      if (!stick || stick.id !== e.pointerId) return false;
      const tap = stick.far < 12 && performance.now() - stick.t0 < 300;
      stick = null; zeroAxis(); restStick();
      if (tap) this.onTap(e.clientX, e.clientY, 'touch');
      return true;
    };
    this.stickZone = (x: number, y: number) => {
      const r = canvas.getBoundingClientRect();
      return x - r.left < r.width * 0.42 && y - r.top > r.height * 0.36;
    };

    // world taps + drag-to-look (separate pointer ids from the stick / D-pad)
    let down: { id: number; x: number; y: number; t: number; type: string } | null = null;
    let drag: { id: number; x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') this.setTouch();
      if (e.pointerType !== 'mouse' && this.stickMode && this.stickEnabled() && !stick && this.stickZone(e.clientX, e.clientY)) {
        const r = canvas.getBoundingClientRect();
        // keep the whole ring on screen
        const cx = Math.min(Math.max(e.clientX, r.left + STICK_R + 10), r.right - STICK_R - 10);
        const cy = Math.min(Math.max(e.clientY, r.top + STICK_R + 10), r.bottom - STICK_R - 10);
        stick = { id: e.pointerId, cx, cy, x0: e.clientX, y0: e.clientY, t0: performance.now(), far: 0 };
        placeStick(cx, cy); stickEl?.classList.add('is-active');
        stickMove(e.clientX, e.clientY);
        try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        return;
      }
      if (e.pointerType === 'mouse' && this.mouseMode && !this.lockFailed && e.button === 0 && this.canLock()) {
        if (this.locked) { this.onKey({ type: 'interact' }, new KeyboardEvent('keydown')); return; } // click = use what the reticle is on
        const wait = 1150 - (performance.now() - this.lockLostAt);
        if (wait > 0) setTimeout(() => { if (!this.locked && this.canLock()) this.requestLock(); }, wait); // still within the click's activation
        else this.requestLock();
        // if the capture is refused this press still drags the view (while captured clientX stays put: no double turn)
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
        return;
      }
      down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType };
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (stick && stick.id === e.pointerId) { stickMove(e.clientX, e.clientY); return; }
      if (!drag || drag.id !== e.pointerId) return;
      if (e.pointerType === 'mouse' && e.buttons === 0) { drag = null; return; }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      // ignore the first few pixels so a tap never turns the view
      if (down && down.id === e.pointerId && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) return;
      if (dx || dy) { this.lookIsMouse = e.pointerType === 'mouse'; this.lookLocked = false; this.onLook(dx, dy); }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (stickEnd(e)) return;
      if (drag?.id === e.pointerId) drag = null;
      if (!down || down.id !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved <= 20 && performance.now() - down.t < 450) this.onTap(e.clientX, e.clientY, down.type);
      down = null;
    });
    canvas.addEventListener('pointercancel', (e) => { if (stick?.id === e.pointerId) { stick = null; zeroAxis(); restStick(); } down = null; drag = null; });
    this.releaseStick = () => { stick = null; zeroAxis(); restStick(); };
    // captured mouse: every movement looks around, no button needed
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // browsers now and then report a jump of hundreds of pixels in one event (right after capture, or a
      // cursor warp): a real hand moves a few dozen per event at most, so such a spike would only flick the view
      if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;
      if (e.movementX || e.movementY) { this.lookIsMouse = true; this.lookLocked = true; this.onLook(e.movementX, e.movementY); }
    });
    document.addEventListener('pointerlockchange', () => {
      const now = document.pointerLockElement === canvas;
      if (now === this.locked) return;
      this.locked = now;
      document.documentElement.classList.toggle('is-locked', now);
      if (!now) { this.releaseAll(); this.lockLostAt = performance.now(); }
      this.onLockChange(now);
    });
    document.addEventListener('pointerlockerror', () => this.lockError());
    for (const ev of ['touchstart', 'touchend', 'touchmove', 'gesturestart', 'dblclick'] as const) {
      canvas.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    }

    // D-pad buttons: hold to move/turn
    dpad.querySelectorAll<HTMLElement>('[data-move]').forEach((btn) => {
      const key = btn.dataset.move as MoveKey;
      const release = (e: PointerEvent) => { this.padHeld[key].delete(e.pointerId); btn.classList.remove('is-down'); this.recompute(); };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        this.setTouch();
        try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        this.padHeld[key].add(e.pointerId); btn.classList.add('is-down'); this.recompute();
      });
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
      for (const ev of ['touchstart', 'touchend', 'touchmove'] as const) btn.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  /** capture the mouse. auto = the game asks again after a menu closed: a refusal then means nothing */
  requestLock(auto = false) {
    if (this.locked || this.lockFailed || !this.mouseMode) return;
    const el = this.canvas as any;
    if (!el.requestPointerLock) { this.lockFailed = true; return; }
    this.lockReqAuto = auto;
    try {
      const r = el.requestPointerLock({ unadjustedMovement: false });
      if (r && typeof r.catch === 'function') r.catch(() => this.lockError());
    } catch { this.lockError(); }
  }
  private lockError() {
    if (this.locked) return;
    if (this.lockReqAuto) return;
    // refused right after the player let go with Esc: the browser's cool-down, not a lasting refusal
    if (performance.now() - this.lockLostAt < 2500) return;
    this.lockFailed = true;
  }
  /** let the mouse go (a menu opened, the walk ended) — not a request to pause */
  unlock() { if (this.locked) document.exitPointerLock?.(); }
  /** dragging is the fallback when capture is off or refused */
  get dragLook() { return !this.mouseMode || this.lockFailed; }

  /** is (x, y) in the lower-left area that starts the stick (set up in the constructor) */
  stickZone: (x: number, y: number) => boolean = () => false;
  /** the game says whether moving is possible right now (no stick during menus and cutscenes) */
  stickEnabled: () => boolean = () => true;
  releaseStick: () => void = () => {};

  private setTouch() {
    if (!this.touchMode) { this.touchMode = true; document.documentElement.classList.add('is-touch'); }
    this.onAnyTouch();
  }

  private keydown(e: KeyboardEvent) {
    const k = e.key;
    const code = e.code;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' && (e.target as HTMLInputElement).type === 'range' && (code.startsWith('Arrow'))) return;
    if (this.touchMode && !e.repeat) { this.touchMode = false; document.documentElement.classList.remove('is-touch'); }
    this.onAnyKey();
    const move = this.moveFor(code);
    if (move) {
      this.keyHeld.add(code); this.recompute();
      if (!e.repeat) this.onKey({ type: 'nav', dir: move === 'fwd' ? 'up' : move === 'back' ? 'down' : move }, e);
      if (code.startsWith('Arrow')) e.preventDefault();
      return;
    }
    if (code === 'ShiftLeft' || code === 'ShiftRight') { this.keyHeld.add(code); this.recompute(); return; }
    if (code === 'Space') { e.preventDefault(); if (!e.repeat) this.onKey({ type: 'interact' }, e); return; }
    if (e.repeat) return;
    if (code === 'Enter' || code === 'NumpadEnter') { e.preventDefault(); this.onKey({ type: 'enter' }, e); return; }
    if (code === 'Escape') { e.preventDefault(); this.onKey({ type: 'pause' }, e); return; }
    if (code === 'KeyI') { this.onKey({ type: 'tools' }, e); return; }
    if (code === 'KeyM') { this.onKey({ type: 'memo' }, e); return; }
    if (code === 'KeyX') { this.onKey({ type: 'turnback' }, e); return; }
    if (code === 'KeyF') { this.onKey({ type: 'light' }, e); return; }
    if (code === 'Backspace' || code === 'Delete') { e.preventDefault(); this.onKey({ type: 'backspace' }, e); return; }
    const d = /^(Digit|Numpad)([0-9])$/.exec(code) || (/^[0-9]$/.test(k) ? [k, '', k] : null);
    if (d) { this.onKey({ type: 'digit', d: +d[2] === 0 ? 10 : +d[2] }, e); }
  }

  private keyup(e: KeyboardEvent) {
    if (this.keyHeld.delete(e.code)) this.recompute();
  }

  private moveFor(code: string): MoveKey | null {
    switch (code) {
      case 'KeyW': case 'ArrowUp': return 'fwd';
      case 'KeyS': case 'ArrowDown': return 'back';
      case 'KeyA': case 'ArrowLeft': case 'KeyQ': return 'left';
      case 'KeyD': case 'ArrowRight': case 'KeyE': return 'right';
    }
    return null;
  }

  private recompute() {
    const k = (c: string[]) => c.some((x) => this.keyHeld.has(x));
    this.held.fwd = k(['KeyW', 'ArrowUp']) || this.padHeld.fwd.size > 0;
    this.held.back = k(['KeyS', 'ArrowDown']) || this.padHeld.back.size > 0;
    if (this.mouseMode) {
      // A/D step sideways; arrows and Q/E turn
      this.held.left = k(['ArrowLeft', 'KeyQ']) || this.padHeld.left.size > 0;
      this.held.right = k(['ArrowRight', 'KeyE']) || this.padHeld.right.size > 0;
      this.held.sideL = k(['KeyA']);
      this.held.sideR = k(['KeyD']);
    } else {
      this.held.left = k(['KeyA', 'ArrowLeft', 'KeyQ']) || this.padHeld.left.size > 0;
      this.held.right = k(['KeyD', 'ArrowRight', 'KeyE']) || this.padHeld.right.size > 0;
      this.held.sideL = false; this.held.sideR = false;
    }
    this.held.run = k(['ShiftLeft', 'ShiftRight']);
  }
  /** settings changed: re-read the keys under the new scheme */
  setMouseMode(on: boolean) { this.mouseMode = on; if (!on) this.unlock(); this.recompute(); }

  releaseAll() {
    this.releaseStick();
    this.keyHeld.clear();
    for (const s of Object.values(this.padHeld)) s.clear();
    this.dpad.querySelectorAll('.is-down').forEach((b) => b.classList.remove('is-down'));
    this.recompute();
  }
}
